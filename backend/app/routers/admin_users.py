from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin
from app.enums import AccountStatus, Role
from app.models import ProfileChangeRequest, Ticket, TicketReassignment, User, utcnow
from app.routers.auth import request_out
from app.schemas import BookingDecision, ProfileRequestOut, RoleChange, UserEdit, RoleChangeResult, SupportCreate, SupportUpdate, SupportWorkload, UserOut
from app.security import hash_password
from app.services import email as mail
from app.services.assignment import open_ticket_counts, pick_assignee

router = APIRouter(prefix="/api/admin", tags=["Admin - Users"], dependencies=[Depends(require_admin)])


def _get_manageable(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    if user.role == "admin":
        raise HTTPException(403, "Admin accounts cannot be changed through the app")
    return user


@router.get("/users", response_model=list[UserOut])
def list_users(
    status: AccountStatus | None = None,
    role: Role | None = None,
    q: str | None = Query(None, description="Search name / email / department"),
    limit: int = Query(100, le=500),
    offset: int = 0,
    db: Session = Depends(get_db),
):
    stmt = select(User).order_by(User.created_at.desc())
    if status:
        stmt = stmt.where(User.account_status == status.value)
    if role:
        stmt = stmt.where(User.role == role.value)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(User.name.ilike(like), User.email.ilike(like), User.department.ilike(like)))
    return db.scalars(stmt.limit(limit).offset(offset)).unique().all()


@router.patch("/users/{user_id}/approve", response_model=UserOut)
def approve(user_id: int, bg: BackgroundTasks, db: Session = Depends(get_db)):
    user = _get_manageable(db, user_id)
    user.account_status = "approved"
    db.commit()
    bg.add_task(mail.notify_account_decision, user.email, user.name, True)
    return user


@router.patch("/users/{user_id}/reject", response_model=UserOut)
def reject(user_id: int, bg: BackgroundTasks, db: Session = Depends(get_db)):
    user = _get_manageable(db, user_id)
    user.account_status = "rejected"
    db.commit()
    bg.add_task(mail.notify_account_decision, user.email, user.name, False)
    return user


@router.patch("/users/{user_id}/deactivate", response_model=UserOut)
def deactivate(user_id: int, db: Session = Depends(get_db)):
    user = _get_manageable(db, user_id)
    user.account_status = "deactivated"
    db.commit()
    return user


@router.patch("/users/{user_id}", response_model=UserOut)
def edit_user(user_id: int, data: UserEdit, bg: BackgroundTasks, db: Session = Depends(get_db)):
    """Admin changes a person's name, email or department. Takes effect immediately, no approval needed."""
    user = _get_manageable(db, user_id)
    old_email = user.email
    if data.email is not None and data.email.lower() != user.email:
        if db.scalar(select(User).where(User.email == data.email.lower(), User.id != user.id)):
            raise HTTPException(409, "Another account already uses this email")
        user.email = data.email.lower()
    if data.name is not None:
        user.name = data.name.strip()
    if data.department is not None:
        user.department = data.department.strip()
    # an admin edit settles anything the person had waiting
    for r in db.scalars(select(ProfileChangeRequest).where(ProfileChangeRequest.user_id == user.id, ProfileChangeRequest.status == "pending")):
        r.status, r.admin_remarks, r.decided_at = "withdrawn", "Replaced by an edit from the admin", utcnow()
    db.commit()
    if user.email != old_email:
        bg.add_task(mail.notify_email_changed, old_email, user.name, user.email)
    return user


# ------------------------------------------------------------ profile change requests
@router.get("/profile-requests", response_model=list[ProfileRequestOut])
def list_profile_requests(status: str = Query("pending", pattern="^(pending|approved|rejected|withdrawn|all)$"), db: Session = Depends(get_db)):
    stmt = select(ProfileChangeRequest).order_by(ProfileChangeRequest.created_at.desc())
    if status != "all":
        stmt = stmt.where(ProfileChangeRequest.status == status)
    return [request_out(r) for r in db.scalars(stmt.limit(200)).unique().all()]


def _get_request(db: Session, request_id: int) -> ProfileChangeRequest:
    r = db.get(ProfileChangeRequest, request_id)
    if not r:
        raise HTTPException(404, "Request not found")
    if r.status != "pending":
        raise HTTPException(400, f"This request is already {r.status}")
    return r


