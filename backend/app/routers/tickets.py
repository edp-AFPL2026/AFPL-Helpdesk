from datetime import date, datetime, time, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Response, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, require_admin, require_support_or_admin
from app.enums import Category, Priority, TicketStatus
from app.models import Ticket, TicketComment, TicketReassignment, TicketStatusHistory, User, utcnow
from app.schemas import CommentIn, ReassignIn, StatusUpdate, TicketListItem, TicketOut, TicketPage
from app.services import email as mail
from app.services.assignment import pick_assignee
from app.services.pdf import build_ticket_pdf
from app.services.storage import image_bytes, image_url, upload_ticket_image

router = APIRouter(prefix="/api/tickets", tags=["Tickets"])

# Support members may only move a ticket forward. Admin may set any status (e.g. re-open).
FORWARD = {"Open": {"In Progress", "Closed"}, "In Progress": {"Closed"}, "Closed": set()}


# ---------------------------------------------------------------- helpers
def can_access(user: User, t: Ticket) -> bool:
    """User: own tickets. Support: assigned tickets (plus own). Admin: everything."""
    return user.role == "admin" or t.raised_by_id == user.id or (
        user.role == "support" and t.assigned_to_id == user.id
    )


def get_ticket(db: Session, ticket_id: int, user: User) -> Ticket:
    t = db.get(Ticket, ticket_id)
    # Same 404 for "missing" and "not yours" so ticket numbers cannot be probed
    if not t or not can_access(user, t) or (t.is_archived and user.role != "admin"):
        raise HTTPException(404, "Ticket not found")
    return t


def serialize(t: Ticket) -> TicketOut:
    out = TicketOut.model_validate(t)
    out.image_url = image_url(t.image_path, t.id)  # fresh signed URL / API path on every read
    return out


def _paginate(db: Session, stmt, limit: int, offset: int) -> TicketPage:
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    rows = db.scalars(stmt.order_by(Ticket.created_at.desc()).limit(limit).offset(offset)).unique().all()
    return TicketPage(total=total, items=[TicketListItem.model_validate(r) for r in rows])


def _day_start(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=timezone.utc)


def _day_end(d: date) -> datetime:
    return datetime.combine(d, time.max, tzinfo=timezone.utc)


