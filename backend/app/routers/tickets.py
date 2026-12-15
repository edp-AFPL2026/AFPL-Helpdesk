import logging
import re
from datetime import date, datetime, time, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from sqlalchemy import and_, case, delete, func, or_, select
from sqlalchemy.orm import Session, aliased

from app.database import get_db
from app.brand import TICKET_NUMBER_START
from app.deps import get_current_user, is_support_staff, require_admin, require_hod, require_support_or_admin
from app.enums import Priority, TicketStatus
from app.services.categories import check_names
from app.services.notifications import notify, notify_many
from app.services.device import device_rows, read_device
from app.models import Category, InboundEmail, Notification, RemoteSession, Ticket, TicketAttachment, TicketComment, TicketReassignment, TicketStatusHistory, User, UserSubType, utcnow
from app.schemas import ApprovalAction, AssignmentRow, SimilarSolutionOut, SuggestIn, TicketEmailIn, CommentIn, PriorityUpdate, ReassignIn, StatusUpdate, TargetDateUpdate, TicketListItem, TicketOut, TicketPage, UserLookup
from app.services import audit, email as mail
from app.services.app_settings import get_value
from app.services.assignment import SUPPORT_CAPABLE, open_ticket_counts, pick_assignee
from app.services.similar import AUTO_SEND_MIN, SimilarMatch, find_similar
from app.services.pdf import build_ticket_pdf
from app.services.storage import delete_image, image_bytes, image_url, upload_attachment, upload_ticket_image

router = APIRouter(prefix="/api/tickets", tags=["Tickets"])

# Support members may only move a ticket forward. Admin may set any status (e.g. re-open).
# Pending Approval / Rejected are HOD-managed; support cannot transition from them (empty set = no forward moves).
FORWARD = {
    "Open": {"In Progress", "Closed"},
    "In Progress": {"Closed"},
    "Closed": set(),
    "Pending Approval": set(),
    "Rejected": set(),
}
MAX_ATTACHMENTS = 10  # per ticket, at creation


# ---------------------------------------------------------------- helpers
def can_access(db: Session, user: User, t: Ticket) -> bool:
    """User: own tickets. Support: assigned tickets (plus own), and unassigned tickets in a category they
    cover (so they can pick one up - see /{id}/reassign). HOD: every ticket raised in their own department
    (read-only - see the /department list), plus every ticket routed to their own department's support team
    by category regardless of who raised it (read-only - see the /department-support list: a ticket raised
    by someone in another department can still land in this HOD's support queue by category, so department
    alone is not enough here). Admin: everything."""
    if user.role == "admin" or t.raised_by_id == user.id:
        return True
    if is_support_staff(user) and (t.assigned_to_id == user.id or (t.assigned_to_id is None and t.category in user.sub_types)):
        return True
    if user.role == "hod":
        dept = (user.department or "").strip().lower()
        if (t.department or "").strip().lower() == dept:
            return True
        cat_dept = db.scalar(select(Category.department).where(func.lower(Category.name) == t.category.lower()))
        if (cat_dept or "").strip().lower() == dept:
            return True
    return False


def get_ticket(db: Session, ticket_id: int, user: User) -> Ticket:
    t = db.get(Ticket, ticket_id)
    # Same 404 for "missing" and "not yours" so ticket numbers cannot be probed
    if not t or not can_access(db, user, t):
        raise HTTPException(404, "Ticket not found")
    return t


def serialize(t: Ticket) -> TicketOut:
    out = TicketOut.model_validate(t)
    out.image_url = image_url(t.image_path, t.id)  # fresh signed URL / API path on every read
    return out


def _suggestion_out(m: SimilarMatch) -> SimilarSolutionOut:
    t = m.ticket
    from app.schemas import AttachmentOut as _AOut
    attachments = [_AOut.model_validate(a) for a in (t.attachments or [])]
    return SimilarSolutionOut(
        ticket_id=t.id, code=t.code, title=t.title, category=t.category, solution=m.solution, source=m.source,
        resolved_by_name=t.resolved_by_name, closed_at=t.closed_at, resolution_days=m.resolution_days,
        score=m.score, matched_terms=m.matched_terms, attachments=attachments,
    )


SortBy = Literal["status_asc", "status_desc", "priority_asc", "priority_desc", "created_asc", "created_desc"]
STATUS_RANK = case({"Pending Approval": 1, "Open": 2, "In Progress": 3, "Rejected": 4, "Closed": 5}, value=Ticket.status, else_=6)
PRIORITY_RANK = case({"Critical": 1, "High": 2, "Medium": 3, "Low": 4}, value=Ticket.priority, else_=5)
SORT_COLUMNS = {"status": STATUS_RANK, "priority": PRIORITY_RANK, "created": Ticket.created_at}


def _is_overdue_cond(today: date):
    """A ticket counts as overdue once its target (due) date has passed and it is not yet Closed."""
    return and_(Ticket.target_date.is_not(None), Ticket.target_date < today,
                Ticket.status.not_in(["Closed", "Pending Approval", "Rejected"]))


def _overdue_rank(today: date):
    return case((_is_overdue_cond(today), 0), else_=1)


def _default_month(date_from: date | None, date_to: date | None) -> tuple[date | None, date | None]:
    """When no date range was asked for, show only the current (calendar) month by default - keeps the
    list from piling up with ancient history. Either date given at all means the caller is choosing
    their own range, so it is left untouched."""
    if date_from or date_to:
        return date_from, date_to
    today = datetime.now(timezone.utc).date()
    return today.replace(day=1), today


def _date_or_overdue_cond(date_from: date | None, date_to: date | None, today: date):
    """
    Restrict to tickets created in [date_from, date_to] - but a ticket that is currently overdue and
    still open is never hidden by this window, since it is live, actionable work, not history that a
    date filter should be able to bury. Returns None when no range applies (nothing to filter on).
    """
    in_range = []
    if date_from:
        in_range.append(Ticket.created_at >= _day_start(date_from))
    if date_to:
        in_range.append(Ticket.created_at <= _day_end(date_to))
    if not in_range:
        return None
    return or_(and_(*in_range), _is_overdue_cond(today))


def _search(stmt, q: str | None):
    """
    One box for every column of the list: ticket number (AF-1001, af1001, 1001), title, category, priority,
    status, who raised it, their department, and who it is assigned to.
    """
    q = (q or "").strip()
    if not q:
        return stmt
    assignee = aliased(User)
    like = f"%{q}%"
    conds = [
        Ticket.title.ilike(like), Ticket.category.ilike(like), Ticket.priority.ilike(like), Ticket.status.ilike(like),
        Ticket.raised_by_name.ilike(like), Ticket.department.ilike(like), assignee.name.ilike(like),
    ]
    digits = re.sub(r"^(?:af)?[\s-]*", "", q, flags=re.I)
    if digits.isdigit():
        conds.append(Ticket.id == int(digits) - TICKET_NUMBER_START)
    return stmt.outerjoin(assignee, assignee.id == Ticket.assigned_to_id).where(or_(*conds))


def _paginate(db: Session, stmt, limit: int, offset: int, sort: str | None = None) -> TicketPage:
    """
    With no explicit sort: overdue tickets first, then by priority (Critical -> High -> Medium -> Low),
    then newest first - so the tickets that most need attention are the first thing anyone sees.
    sort=status_asc:   Open -> In Progress -> Closed       (status_desc is the reverse)
    sort=priority_asc: Critical -> High -> Medium -> Low   (priority_desc is the reverse)
    Picking an explicit sort (by clicking a column header) overrides the overdue-first default.
    """
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    if sort:
        column, direction = sort.rsplit("_", 1)
        rank = SORT_COLUMNS[column]
        order = [rank.asc() if direction == "asc" else rank.desc(), Ticket.created_at.desc()]
    else:
        today = datetime.now(timezone.utc).date()
        order = [_overdue_rank(today).asc(), PRIORITY_RANK.asc(), Ticket.created_at.desc()]
    rows = db.scalars(stmt.order_by(*order).limit(limit).offset(offset)).unique().all()
    return TicketPage(total=total, items=[TicketListItem.model_validate(r) for r in rows])