@router.patch("/profile-requests/{request_id}/approve", response_model=ProfileRequestOut)
def approve_profile_request(
    request_id: int,
    bg: BackgroundTasks,
    data: BookingDecision | None = None,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    r = _get_request(db, request_id)
    user = r.user
    old_email = user.email
    if r.email and db.scalar(select(User).where(User.email == r.email, User.id != user.id)):
        raise HTTPException(409, "Cannot approve: another account now uses this email. Reject the request instead.")
    if r.name:
        user.name = r.name
    if r.email:
        user.email = r.email
    if r.department:
        user.department = r.department
    r.status, r.decided_by_id, r.decided_at = "approved", admin.id, utcnow()
    r.admin_remarks = data.remarks if data else None
    db.commit()
    bg.add_task(mail.notify_profile_decision, user.email, user.name, True, r.admin_remarks)
    if user.email != old_email:
        bg.add_task(mail.notify_email_changed, old_email, user.name, user.email)
    return request_out(r)


@router.patch("/profile-requests/{request_id}/reject", response_model=ProfileRequestOut)
def reject_profile_request(
    request_id: int,
    bg: BackgroundTasks,
    data: BookingDecision | None = None,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    r = _get_request(db, request_id)
    r.status, r.decided_by_id, r.decided_at = "rejected", admin.id, utcnow()
    r.admin_remarks = data.remarks if data else None
    db.commit()
    bg.add_task(mail.notify_profile_decision, r.user.email, r.user.name, False, r.admin_remarks)
    return request_out(r)


@router.patch("/users/{user_id}/role", response_model=RoleChangeResult)
def change_role(
    user_id: int,
    data: RoleChange,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """
    User -> Support: needs the category (sub-type) the person will handle.
    Support -> User: their open tickets are handed to another available support member of the same
    category (logged as a reassignment); if nobody can take one, it is left unassigned and the admins are told.
    """
    user = _get_manageable(db, user_id)
    if user.account_status != "approved":
        raise HTTPException(400, "Approve this account first, then change its role")
    reassigned = unassigned = 0

    if data.role.value == "support":
        user.role = "support"
        user.availability = "available"
        user.set_sub_types([s.value for s in data.sub_types])
    else:
        if user.role == "support":
            user.role = "user"
            user.set_sub_types([])
            db.flush()
            open_tickets = db.scalars(
                select(Ticket).where(
                    Ticket.assigned_to_id == user.id, Ticket.status != "Closed", Ticket.is_archived.is_(False)
                )
            ).unique().all()
            for t in open_tickets:
                target = pick_assignee(db, t.category)
                t.assigned_to_id = target.id if target else None
                if target:
                    t.reassignments.append(TicketReassignment(
                        from_user_id=user.id, from_user_name=user.name,
                        to_user_id=target.id, to_user_name=target.name,
                        by_user_id=admin.id, by_user_name=admin.name,
                    ))
                    reassigned += 1
                    bg.add_task(mail.notify_ticket_assigned, target.email, target.name, t.code, t.title, t.priority)
                else:
                    unassigned += 1
        user.role = "user"
    db.commit()
    db.refresh(user)
    return RoleChangeResult(user=user, reassigned=reassigned, unassigned=unassigned)


# ------------------------------------------------------------ support accounts
@router.post("/support", response_model=UserOut, status_code=201)
def create_support(data: SupportCreate, db: Session = Depends(get_db)):
    """Admin creates Support accounts only (never Admin). They are approved immediately."""
    email = data.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "An account with this email already exists")
    user = User(
        name=data.name.strip(),
        email=email,
        department=data.department.strip(),
        password_hash=hash_password(data.password),
        role="support",
        account_status="approved",
        availability="available",
    )
    user.set_sub_types([s.value for s in data.sub_types])
    db.add(user)
    db.commit()
    return user


@router.get("/support", response_model=list[SupportWorkload])
def list_support(db: Session = Depends(get_db)):
    members = db.scalars(
        select(User).where(User.role == "support", User.account_status != "rejected").order_by(User.name)
    ).unique().all()
    counts = open_ticket_counts(db, [m.id for m in members])
    return [
        SupportWorkload(
            id=m.id, name=m.name, email=m.email, sub_types=m.sub_types,
            availability=m.availability, open_tickets=counts.get(m.id, 0),
        )
        for m in members
    ]


@router.patch("/support/{user_id}", response_model=UserOut)
def update_support(user_id: int, data: SupportUpdate, db: Session = Depends(get_db)):
    """Edit sub-type(s) and Available / On Leave status. (Changing a role is done in change_role.)"""
    user = _get_manageable(db, user_id)
    if user.role != "support":
        raise HTTPException(400, "This person is not a support member")
    if data.sub_types is not None:
        user.set_sub_types([s.value for s in data.sub_types])
    if data.availability is not None:
        user.availability = data.availability.value
    if user.role == "support" and not user.sub_types:
        raise HTTPException(400, "A support member needs at least one sub-type")
    db.commit()
    return user