# ---------------------------------------------------------------- create
@router.post("", response_model=TicketOut, status_code=201)
def create_ticket(
    bg: BackgroundTasks,
    title: str = Form(..., min_length=3, max_length=200),
    description: str = Form(..., min_length=3, max_length=10000),
    category: Category = Form(...),
    priority: Priority = Form(Priority.Medium),
    image: UploadFile | None = File(None, description="Optional screenshot (JPEG/PNG/WebP, compressed on upload)"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Multipart form. The image is optional and is not required to submit a ticket."""
    image_path = None
    if image is not None and image.filename:
        image_path = upload_ticket_image(image)

    assignee = pick_assignee(db, category.value)
    ticket = Ticket(
        title=title.strip(),
        description=description.strip(),
        category=category.value,
        priority=priority.value,
        status="Open",
        raised_by_id=user.id,
        raised_by_name=user.name,
        department=user.department,
        assigned_to_id=assignee.id if assignee else None,
        image_path=image_path,
    )
    ticket.history.append(TicketStatusHistory(status="Open", changed_by_id=user.id, changed_by_name=user.name))
    db.add(ticket)
    db.commit()
    db.refresh(ticket)

    if assignee:
        bg.add_task(mail.notify_ticket_assigned, assignee.email, assignee.name, ticket.code, ticket.title, ticket.priority)
    else:
        admins = db.scalars(select(User.email).where(User.role == "admin", User.account_status == "approved")).all()
        bg.add_task(mail.notify_unassigned, list(admins), ticket.code, ticket.title, ticket.category)
    return serialize(ticket)


# ---------------------------------------------------------------- lists
@router.get("/mine", response_model=TicketPage)
def my_tickets(
    status: TicketStatus | None = None,
    limit: int = Query(50, le=200),
    offset: int = 0,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Ticket history of the logged-in person: status, comments, images (open a ticket for details)."""
    stmt = select(Ticket).where(Ticket.raised_by_id == user.id, Ticket.is_archived.is_(False))
    if status:
        stmt = stmt.where(Ticket.status == status.value)
    return _paginate(db, stmt, limit, offset)


@router.get("/assigned", response_model=TicketPage)
def assigned_tickets(
    status: TicketStatus | None = None,
    limit: int = Query(50, le=200),
    offset: int = 0,
    db: Session = Depends(get_db),
    user: User = Depends(require_support_or_admin),
):
    """Tickets assigned to me (including ones I already closed = 'tickets I handled')."""
    stmt = select(Ticket).where(Ticket.assigned_to_id == user.id, Ticket.is_archived.is_(False))
    if status:
        stmt = stmt.where(Ticket.status == status.value)
    return _paginate(db, stmt, limit, offset)


@router.get("", response_model=TicketPage)
def all_tickets(
    status: TicketStatus | None = None,
    category: Category | None = None,
    priority: Priority | None = None,
    support_id: int | None = None,
    unassigned: bool = False,
    date_from: date | None = None,
    date_to: date | None = None,
    q: str | None = Query(None, description="Search title / requester"),
    include_archived: bool = False,
    limit: int = Query(50, le=200),
    offset: int = 0,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    stmt = select(Ticket)
    if not include_archived:
        stmt = stmt.where(Ticket.is_archived.is_(False))
    if status:
        stmt = stmt.where(Ticket.status == status.value)
    if category:
        stmt = stmt.where(Ticket.category == category.value)
    if priority:
        stmt = stmt.where(Ticket.priority == priority.value)
    if support_id:
        stmt = stmt.where(Ticket.assigned_to_id == support_id)
    if unassigned:
        stmt = stmt.where(Ticket.assigned_to_id.is_(None))
    if date_from:
        stmt = stmt.where(Ticket.created_at >= _day_start(date_from))
    if date_to:
        stmt = stmt.where(Ticket.created_at <= _day_end(date_to))
    if q:
        like = f"%{q}%"
        stmt = stmt.where(Ticket.title.ilike(like) | Ticket.raised_by_name.ilike(like))
    return _paginate(db, stmt, limit, offset)


# ---------------------------------------------------------------- single ticket
@router.get("/{ticket_id}", response_model=TicketOut)
def get_one(ticket_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return serialize(get_ticket(db, ticket_id, user))


@router.patch("/{ticket_id}/status", response_model=TicketOut)
def update_status(
    ticket_id: int,
    data: StatusUpdate,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    t = get_ticket(db, ticket_id, user)
    is_assignee = user.role == "support" and t.assigned_to_id == user.id
    if user.role != "admin" and not is_assignee:
        raise HTTPException(403, "Only the assigned support member or an admin can change the status")

    new = data.status.value
    if new == t.status:
        raise HTTPException(400, f"Ticket is already {new}")
    if user.role != "admin" and new not in FORWARD[t.status]:
        raise HTTPException(400, f"Cannot move a ticket from {t.status} to {new}")

    t.status = new
    t.closed_at = utcnow() if new == "Closed" else None
    t.history.append(TicketStatusHistory(status=new, changed_by_id=user.id, changed_by_name=user.name))
    db.commit()
    db.refresh(t)

    if new == "Closed":
        bg.add_task(mail.notify_ticket_closed, t.raised_by.email, t.raised_by.name, t.code, t.title)
    return serialize(t)


@router.patch("/{ticket_id}/reassign", response_model=TicketOut)
def reassign(
    ticket_id: int,
    data: ReassignIn,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Admin can reassign at any time (e.g. the member is absent). Who/when is recorded."""
    t = get_ticket(db, ticket_id, admin)
    target = db.get(User, data.to_user_id)
    if not target or target.role != "support" or target.account_status != "approved":
        raise HTTPException(400, "Target must be an active support member")
    if t.assigned_to_id == target.id:
        raise HTTPException(400, "Ticket is already assigned to this person")

    previous = t.assigned_to
    t.reassignments.append(
        TicketReassignment(
            from_user_id=previous.id if previous else None,
            from_user_name=previous.name if previous else None,
            to_user_id=target.id,
            to_user_name=target.name,
            by_user_id=admin.id,
            by_user_name=admin.name,
        )
    )
    t.assigned_to_id = target.id
    db.commit()
    db.refresh(t)
    bg.add_task(mail.notify_ticket_assigned, target.email, target.name, t.code, t.title, t.priority)
    return serialize(t)


@router.post("/{ticket_id}/comments", response_model=TicketOut, status_code=201)
def add_comment(
    ticket_id: int, data: CommentIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    """Users: own tickets. Support: assigned tickets. Admin: all."""
    t = get_ticket(db, ticket_id, user)
    t.comments.append(TicketComment(author_id=user.id, author_name=user.name, text=data.text.strip()))
    db.commit()
    db.refresh(t)
    return serialize(t)


@router.patch("/{ticket_id}/archive", response_model=TicketOut)
def archive(ticket_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Tickets are never hard-deleted. Admin can only archive them."""
    t = get_ticket(db, ticket_id, admin)
    t.is_archived = True
    db.commit()
    return serialize(t)


@router.patch("/{ticket_id}/unarchive", response_model=TicketOut)
def unarchive(ticket_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    t = get_ticket(db, ticket_id, admin)
    t.is_archived = False
    db.commit()
    return serialize(t)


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
def ticket_pdf(ticket_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Printable summary: details, timeline, comments, assignee. Same access rules as viewing the ticket."""
    t = get_ticket(db, ticket_id, user)
    return Response(
        content=build_ticket_pdf(t),
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{t.code}.pdf"'},
    )