def _day_start(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=timezone.utc)


def _day_end(d: date) -> datetime:
    return datetime.combine(d, time.max, tzinfo=timezone.utc)


# ---------------------------------------------------------------- create
@router.post("", response_model=TicketOut, status_code=201)
def create_ticket(
    request: Request,
    bg: BackgroundTasks,
    title: str = Form(..., min_length=3, max_length=200),
    description: str = Form(..., min_length=3, max_length=10000),
    category: str = Form(..., min_length=2, max_length=40),
    priority: Priority = Form(Priority.Medium),
    target_date: date | None = Form(None, description="When this should be resolved by (like a due date)"),
    raised_for_id: int | None = Form(None, description="Support/admin only: raise this ticket on behalf of someone else"),
    computer_name: str | None = Form(None, max_length=100),
    os_username: str | None = Form(None, max_length=100),
    image: UploadFile | None = File(None, description="Optional screenshot (JPEG/PNG/WebP, compressed on upload)"),
    attachments: list[UploadFile] = File([], description="Optional files (JPEG/PNG/WebP/PDF, up to 10 MB each)"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Multipart form. The image/attachments are optional and are not required to submit a ticket."""
    category = check_names(db, [category])[0]  # must be an enabled category
    cat_obj = db.scalar(select(Category).where(func.lower(Category.name) == category.lower()))
    needs_hod_approval = bool(cat_obj and cat_obj.requires_approval)
    device = read_device(request, computer_name, os_username)  # PC: name + Windows user are required

    raised_by = user
    created_by_id = created_by_name = None
    if raised_for_id is not None and raised_for_id != user.id:
        if user.role not in ("support", "admin"):
            raise HTTPException(403, "Only support members or an admin can raise a ticket for someone else")
        target = db.get(User, raised_for_id)
        if not target or target.account_status != "approved":
            raise HTTPException(400, "That person's account was not found or is not approved")
        raised_by = target
        created_by_id, created_by_name = user.id, user.name

    files = [f for f in [image, *attachments] if f is not None and f.filename]
    if len(files) > MAX_ATTACHMENTS + 1:
        raise HTTPException(400, f"Up to {MAX_ATTACHMENTS} files can be attached to a ticket")

    # tickets needing HOD approval are held until the HOD acts; skip auto-assign for now
    assignee = (pick_assignee(db, category) if get_value(db, "auto_assign") else None) if not needs_hod_approval else None

    # "Have we solved this before?" - looked up BEFORE the new ticket exists (so it can never match itself).
    # Best effort by design: a hiccup in suggestions must never stop someone raising their ticket.
    try:
        found = find_similar(db, title, description, category)
        auto_matches = found if found and found[0].score >= AUTO_SEND_MIN else []
    except Exception:  # noqa: BLE001
        logging.getLogger("helpdesk.tickets").exception("similar-ticket lookup failed; continuing without it")
        auto_matches = []

    initial_status = "Pending Approval" if needs_hod_approval else "Open"
    ticket = Ticket(
        title=title.strip(),
        description=description.strip(),
        category=category,
        priority=priority.value,
        status=initial_status,
        raised_by_id=raised_by.id,
        raised_by_name=raised_by.name,
        department=raised_by.department,
        created_by_id=created_by_id,
        created_by_name=created_by_name,
        target_date=target_date,
        assigned_to_id=assignee.id if assignee else None,
        **device,
    )
    ticket.history.append(TicketStatusHistory(status=initial_status, changed_by_id=user.id, changed_by_name=user.name))
    db.add(ticket)
    db.flush()  # gives the ticket its number, used in the file name and the notification
    if needs_hod_approval:
        hods = db.scalars(
            select(User).where(User.role == "hod", User.account_status == "approved",
                               func.lower(User.department) == raised_by.department.strip().lower())
        ).all()
        notify_many(db, [h.id for h in hods], f"Approval needed: {ticket.code}", f"{raised_by.name}: {ticket.title}",
                    f"/department-approvals", actor_id=user.id)
        for hod in hods:
            if hod.email:
                bg.add_task(
                    mail.notify_ticket_approval_needed,
                    hod.email, hod.name, ticket.code, ticket.title,
                    ticket.category, ticket.priority,
                    raised_by.name, raised_by.department or "",
                    ticket.description, f"{ticket.code}-hod-{hod.id}",
                )
    elif assignee:
        notify(db, assignee.id, f"New ticket {ticket.code} assigned to you", f"{user.name}: {ticket.title}",
               f"/tickets/{ticket.id}", actor_id=user.id)
    else:
        admin_ids = db.scalars(select(User.id).where(User.role == "admin", User.account_status == "approved")).all()
        notify_many(db, admin_ids, f"Ticket {ticket.code} has no support member", f"{ticket.category}: {ticket.title}",
                    f"/tickets/{ticket.id}", actor_id=user.id)
    if auto_matches:
        # no actor_id on purpose: this comes from the system, so it must reach the requester even when they
        # raised the ticket themselves
        top = auto_matches[0]
        notify(db, raised_by.id, f"We've solved something like this before ({ticket.code})",
               f"{top.ticket.code}: {top.solution}", f"/tickets/{ticket.id}")
    if image is not None and image.filename:
        # stored as <Department>/<your name>/AF-xxxx_screenshot_<id>.webp
        ticket.image_path = upload_ticket_image(image, raised_by.department, raised_by.name, ticket.code)
    for f in attachments:
        if not f or not f.filename:
            continue
        saved = upload_attachment(f, raised_by.department, raised_by.name, ticket.code)
        ticket.attachments.append(TicketAttachment(
            uploaded_by_id=user.id, uploaded_by_name=user.name, filename=saved["filename"],
            content_type=saved["content_type"], size=saved["size"], storage_ref=saved["ref"],
        ))
    db.commit()
    db.refresh(ticket)

    if not needs_hod_approval:
        if assignee:
            bg.add_task(
                mail.notify_ticket_assigned, assignee.email, assignee.name, ticket.code, ticket.title, ticket.priority,
                user.name, user.email, user.department, ticket.category, ticket.description, device_rows(ticket),
                thread_key=f"{ticket.code}-assignee",
            )
        else:
            admins = db.scalars(select(User.email).where(User.role == "admin", User.account_status == "approved")).all()
            bg.add_task(mail.notify_unassigned, list(admins), ticket.code, ticket.title, ticket.category)
    # confirms the ticket ID and status to whoever it is for, and becomes the root of their own mail thread
    bg.add_task(
        mail.notify_ticket_created, raised_by.email, raised_by.name, ticket.code, ticket.title, ticket.status,
        ticket.category, ticket.priority, thread_key=f"{ticket.code}-raiser",
    )
    if auto_matches:
        bg.add_task(
            mail.notify_similar_solutions, raised_by.email, raised_by.name, ticket.code, ticket.title,
            [(m.ticket.code, m.ticket.title, m.solution) for m in auto_matches], thread_key=f"{ticket.code}-raiser",
        )
    return serialize(ticket)


# ---------------------------------------------------------------- "have we solved this before?"
@router.post("/suggest", response_model=list[SimilarSolutionOut])
def suggest_solutions(data: SuggestIn, db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Called by the raise-a-ticket form while the person types: already-solved tickets that look like this
    one, with their written solutions, so the answer can reach them before they even submit."""
    return [_suggestion_out(m) for m in find_similar(db, data.title, data.description, data.category, limit=2)]


# ---------------------------------------------------------------- HOD approval queue
@router.get("/pending-approval", response_model=TicketPage)
def pending_approval_tickets(
    q: str | None = Query(None),
    tab: str = Query("pending"),   # "pending" | "approved" | "rejected"
    limit: int = Query(50, le=200),
    offset: int = 0,
    db: Session = Depends(get_db),
    user: User = Depends(require_hod),
):
    """Approval queue for HOD: pending, approved (became Open via HOD), or rejected."""
    status_map = {"pending": "Pending Approval", "approved": "Open", "rejected": "Rejected"}
    target_status = status_map.get(tab, "Pending Approval")

    dept_filter = func.lower(Ticket.department) == (user.department or "").strip().lower()

    if tab == "approved":
        # Tickets that went through HOD approval (have is_hod_action history entry with status=Open)
        from sqlalchemy import exists
        hod_approved = exists().where(
            TicketStatusHistory.ticket_id == Ticket.id,
            TicketStatusHistory.is_hod_action.is_(True),
            TicketStatusHistory.status == "Open",
        )
        stmt = select(Ticket).where(dept_filter, Ticket.is_archived.is_(False), hod_approved)
    else:
        stmt = select(Ticket).where(
            Ticket.status == target_status,
            Ticket.is_archived.is_(False),
            dept_filter,
        )
    stmt = _search(stmt, q)
    return _paginate(db, stmt, limit, offset)


@router.get("/admin-approvals", response_model=TicketPage)
def admin_approval_records(
    q: str | None = Query(None),
    tab: str = Query("pending"),
    limit: int = Query(50, le=200),
    offset: int = 0,
    db: Session = Depends(get_db),
    user: User = Depends(require_admin),
):
    """Admin view: all departments' approval records across pending/approved/rejected."""
    if tab == "approved":
        from sqlalchemy import exists
        hod_approved = exists().where(
            TicketStatusHistory.ticket_id == Ticket.id,
            TicketStatusHistory.is_hod_action.is_(True),
            TicketStatusHistory.status == "Open",
        )
        stmt = select(Ticket).where(Ticket.is_archived.is_(False), hod_approved)
    elif tab == "rejected":
        stmt = select(Ticket).where(Ticket.status == "Rejected", Ticket.is_archived.is_(False))
    else:
        stmt = select(Ticket).where(Ticket.status == "Pending Approval", Ticket.is_archived.is_(False))
    stmt = _search(stmt, q)
    return _paginate(db, stmt, limit, offset)


@router.post("/{ticket_id}/approve", response_model=TicketOut)
def approve_ticket(
    ticket_id: int,
    data: ApprovalAction,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """HOD or admin approves a pending-approval ticket. It becomes Open and is auto-assigned."""
    if user.role not in ("hod", "admin"):
        raise HTTPException(403, "Only HOD or admin can approve tickets")
    t = db.get(Ticket, ticket_id)
    if not t or t.status != "Pending Approval":
        raise HTTPException(404, "Ticket not found or not pending approval")
    if user.role == "hod" and (t.department or "").strip().lower() != (user.department or "").strip().lower():
        raise HTTPException(403, "This ticket is not in your department")

    assignee = pick_assignee(db, t.category) if get_value(db, "auto_assign") else None
    t.status = "Open"
    t.assigned_to_id = assignee.id if assignee else None
    t.approval_note = data.note
    t.history.append(TicketStatusHistory(status="Open", changed_by_id=user.id, changed_by_name=user.name, is_hod_action=True))
    db.commit()
    db.refresh(t)

    raiser = db.get(User, t.raised_by_id)
    if raiser:
        notify(db, raiser.id, f"Your ticket {t.code} was approved", f"Approved by {user.name}. It is now open and being handled.",
               f"/tickets/{t.id}", actor_id=user.id)
        bg.add_task(mail.notify_ticket_created, raiser.email, raiser.name, t.code, t.title, "Open",
                    t.category, t.priority, thread_key=f"{t.code}-raiser")
    if assignee:
        notify(db, assignee.id, f"New ticket {t.code} assigned to you", f"{t.raised_by_name}: {t.title}",
               f"/tickets/{t.id}", actor_id=user.id)
        bg.add_task(mail.notify_ticket_assigned, assignee.email, assignee.name, t.code, t.title, t.priority,
                    t.raised_by_name, raiser.email if raiser else "", t.department or "",
                    t.category, t.description, [],
                    thread_key=f"{t.code}-assignee")
    else:
        admin_ids_emails = db.scalars(select(User.email).where(User.role == "admin", User.account_status == "approved")).all()
        bg.add_task(mail.notify_unassigned, list(admin_ids_emails), t.code, t.title, t.category)
    return serialize(t)


@router.post("/{ticket_id}/reject", response_model=TicketOut)
def reject_ticket(
    ticket_id: int,
    data: ApprovalAction,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """HOD or admin rejects a pending-approval ticket with an optional reason."""
    if user.role not in ("hod", "admin"):
        raise HTTPException(403, "Only HOD or admin can reject tickets")
    t = db.get(Ticket, ticket_id)
    if not t or t.status != "Pending Approval":
        raise HTTPException(404, "Ticket not found or not pending approval")
    if user.role == "hod" and (t.department or "").strip().lower() != (user.department or "").strip().lower():
        raise HTTPException(403, "This ticket is not in your department")

    t.status = "Rejected"
    t.approval_note = data.note
    t.history.append(TicketStatusHistory(status="Rejected", changed_by_id=user.id, changed_by_name=user.name, is_hod_action=True))
    db.commit()
    db.refresh(t)

    raiser = db.get(User, t.raised_by_id)
    if raiser:
        msg = f"Rejected by {user.name}" + (f": {data.note}" if data.note else "")
        notify(db, raiser.id, f"Your ticket {t.code} was not approved", msg, f"/tickets/{t.id}", actor_id=user.id)
        bg.add_task(mail.notify_ticket_created, raiser.email, raiser.name, t.code, t.title, "Rejected",
                    t.category, t.priority, thread_key=f"{t.code}-raiser")
    return serialize(t)


# ---------------------------------------------------------------- report download
@router.get("/report/departments")
def report_departments(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Return sorted list of distinct department names that have at least one ticket."""
    if user.role not in ("admin", "hod"):
        raise HTTPException(403)
    rows = db.scalars(
        select(Ticket.department).distinct().where(
            Ticket.department.isnot(None), Ticket.department != ""
        )
    ).all()
    return sorted({d.strip() for d in rows if d and d.strip()})


@router.get("/report")
def download_report(
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    status: str | None = Query(None),
    priority: str | None = Query(None),
    category: str | None = Query(None),
    dept: str | None = Query(None),
    fmt: str = Query("pdf"),
    include_description: bool = Query(True),
    include_solution: bool = Query(True),
    include_comments: bool = Query(False),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if user.role not in ("admin", "hod", "support"):
        raise HTTPException(403, "Only admins, HODs and support members can download reports")

    stmt = select(Ticket).where(Ticket.is_archived.is_(False))

    if user.role == "support":
        dept_name = "Assigned to Me"
        stmt = stmt.where(Ticket.assigned_to_id == user.id)
    elif user.role == "hod":
        dept_name = (user.department or "My Department").strip()
        dept = dept_name.lower()
        # A HOD can see two overlapping sets of tickets - those raised by their own department
        # (/department) and those routed to their department's support team by category
        # (/department-support), which includes tickets raised by OTHER departments. The report must
        # cover both, or a ticket a HOD reassigned to themselves and solved (raised elsewhere, routed to
        # their team by category) would silently vanish from their own department's report.
        dept_categories = select(Category.name).where(func.lower(Category.department) == dept)
        stmt = stmt.where(or_(func.lower(Ticket.department) == dept, Ticket.category.in_(dept_categories)))
    elif dept:
        dept_name = dept.strip()
        stmt = stmt.where(func.lower(Ticket.department) == dept_name.lower())
    else:
        dept_name = "All Departments"

    if status:
        stmt = stmt.where(Ticket.status == status)
    if priority:
        stmt = stmt.where(Ticket.priority == priority)
    if category:
        stmt = stmt.where(Ticket.category == category)
    if date_from:
        try:
            df = datetime.strptime(date_from, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            stmt = stmt.where(Ticket.created_at >= df)
        except ValueError:
            pass
    if date_to:
        try:
            dt_end = datetime.strptime(date_to, "%Y-%m-%d").replace(hour=23, minute=59, second=59, tzinfo=timezone.utc)
            stmt = stmt.where(Ticket.created_at <= dt_end)
        except ValueError:
            pass

    tickets = db.scalars(stmt.order_by(Ticket.created_at.desc())).all()

    def _aware(dt):
        if dt is None:
            return None
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

    def _resolution_time(start, end):
        """Human-friendly duration: minutes/hours for quick fixes, days once it's a day or more -
        so a ticket closed in 20 minutes reads as "20 mins", not a misleading "0 days"."""
        if not start or not end:
            return None
        start, end = _aware(start), _aware(end)
        total_minutes = int((end - start).total_seconds() // 60)
        if total_minutes < 60:
            n = max(total_minutes, 1)
            return f"{n} min{'s' if n != 1 else ''}"
        total_hours = total_minutes // 60
        if total_hours < 24:
            return f"{total_hours} hour{'s' if total_hours != 1 else ''}"
        days = total_hours // 24
        return f"{days} day{'s' if days != 1 else ''}"

    if fmt == "csv":
        import csv as _csv
        import io as _io
        buf = _io.StringIO()
        writer = _csv.writer(buf)
        writer.writerow(["Sr. No.", "Ticket ID", "Issue or Problem", "Category", "Priority", "Status", "Department",
                         "Raised By", "Assigned To", "Created", "Closed", "Resolved In"])
        for i, t in enumerate(tickets, 1):
            resolved_in = _resolution_time(t.created_at, t.closed_at) or ""
            writer.writerow([
                i, t.code, t.title, t.category, t.priority, t.status, t.department,
                t.raised_by_name, t.assigned_to.name if t.assigned_to else "Unassigned",
                t.created_at.strftime("%d %b %Y") if t.created_at else "",
                t.closed_at.strftime("%d %b %Y") if t.closed_at else "",
                resolved_in,
            ])
        content = buf.getvalue().encode("utf-8-sig")
        fname = f"complaints-{dept_name.replace(' ', '-')}.csv"
        return Response(content, media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="{fname}"'})

    if fmt == "xlsx":
        import io as _io
        import openpyxl as _xl
        from openpyxl.styles import Font, PatternFill, Alignment, Border, Side, GradientFill
        from openpyxl.utils import get_column_letter

        wb = _xl.Workbook()
        ws = wb.active
        ws.title = "Complaints Report"

        headers = ["Sr. No.", "Ticket ID", "Issue or Problem", "Category", "Priority", "Status",
                   "Department", "Raised By", "Assigned To", "Created", "Closed", "Resolved In"]
        col_widths  = [5,  12,         32,                18,         12,          14,
                       16,            20,           18,            13,       13,       12]

        # ── Title banner (row 1) ──────────────────────────────────────────────
        ws.merge_cells(f"A1:{get_column_letter(len(headers))}1")
        title_cell = ws["A1"]
        report_label = f"Aakar Foundry — Complaints Report"
        if dept_name not in ("All Departments", "Assigned to Me"):
            report_label += f"  |  {dept_name}"
        if date_from or date_to:
            report_label += f"  |  {date_from or '…'} → {date_to or 'today'}"
        title_cell.value = report_label
        title_cell.font = Font(bold=True, color="FFFFFF", size=13)
        title_cell.fill = PatternFill("solid", fgColor="1E3A5F")
        title_cell.alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[1].height = 28

        # ── Column header (row 2) ─────────────────────────────────────────────
        hdr_fill = PatternFill("solid", fgColor="2E5D9E")
        hdr_font = Font(bold=True, color="FFFFFF", size=10)
        hdr_align = Alignment(horizontal="center", vertical="center", wrap_text=True)
        thin = Side(style="thin", color="B0B8C8")
        hdr_border = Border(left=thin, right=thin, top=thin, bottom=thin)

        for ci, (h, w) in enumerate(zip(headers, col_widths), 1):
            cell = ws.cell(row=2, column=ci, value=h)
            cell.font = hdr_font
            cell.fill = hdr_fill
            cell.alignment = hdr_align
            cell.border = hdr_border
            ws.column_dimensions[get_column_letter(ci)].width = w
        ws.row_dimensions[2].height = 20

        # ── Data rows ─────────────────────────────────────────────────────────
        p_colors = {"Critical": "C0392B", "High": "E07B00", "Medium": "1A6FAF", "Low": "1E8C3A"}
        s_bg     = {"Open": "DBEAFE", "In Progress": "FEF3C7",
                    "Closed": "DCFCE7", "Rejected": "FEE2E2", "Resolved": "DCFCE7"}
        s_fg     = {"Open": "1D4ED8", "In Progress": "92400E",
                    "Closed": "166534", "Rejected": "991B1B", "Resolved": "166534"}

        row_fills = ["FFFFFF", "F0F4FA"]   # alternating white / light blue-grey
        data_border = Border(left=thin, right=thin, top=thin, bottom=thin)

        for ri, (seq, t) in enumerate(((i + 1, t) for i, t in enumerate(tickets)), 3):
            resolved_in = _resolution_time(t.created_at, t.closed_at)

            row_data = [
                seq,
                t.code or "",
                t.title or "",
                t.category or "",
                t.priority or "",
                t.status or "",
                t.department or "",
                t.raised_by_name or "",
                t.assigned_to.name if t.assigned_to else "Unassigned",
                t.created_at.strftime("%d %b %Y") if t.created_at else "",
                t.closed_at.strftime("%d %b %Y") if t.closed_at else "—",
                resolved_in or "—",
            ]
            fill_color = row_fills[(ri - 3) % 2]
            row_fill = PatternFill("solid", fgColor=fill_color)

            for ci, val in enumerate(row_data, 1):
                cell = ws.cell(row=ri, column=ci, value=val)
                cell.fill = row_fill
                cell.border = data_border
                cell.alignment = Alignment(vertical="center", wrap_text=(ci == 2))
                cell.font = Font(size=10)

            # Priority cell — bold coloured text
            p_cell = ws.cell(row=ri, column=4)
            if t.priority in p_colors:
                p_cell.font = Font(bold=True, color=p_colors[t.priority], size=10)

            # Status cell — coloured badge background
            s_cell = ws.cell(row=ri, column=5)
            if t.status in s_bg:
                s_cell.fill = PatternFill("solid", fgColor=s_bg[t.status])
                s_cell.font = Font(bold=True, color=s_fg[t.status], size=10)
                s_cell.alignment = Alignment(horizontal="center", vertical="center")

            ws.row_dimensions[ri].height = 18

        # ── Polish ────────────────────────────────────────────────────────────
        ws.freeze_panes = "A3"
        ws.auto_filter.ref = f"A2:{get_column_letter(len(headers))}2"

        buf = _io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        fname = f"complaints-{dept_name.replace(' ', '-')}.xlsx"
        XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        return Response(buf.read(), media_type=XLSX,
                        headers={"Content-Disposition": f'attachment; filename="{fname}"'})

    from app.services.pdf import build_report_pdf
    pdf_bytes = build_report_pdf(
        tickets, dept_name, date_from, date_to, status, priority, category,
        include_description=include_description,
        include_solution=include_solution,
        include_comments=include_comments,
    )
    fname = f"complaints-{dept_name.replace(' ', '-')}.pdf"
    return Response(pdf_bytes, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="{fname}"'})


# ---------------------------------------------------------------- lists
@router.get("/mine", response_model=TicketPage)
def my_tickets(
    status: TicketStatus | None = None,
    category: str | None = Query(None, max_length=80),
    overdue: bool = False,
    date_from: date | None = None,
    date_to: date | None = None,
    all_time: bool = Query(False, description="Skip the current-month default and show every period"),
    q: str | None = Query(None, description="Ticket number or title"),
    limit: int = Query(50, le=200),
    offset: int = 0,
    sort: SortBy | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """
    Ticket history of the logged-in person: status, comments, images (open a ticket for details).
    By default only this calendar month's tickets are shown (pass date_from/date_to, or all_time=true,
    for a wider view) - a ticket that is currently overdue and still open is always included regardless.
    """
    today = datetime.now(timezone.utc).date()
    if not all_time:
        date_from, date_to = _default_month(date_from, date_to)
    stmt = select(Ticket).where(Ticket.raised_by_id == user.id, Ticket.is_archived.is_(False))
    if status:
        stmt = stmt.where(Ticket.status == status.value)
    if category:
        stmt = stmt.where(Ticket.category == category)
    if overdue:
        stmt = stmt.where(_is_overdue_cond(today))
    date_cond = _date_or_overdue_cond(date_from, date_to, today)
    if date_cond is not None:
        stmt = stmt.where(date_cond)
    stmt = _search(stmt, q)
    return _paginate(db, stmt, limit, offset, sort)


@router.get("/assigned", response_model=TicketPage)
def assigned_tickets(
    status: TicketStatus | None = None,
    priority: Priority | None = None,
    category: str | None = Query(None, max_length=80),
    department: str | None = Query(None, max_length=120),
    overdue: bool = False,
    date_from: date | None = None,
    date_to: date | None = None,
    all_time: bool = Query(False, description="Skip the current-month default and show every period"),
    q: str | None = Query(None, description="Ticket number or title"),
    limit: int = Query(50, le=200),
    offset: int = 0,
    sort: SortBy | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_support_or_admin),
):
    """
    Tickets assigned to me (including ones I already closed = 'tickets I handled'). By default only this
    calendar month's tickets are shown; a ticket that is currently overdue and still open is always
    included regardless, so the backlog that needs action is never silently filtered out.
    """
    today = datetime.now(timezone.utc).date()
    if not all_time:
        date_from, date_to = _default_month(date_from, date_to)
    stmt = select(Ticket).where(Ticket.assigned_to_id == user.id, Ticket.is_archived.is_(False))
    if status:
        stmt = stmt.where(Ticket.status == status.value)
    if priority:
        stmt = stmt.where(Ticket.priority == priority)
    if category:
        stmt = stmt.where(Ticket.category == category)
    if department:
        stmt = stmt.where(Ticket.department == department)
    if overdue:
        stmt = stmt.where(_is_overdue_cond(today))
    date_cond = _date_or_overdue_cond(date_from, date_to, today)
    if date_cond is not None:
        stmt = stmt.where(date_cond)
    stmt = _search(stmt, q)
    return _paginate(db, stmt, limit, offset, sort)


@router.get("/department", response_model=TicketPage)
def department_tickets(
    status: TicketStatus | None = None,
    category: str | None = Query(None, max_length=80),
    overdue: bool = False,
    date_from: date | None = None,
    date_to: date | None = None,
    all_time: bool = Query(False, description="Skip the current-month default and show every period"),
    q: str | None = Query(None, description="Ticket number or title"),
    raised_by_id: int | None = Query(None, description="Narrow to complaints raised by this one person (Tickets by person panel)"),
    limit: int = Query(50, le=200),
    offset: int = 0,
    sort: SortBy | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_hod),
):
    """
    HOD: every complaint raised by their own department - who raised it, and its current status -
    read-only. By default only this calendar month's complaints are shown; one that is currently
    overdue and still open is always included regardless.
    """
    today = datetime.now(timezone.utc).date()
    if not all_time:
        date_from, date_to = _default_month(date_from, date_to)
    stmt = select(Ticket).where(
        func.lower(Ticket.department) == (user.department or "").strip().lower(), Ticket.is_archived.is_(False)
    )
    if status:
        stmt = stmt.where(Ticket.status == status.value)
    if category:
        stmt = stmt.where(Ticket.category == category)
    if overdue:
        stmt = stmt.where(_is_overdue_cond(today))
    if raised_by_id:
        stmt = stmt.where(Ticket.raised_by_id == raised_by_id)
    date_cond = _date_or_overdue_cond(date_from, date_to, today)
    if date_cond is not None:
        stmt = stmt.where(date_cond)
    stmt = _search(stmt, q)
    return _paginate(db, stmt, limit, offset, sort)


@router.get("/department-support", response_model=TicketPage)
def department_support_tickets(
    status: TicketStatus | None = None,
    category: str | None = Query(None, max_length=80),
    overdue: bool = False,
    date_from: date | None = None,
    date_to: date | None = None,
    all_time: bool = Query(False, description="Skip the current-month default and show every period"),
    q: str | None = Query(None, description="Ticket number or title"),
    support_id: int | None = Query(None, description="Narrow to complaints assigned to this one team member (Tickets by person panel)"),
    limit: int = Query(50, le=200),
    offset: int = 0,
    sort: SortBy | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_hod),
):
    """
    HOD: every complaint routed to their own department's support team (by category), regardless of who
    raised it - who it is currently assigned to, read-only oversight of the team's queue. This is the
    "Department Complaint" view; /department above is the separate "raised by my department" view.
    """
    today = datetime.now(timezone.utc).date()
    if not all_time:
        date_from, date_to = _default_month(date_from, date_to)
    dept = (user.department or "").strip().lower()
    dept_categories = select(Category.name).where(func.lower(Category.department) == dept)
    stmt = select(Ticket).where(Ticket.category.in_(dept_categories), Ticket.is_archived.is_(False))
    if status:
        stmt = stmt.where(Ticket.status == status.value)
    if category:
        stmt = stmt.where(Ticket.category == category)
    if overdue:
        stmt = stmt.where(_is_overdue_cond(today))
    if support_id:
        stmt = stmt.where(Ticket.assigned_to_id == support_id)
    date_cond = _date_or_overdue_cond(date_from, date_to, today)
    if date_cond is not None:
        stmt = stmt.where(date_cond)
    stmt = _search(stmt, q)
    return _paginate(db, stmt, limit, offset, sort)


@router.get("", response_model=TicketPage)
def all_tickets(
    status: TicketStatus | None = None,
    category: str | None = None,
    priority: Priority | None = None,
    support_id: int | None = None,
    raised_by_id: int | None = Query(None, description="Narrow to tickets raised by this person (Tickets by person panel)"),
    unassigned: bool = False,
    overdue: bool = False,
    date_from: date | None = None,
    date_to: date | None = None,
    all_time: bool = Query(False, description="Skip the current-month default and show every period"),
    q: str | None = Query(None, description="Search title / requester"),
    limit: int = Query(50, le=200),
    offset: int = 0,
    sort: SortBy | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """
    By default only this calendar month's tickets are shown (pass date_from/date_to, or all_time=true,
    for a wider view) - a ticket that is currently overdue and still open is always included regardless.
    """
    today = datetime.now(timezone.utc).date()
    if not all_time:
        date_from, date_to = _default_month(date_from, date_to)
    stmt = select(Ticket)
    if status:
        stmt = stmt.where(Ticket.status == status.value)
    if category:
        stmt = stmt.where(Ticket.category == category)
    if priority:
        stmt = stmt.where(Ticket.priority == priority.value)
    if support_id:
        stmt = stmt.where(Ticket.assigned_to_id == support_id)
    if raised_by_id:
        stmt = stmt.where(Ticket.raised_by_id == raised_by_id)
    if unassigned:
        stmt = stmt.where(Ticket.assigned_to_id.is_(None))
    if overdue:
        stmt = stmt.where(_is_overdue_cond(today))
    date_cond = _date_or_overdue_cond(date_from, date_to, today)
    if date_cond is not None:
        stmt = stmt.where(date_cond)
    stmt = _search(stmt, q)
    return _paginate(db, stmt, limit, offset, sort)


# ---------------------------------------------------------------- single ticket
@router.get("/{ticket_id}", response_model=TicketOut)
def get_one(ticket_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return serialize(get_ticket(db, ticket_id, user))


@router.get("/{ticket_id}/related", response_model=list[SimilarSolutionOut])
def related_solved(ticket_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Already-SOLVED tickets that resemble this one, with how they were fixed - never open or unsolved ones.
    Support and admin use it to fix the ticket faster; the requester sees the same list as suggestions.
    A HOD's read-only view of someone else's ticket gets none (they cannot act on it anyway)."""
    t = get_ticket(db, ticket_id, user)
    if user.role == "hod" and t.raised_by_id != user.id and not (user.is_support and t.assigned_to_id == user.id):
        return []
    return [_suggestion_out(m) for m in find_similar(db, t.title, t.description, t.category, exclude_id=t.id)]


@router.patch("/{ticket_id}/status", response_model=TicketOut)
def update_status(
    ticket_id: int,
    data: StatusUpdate,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    t = get_ticket(db, ticket_id, user)
    is_assignee = is_support_staff(user) and t.assigned_to_id == user.id
    if user.role != "admin" and not is_assignee:
        raise HTTPException(403, "Only the assigned support member or an admin can change the status")

    new = data.status.value
    if new == t.status:
        raise HTTPException(400, f"Ticket is already {new}")
    if user.role != "admin" and new not in FORWARD[t.status]:
        raise HTTPException(400, f"Cannot move a ticket from {t.status} to {new}")

    t.status = new
    t.closed_at = utcnow() if new == "Closed" else None
    if new == "Closed" and data.resolution and data.resolution.strip():
        # the knowledge base grows one closed ticket at a time (see app/services/similar.py)
        t.resolution = data.resolution.strip()
        t.resolved_by_name = user.name
    t.history.append(TicketStatusHistory(status=new, changed_by_id=user.id, changed_by_name=user.name))
    notify_many(db, [t.raised_by_id, t.assigned_to_id], f"Ticket {t.code} is now {new}", f"{user.name} changed it: {t.title}",
                f"/tickets/{t.id}", actor_id=user.id)
    db.commit()
    db.refresh(t)

    if new == "Closed":
        bg.add_task(mail.notify_ticket_closed, t.raised_by.email, t.raised_by.name, t.code, t.title, thread_key=f"{t.code}-raiser")
    elif new == "In Progress":
        bg.add_task(mail.notify_ticket_in_progress, t.raised_by.email, t.raised_by.name, t.code, t.title, thread_key=f"{t.code}-raiser")
    elif new == "Open":
        bg.add_task(mail.notify_ticket_reopened, t.raised_by.email, t.raised_by.name, t.code, t.title, thread_key=f"{t.code}-raiser")
    return serialize(t)


@router.post("/{ticket_id}/reopen", response_model=TicketOut)
def reopen_ticket(
    ticket_id: int,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Ticket raiser or admin can reopen a Closed ticket. Sends email to the assigned support member."""
    t = get_ticket(db, ticket_id, user)
    if t.status != "Closed":
        raise HTTPException(400, "Only closed tickets can be reopened")
    if user.role != "admin" and t.raised_by_id != user.id and t.assigned_to_id != user.id:
        raise HTTPException(403, "Only the ticket raiser, assigned support member, or an admin can reopen a ticket")
    # Enforce the reopen window for non-admin requesters. 0 = only the same calendar day it was
    # closed; N = that day plus N more days.
    if user.role != "admin" and t.raised_by_id == user.id:
        window = get_value(db, "reopen_window_days")
        if window is not None and t.closed_at:
            closed_date = t.closed_at.date()
            deadline = datetime.combine(closed_date, time.max, tzinfo=timezone.utc) + timedelta(days=int(window))
            if utcnow() > deadline:
                if int(window) == 0:
                    raise HTTPException(400, f"This ticket can only be reopened on the day it was closed ({closed_date.strftime('%d %b %Y')}).")
                raise HTTPException(400, f"This ticket can no longer be reopened — the {window}-day window closed on {deadline.strftime('%d %b %Y')}.")

    t.status = "Open"
    t.closed_at = None
    t.history.append(TicketStatusHistory(
        status="Open",
        changed_by_id=user.id,
        changed_by_name=user.name,
        note="Reopened",
    ))
    notify_many(db, [t.assigned_to_id], f"Ticket {t.code} has been reopened",
                f"{user.name} reopened it: {t.title}", f"/tickets/{t.id}", actor_id=user.id)
    db.commit()
    db.refresh(t)

    # Email the raiser (confirmation) and the assigned support member (action needed)
    bg.add_task(mail.notify_ticket_reopened, t.raised_by.email, t.raised_by.name, t.code, t.title, thread_key=f"{t.code}-raiser")
    if t.assigned_to_id and t.assigned_to:
        bg.add_task(
            mail.notify_ticket_reopened_support,
            t.assigned_to.email, t.assigned_to.name, t.code, t.title,
            user.name, thread_key=f"{t.code}-support",
        )
    return serialize(t)


@router.patch("/{ticket_id}/priority", response_model=TicketOut)
def update_priority(
    ticket_id: int, data: PriorityUpdate, db: Session = Depends(get_db), user: User = Depends(require_support_or_admin),
):
    """The assigned support member, or an admin, can re-triage a ticket's priority."""
    t = get_ticket(db, ticket_id, user)
    is_assignee = is_support_staff(user) and t.assigned_to_id == user.id
    if user.role != "admin" and not is_assignee:
        raise HTTPException(403, "Only the assigned support member or an admin can change the priority")
    new = data.priority.value
    if new == t.priority:
        raise HTTPException(400, f"Priority is already {new}")
    old = t.priority
    t.priority = new
    t.comments.append(TicketComment(author_id=user.id, author_name=user.name, text=f"Priority changed from {old} to {new}"))
    notify_many(db, [t.raised_by_id, t.assigned_to_id], f"Priority of {t.code} changed to {new}", f"{user.name}: {t.title}",
                f"/tickets/{t.id}", actor_id=user.id)
    db.commit()
    db.refresh(t)
    return serialize(t)


@router.patch("/{ticket_id}/target-date", response_model=TicketOut)
def update_target_date(
    ticket_id: int, data: TargetDateUpdate, db: Session = Depends(get_db), user: User = Depends(require_admin),
):
    """Set or clear the target (due) date - admin only. Support members can see it but not change it."""
    t = get_ticket(db, ticket_id, user)
    t.target_date = data.target_date
    t.due_reminder_sent_at = None  # a new (or pushed-out) date can warn the assignee again closer to the time
    db.commit()
    db.refresh(t)
    return serialize(t)


@router.get("/lookup/users", response_model=list[UserLookup])
def lookup_users(
    q: str = Query("", max_length=100, description="Name, username or department"),
    db: Session = Depends(get_db),
    _: User = Depends(require_support_or_admin),
):
    """For the "raise this ticket for someone else" picker. Approved accounts only."""
    stmt = select(User).where(User.account_status == "approved").order_by(User.name).limit(20)
    q = q.strip()
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(User.name.ilike(like), User.username.ilike(like), User.department.ilike(like)))
    return db.scalars(stmt).unique().all()


def _category_department(db: Session, category: str) -> str:
    return db.scalar(select(Category.department).where(func.lower(Category.name) == category.strip().lower())) or ""


def _can_manage_ticket_reassignment(db: Session, actor: User, t: Ticket) -> bool:
    """Whether `actor` (a non-admin) may reassign this ticket at all. A plain support member is limited to
    their own personal categories. A Department-Support-HOD instead gets authority over every ticket routed
    to their whole department (not just their own personal sub_types) - they oversee the team's queue (see
    /department-support), so they can route any of it, including a ticket someone else already holds."""
    if actor.role == "hod" and actor.is_support:
        return _category_department(db, t.category).strip().lower() == (actor.department or "").strip().lower()
    return t.category in actor.sub_types


def _department_team(db: Session, department: str) -> list[User]:
    """Every support-capable, approved member who handles at least one category belonging to `department`
    - a Department-Support-HOD's whole team, not just whoever happens to hold one particular category."""
    dept = (department or "").strip().lower()
    return db.scalars(
        select(User)
        .join(UserSubType, UserSubType.user_id == User.id)
        .join(Category, func.lower(Category.name) == func.lower(UserSubType.name))
        .where(SUPPORT_CAPABLE, User.account_status == "approved", func.lower(Category.department) == dept)
        .order_by(User.name)
    ).unique().all()


@router.get("/{ticket_id}/reassign-options", response_model=list[AssignmentRow])
def reassign_options(
    ticket_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_support_or_admin),
):
    """Who this ticket could be reassigned to. For a plain support member: every support-capable member who
    shares its exact category. For a Department-Support-HOD: their whole department's support team, since
    their oversight (see /department-support) is not limited to their own personal categories. Either way,
    includes the actor themselves, so they can pick up an unassigned (or reassigned) ticket for themselves."""
    t = get_ticket(db, ticket_id, actor)
    is_dept_hod = actor.role == "hod" and actor.is_support
    if actor.role != "admin" and not _can_manage_ticket_reassignment(db, actor, t):
        raise HTTPException(403, "You can only reassign tickets in your own support category")
    if is_dept_hod:
        team = _department_team(db, actor.department)
    else:
        team = db.scalars(
            select(User)
            .join(UserSubType, UserSubType.user_id == User.id)
            .where(SUPPORT_CAPABLE, User.account_status == "approved", UserSubType.name == t.category)
            .order_by(User.name)
        ).unique().all()
    counts = open_ticket_counts(db, [m.id for m in team])
    return [
        AssignmentRow(
            support_id=m.id, support_name=m.name, sub_types=m.sub_types,
            availability=m.availability, open_tickets=counts.get(m.id, 0), tickets=[],
        )
        for m in team
    ]


@router.patch("/{ticket_id}/reassign", response_model=TicketOut)
def reassign(
    ticket_id: int,
    data: ReassignIn,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    actor: User = Depends(require_support_or_admin),
):
    """
    Admin can reassign any ticket at any time (e.g. the member is absent).
    A support member can reassign a ticket that is already theirs, or one still unassigned in a category
    they cover - to a teammate who shares that category, or to themselves (picking it up). They cannot
    touch a ticket someone else already holds, or one outside their own category.
    A Department-Support-HOD instead has oversight of their whole department's queue (see
    /department-support): they can reassign any ticket routed there - including one already held by a
    teammate - to themselves or anyone else on the team, the same way an admin could for that department.
    """
    t = get_ticket(db, ticket_id, actor)
    is_dept_hod = actor.role == "hod" and actor.is_support
    if actor.role != "admin":
        if not _can_manage_ticket_reassignment(db, actor, t):
            raise HTTPException(403, "You can only reassign tickets in your own support category")
        if not is_dept_hod and t.assigned_to_id not in (None, actor.id):
            raise HTTPException(403, "Only the current assignee, or an admin, can reassign this ticket")

    target = db.get(User, data.to_user_id)
    if not target or not is_support_staff(target) or target.account_status != "approved":
        raise HTTPException(400, "Target must be an active support member")
    if is_dept_hod:
        # Delegating within their own department's team, not necessarily this exact category - same
        # roster as /reassign-options.
        if not any(m.id == target.id for m in _department_team(db, actor.department)):
            raise HTTPException(400, "Target must be on your department's support team")
    elif actor.role != "admin" and t.category not in target.sub_types:
        raise HTTPException(400, "Target must cover the same category as this ticket")
    if t.assigned_to_id == target.id:
        raise HTTPException(400, "Ticket is already assigned to this person")

    previous = t.assigned_to
    t.reassignments.append(
        TicketReassignment(
            from_user_id=previous.id if previous else None,
            from_user_name=previous.name if previous else None,
            to_user_id=target.id,
            to_user_name=target.name,
            by_user_id=actor.id,
            by_user_name=actor.name,
        )
    )
    t.assigned_to_id = target.id
    notify(db, target.id, f"Ticket {t.code} assigned to you", f"{t.raised_by.name}: {t.title}", f"/tickets/{t.id}", actor_id=actor.id)
    if previous:
        notify(db, previous.id, f"Ticket {t.code} was moved to {target.name}", t.title, None, actor_id=actor.id)
    notify(db, t.raised_by_id, f"Ticket {t.code} is now handled by {target.name}", t.title, f"/tickets/{t.id}", actor_id=actor.id)
    db.commit()
    db.refresh(t)
    bg.add_task(
        mail.notify_ticket_assigned, target.email, target.name, t.code, t.title, t.priority,
        t.raised_by.name, t.raised_by.email, t.raised_by.department, t.category, t.description, device_rows(t),
        thread_key=f"{t.code}-assignee",
    )
    return serialize(t)


@router.post("/{ticket_id}/comments", response_model=TicketOut, status_code=201)
def add_comment(
    ticket_id: int, data: CommentIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    """Users: own tickets. Support: assigned tickets. Admin: all. HOD: read-only, except on a ticket they
    raised themselves, or one routed to their department that they've picked up (Department-Support-HOD)."""
    t = get_ticket(db, ticket_id, user)
    if user.role == "hod" and t.raised_by_id != user.id and not (user.is_support and t.assigned_to_id == user.id):
        raise HTTPException(403, "HOD access to other people's tickets is read-only")
    if is_support_staff(user) and t.assigned_to_id != user.id and t.raised_by_id != user.id:
        # can_access now also allows seeing an unassigned ticket in your category so you can pick it up
        # (see /{id}/reassign) - but you cannot act on it until you actually do.
        raise HTTPException(403, "Reassign this ticket to yourself first")
    t.comments.append(TicketComment(author_id=user.id, author_name=user.name, text=data.text.strip()))
    notify_many(db, [t.raised_by_id, t.assigned_to_id], f"New comment on {t.code}", f"{user.name}: {data.text.strip()}",
                f"/tickets/{t.id}", actor_id=user.id)
    db.commit()
    db.refresh(t)
    return serialize(t)


@router.post("/{ticket_id}/email", response_model=TicketOut)
def email_other_party(
    ticket_id: int, data: TicketEmailIn, bg: BackgroundTasks, db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """
    Emails the other person on the ticket (requester <-> assigned support). The portal sends it, so it works
    without a mail app on the PC; replies go to the sender, and a note is kept in the ticket's comments.
    """
    t = get_ticket(db, ticket_id, user)
    if user.role == "hod" and t.raised_by_id != user.id and not (user.is_support and t.assigned_to_id == user.id):
        raise HTTPException(403, "HOD access to other people's tickets is read-only")
    target = t.raised_by if user.id == t.assigned_to_id else t.assigned_to
    if target is None or not target.email:
        raise HTTPException(400, "There is nobody with an email address to write to on this ticket yet")
    if target.id == user.id:
        raise HTTPException(400, "You cannot email yourself")
    text = data.message.strip()
    from html import escape
    body = (
        f"<p>Hello {escape(target.name)},</p>"
        f"<p>{escape(user.name)} wrote about ticket <b>{escape(t.code)}</b> ({escape(t.title)}):</p>"
        f"<blockquote style='border-left:3px solid #ccc;margin:8px 0;padding:4px 12px'>{escape(text).replace(chr(10), '<br>')}</blockquote>"
        f"<p>Reply to this email to answer {escape(user.name)} directly.</p>"
    )
    role = "raiser" if target.id == t.raised_by_id else "assignee"
    # same subject as every other email on this ticket, to this recipient, or it will not join the same thread
    bg.add_task(mail.send_email, target.email, mail.ticket_subject(t.code, t.title), body, user.name, user.email, thread_key=f"{t.code}-{role}")
    t.comments.append(TicketComment(author_id=user.id, author_name=user.name, text=f"✉ Emailed {target.name}: {text}"))
    audit.log(db, user, "ticket_email", f"{t.code} to {target.name}")
    db.commit()
    db.refresh(t)
    return serialize(t)


MAX_ATTACHMENTS_PER_UPLOAD = 10  # per /attachments call, same ceiling as at creation time


@router.post("/{ticket_id}/attachments", response_model=TicketOut, status_code=201)
def add_attachment(
    ticket_id: int,
    bg: BackgroundTasks,
    files: list[UploadFile] = File(..., description="One or more PDFs/images (JPEG/PNG/WebP), up to 10 MB each"),
    note: str | None = Form(None, max_length=1000),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Any user who can see the ticket (requester, support, admin, HOD) can attach files."""
    t = get_ticket(db, ticket_id, user)
    if user.role == "hod" and t.raised_by_id != user.id and not (user.is_support and t.assigned_to_id == user.id):
        raise HTTPException(403, "HOD access to other people's tickets is read-only")
    files = [f for f in files if f is not None and f.filename]
    if not files:
        raise HTTPException(400, "Choose at least one file")
    if len(files) > MAX_ATTACHMENTS_PER_UPLOAD:
        raise HTTPException(400, f"Up to {MAX_ATTACHMENTS_PER_UPLOAD} files can be sent at once")
    note = (note or "").strip() or None

    saved_list = []
    for f in files:
        saved = upload_attachment(f, t.raised_by.department, t.raised_by.name, t.code)
        saved_list.append(saved)
        t.attachments.append(TicketAttachment(
            uploaded_by_id=user.id, uploaded_by_name=user.name, filename=saved["filename"],
            content_type=saved["content_type"], size=saved["size"], storage_ref=saved["ref"], note=note,
        ))

    names = ", ".join(s["filename"] for s in saved_list)
    what = "a file" if len(saved_list) == 1 else f"{len(saved_list)} files"
    notify_many(db, [t.raised_by_id, t.assigned_to_id], f"{user.name} sent {what} on {t.code}", names,
                f"/tickets/{t.id}", actor_id=user.id)
    db.commit()
    db.refresh(t)
    if t.raised_by_id != user.id:
        email_attachments = []
        for s in saved_list:
            data = image_bytes(s["ref"])
            if data:
                email_attachments.append((data, s["filename"], s["content_type"]))
        bg.add_task(mail.notify_attachment_added, t.raised_by.email, t.raised_by.name, t.code, t.title,
                    user.name, [s["filename"] for s in saved_list], note, thread_key=f"{t.code}-raiser",
                    attachments=email_attachments)
    return serialize(t)


def _attachment(db: Session, ticket_id: int, attachment_id: int, user: User) -> tuple[Ticket, TicketAttachment]:
    t = get_ticket(db, ticket_id, user)
    a = next((x for x in t.attachments if x.id == attachment_id), None)
    if not a:
        raise HTTPException(404, "Attachment not found")
    return t, a


@router.get("/{ticket_id}/attachments/{attachment_id}")
def download_attachment(
    ticket_id: int, attachment_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    """Everyone who may see the ticket (the requester too) can open the file."""
    _, a = _attachment(db, ticket_id, attachment_id, user)
    data = image_bytes(a.storage_ref)
    if data is None:
        raise HTTPException(502, "The file could not be loaded right now")
    safe = a.filename.replace('"', "").replace("\r", "").replace("\n", "")
    return Response(
        content=data, media_type=a.content_type,
        headers={"Content-Disposition": f'inline; filename="{safe}"', "Cache-Control": "private, max-age=3600",
                 "X-Content-Type-Options": "nosniff"},
    )


@router.delete("/{ticket_id}/attachments/{attachment_id}", response_model=TicketOut)
def remove_attachment(
    ticket_id: int, attachment_id: int, db: Session = Depends(get_db), user: User = Depends(require_support_or_admin)
):
    """The person who attached it, or the admin, can take it off again."""
    t, a = _attachment(db, ticket_id, attachment_id, user)
    if user.role != "admin" and a.uploaded_by_id != user.id:
        raise HTTPException(403, "Only the person who attached this file or the admin can remove it")
    ref = a.storage_ref
    t.attachments.remove(a)
    db.commit()
    try:
        delete_image(ref)
    except Exception:  # noqa: BLE001
        pass  # the record is gone; a leftover file in storage is harmless
    db.refresh(t)
    return serialize(t)


@router.delete("/{ticket_id}")
def delete_ticket(ticket_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """
    Permanently removes the ticket - comments, status history, attachments, reassignments, any remote-assist
    sessions, and the bell notifications that pointed to it. The person who raised it and whoever it was assigned
    to stop seeing it at once; it is gone from every list and from the dashboards. This cannot be undone.

    If this ticket came from an email, that email record is removed too (the portal never keeps a record of mail
    it decided not to act on) - it stops showing anywhere in the Email inbox, exactly as if it had never arrived.
    """
    t = db.get(Ticket, ticket_id)
    if not t:
        raise HTTPException(404, "Ticket not found")
    code, title = t.code, t.title

    for a in t.attachments:  # best effort: the record is gone from the database either way
        try:
            delete_image(a.storage_ref)
        except Exception:  # noqa: BLE001
            pass
    if t.image_path:
        try:
            delete_image(t.image_path)
        except Exception:  # noqa: BLE001
            pass

    db.execute(delete(InboundEmail).where(InboundEmail.ticket_id == ticket_id))
    db.execute(delete(RemoteSession).where(RemoteSession.ticket_id == ticket_id))
    db.execute(delete(Notification).where(Notification.link == f"/tickets/{ticket_id}"))

    audit.log(db, admin, "ticket_deleted", f"{code}: {title}")
    db.delete(t)  # cascades: comments, status history, attachments, reassignments
    db.commit()
    return {"deleted": True, "code": code}


@router.get("/{ticket_id}/image")
def ticket_image(ticket_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """
    The screenshot, only for people who may see the ticket (same rules as GET /{id}).
    Used for images stored in Google Drive, which are never public.
    """
    t = get_ticket(db, ticket_id, user)
    if not t.image_path:
        raise HTTPException(404, "This ticket has no image")
    data = image_bytes(t.image_path)
    if data is None:
        raise HTTPException(502, "The image could not be loaded right now")
    return Response(content=data, media_type="image/webp", headers={"Cache-Control": "private, max-age=3600"})


@router.get("/{ticket_id}/pdf")
def ticket_pdf(ticket_id: int, db: Session = Depends(get_db), user: User = Depends(require_support_or_admin)):
    """Printable summary: details, timeline, comments, assignee. Support (their own tickets) and admin only."""
    t = get_ticket(db, ticket_id, user)
    return Response(
        content=build_ticket_pdf(t),
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{t.code}.pdf"'},
    )
