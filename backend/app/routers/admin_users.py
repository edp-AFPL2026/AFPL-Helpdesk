from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin
from app.enums import AccountStatus, Role
from app.models import Ticket, TicketReassignment, User, utcnow
from app.schemas import AssetManagerIn, BookingDecision, HallManagerIn, HodSupportIn, MessageOut, PasswordReset, RoleChange, UserEdit, RoleChangeResult, SupportCreate, UserCreate, SupportUpdate, SupportWorkload, UserOut, UserPermissionsIn
from app.security import hash_password
from app.services import audit, email as mail
from app.services.departments import check_department
from app.services.notifications import notify
from app.services.usernames import check_new_username, suggest_username
from app.services.assignment import SUPPORT_CAPABLE, open_ticket_counts, pick_assignee
from app.services.categories import check_names
from app.services.device import device_rows
from app.services.user_import import build_export, build_support_export, build_template, import_employees

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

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
    department: str | None = None,
    q: str | None = Query(None, description="Search name / username / email / department"),
    limit: int = Query(100, le=500),
    offset: int = 0,
    db: Session = Depends(get_db),
):
    stmt = select(User).order_by(User.created_at.desc())
    if status:
        stmt = stmt.where(User.account_status == status.value)
    if role:
        stmt = stmt.where(User.role == role.value)
    if department:
        stmt = stmt.where(func.lower(User.department) == department.strip().lower())
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(User.name.ilike(like), User.username.ilike(like), User.email.ilike(like), User.department.ilike(like)))
    return db.scalars(stmt.limit(limit).offset(offset)).unique().all()


@router.get("/users/import-template")
def download_import_template():
    """A blank .xlsx (with example rows and a Read me sheet) to fill in and re-upload."""
    return Response(
        content=build_template(), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="employee-import-template.xlsx"'},
    )


@router.get("/users/export")
def export_users(db: Session = Depends(get_db)):
    """Everyone's details as a .xlsx - name, username, email, department, role, status, hall manager, registered."""
    return Response(
        content=build_export(db), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="users-export.xlsx"'},
    )


@router.get("/users/{user_id}", response_model=UserOut)
def get_user(user_id: int, db: Session = Depends(get_db)):
    return _get_manageable(db, user_id)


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
def deactivate(user_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    user = _get_manageable(db, user_id)
    user.account_status = "deactivated"
    user.token_version = (user.token_version or 0) + 1
    audit.log(db, admin, "account_deactivated", f"{user.name} ({user.username})")
    db.commit()
    return user


@router.patch("/users/{user_id}", response_model=UserOut)
def edit_user(user_id: int, data: UserEdit, bg: BackgroundTasks, db: Session = Depends(get_db)):
    """Admin changes a person's name, email or department. Takes effect immediately, no approval needed."""
    user = _get_manageable(db, user_id)
    old_email = user.email
    if data.email is not None and data.email.lower() != user.email:
        user.email = data.email.lower()  # an email may be shared by several people
    if data.username is not None and data.username.strip().lower() != (user.username or ""):
        user.username = check_new_username(db, data.username, exclude_id=user.id)
    if data.name is not None:
        user.name = data.name.strip()
    if data.department is not None:
        user.department = check_department(db, data.department, already_held=user.department)
    db.commit()
    if user.email != old_email:
        bg.add_task(mail.notify_email_changed, old_email, user.name, user.email)
    return user




@router.patch("/users/{user_id}/password", response_model=MessageOut)
def reset_password(user_id: int, data: PasswordReset, bg: BackgroundTasks, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """
    For a person who forgot their password: the admin sets a new one, no existing password needed.
    Works for users and support members (not admins). The new password is NOT put in the email -
    the admin tells the person directly, and the person should change it under Profile after signing in.
    """
    user = _get_manageable(db, user_id)
    if len(set(data.new_password)) < 3 or data.new_password.strip() != data.new_password:
        raise HTTPException(400, "Choose a stronger password without spaces at the start or end")
    user.password_hash = hash_password(data.new_password)
    user.token_version = (user.token_version or 0) + 1  # signs the person out everywhere
    audit.log(db, admin, "password_reset", f"{user.name} ({user.username})")
    notify(db, user.id, "Your password was reset by the admin", "Sign in with the new password and change it under Profile.", "/profile")
    db.commit()
    bg.add_task(mail.notify_password_reset, user.email, user.name)
    return {"message": f"{user.name}'s password was changed."}


@router.patch("/users/{user_id}/hall-manager", response_model=UserOut)
def set_hall_manager(user_id: int, data: HallManagerIn, db: Session = Depends(get_db)):
    """Make a person hall manager (or remove it). Works for users and support members."""
    user = _get_manageable(db, user_id)
    if data.enabled and user.account_status != "approved":
        raise HTTPException(400, "Approve this account first")
    user.is_hall_manager = data.enabled
    db.commit()
    return user




@router.patch("/users/{user_id}/permissions", response_model=UserOut)
def update_user_permissions(user_id: int, data: UserPermissionsIn, db: Session = Depends(get_db)):
    """Set narrowly scoped asset permissions; admin/asset-manager access remains unchanged."""
    user = _get_manageable(db, user_id)
    if user.account_status != "approved":
        raise HTTPException(400, "Approve this account before granting permissions")
    user.is_hall_manager = data.is_hall_manager
    user.is_asset_manager = data.is_asset_manager
    user.can_view_asset_details = data.can_view_asset_details
    user.can_create_assets = data.can_create_assets
    user.can_create_amc = data.can_create_amc
    user.amc_category = __import__('json').dumps(data.amc_category) if data.amc_category else None
    user.can_create_license = data.can_create_license
    user.can_create_vendor = data.can_create_vendor
    user.can_view_asset_history = data.can_view_asset_history
    user.can_view_asset_repairs = data.can_view_asset_repairs
    user.can_view_all_tickets = data.can_view_all_tickets
    user.can_view_amc_dashboard = data.can_view_amc_dashboard
    user.can_view_license_dashboard = data.can_view_license_dashboard
    user.can_view_my_assets = data.can_view_my_assets
    user.can_assign_assets = data.can_assign_assets
    user.can_revoke_assets = data.can_revoke_assets
    import json as _json
    user.create_asset_groups = _json.dumps(data.create_asset_groups) if data.create_asset_groups else None
    db.commit()
    db.refresh(user)
    return user

@router.patch("/users/{user_id}/asset-manager", response_model=UserOut)
def set_asset_manager(user_id: int, data: AssetManagerIn, db: Session = Depends(get_db)):
    """Make a person asset manager (or remove it): full access to Vendors / IT Assets / AMC, like an admin for that area."""
    user = _get_manageable(db, user_id)
    if data.enabled and user.account_status != "approved":
        raise HTTPException(400, "Approve this account first")
    user.is_asset_manager = data.enabled
    db.commit()
    return user


@router.patch("/users/{user_id}/hod-support", response_model=UserOut)
def set_hod_support(user_id: int, data: HodSupportIn, db: Session = Depends(get_db)):
    """Make a HOD also a support member (or remove it): their chosen categories can then be auto-assigned
    to them just like a plain support member, on top of their usual read-only department view."""
    user = _get_manageable(db, user_id)
    if user.role != "hod":
        raise HTTPException(400, "Only a HOD can be given this extra capability")
    if data.enabled and user.account_status != "approved":
        raise HTTPException(400, "Approve this account first")
    user.is_support = data.enabled
    if data.enabled:
        user.set_sub_types(check_names(db, data.sub_types, user.sub_types, department=user.department))
        user.can_post_notices = data.can_post_notices
    else:
        user.set_sub_types([])
        user.can_post_notices = False
    db.commit()
    db.refresh(user)
    return user


@router.patch("/users/{user_id}/role", response_model=RoleChangeResult)
def change_role(
    user_id: int,
    data: RoleChange,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """
    User/HOD -> Support: needs the category (sub-type) the person will handle.
    Support -> User/HOD: their open tickets are handed to another available support member of the same
    category (logged as a reassignment); if nobody can take one, it is left unassigned and the admins are told.
    HOD: a read-only role that sees every complaint raised in the person's own department - no sub-types needed.
    """
    user = _get_manageable(db, user_id)
    if user.account_status != "approved":
        raise HTTPException(400, "Approve this account first, then change its role")
    reassigned = unassigned = 0
    old_role = user.role
    # True for a plain support member, or a HOD the admin had also made a support member (see /hod-support) -
    # either way they may have tickets auto-assigned to them that need handing off if they lose that capability.
    was_support_capable = old_role == "support" or (old_role == "hod" and bool(user.is_support))

    if data.role.value == "support":
        user.role = "support"
        user.availability = "available"
        user.set_sub_types(check_names(db, data.sub_types, user.sub_types, department=user.department))
        user.is_support = False  # meaningless outside "hod"; keep it tidy
        user.can_post_notices = data.can_post_notices
    else:
        if was_support_capable and data.role.value != old_role:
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
                        note=f"{user.name} was a Support user — auto-reassigned on role change",
                    ))
                    reassigned += 1
                    bg.add_task(
                        mail.notify_ticket_assigned, target.email, target.name, t.code, t.title, t.priority,
                        t.raised_by.name, t.raised_by.email, t.raised_by.department, t.category, t.description, device_rows(t),
                    )
                else:
                    unassigned += 1
        elif not was_support_capable:
            user.set_sub_types([])  # HOD and user carry no sub-types
        if data.role.value != "hod":
            user.is_support = False  # meaningless outside "hod"; keep it tidy
        if was_support_capable and data.role.value != old_role:
            user.can_post_notices = False  # meaningless once they're no longer support-capable
        user.role = data.role.value  # "user" or "hod"
    user.token_version = (user.token_version or 0) + 1
    audit.log(db, admin, "role_changed", f"{user.name} ({user.username}) is now {user.role}")
    db.commit()
    db.refresh(user)
    return RoleChangeResult(user=user, reassigned=reassigned, unassigned=unassigned)


# ------------------------------------------------------------ employee + support accounts
@router.post("/users", response_model=UserOut, status_code=201)
def create_user(data: UserCreate, bg: BackgroundTasks, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Admin creates an employee (role: user). Only an admin can create accounts; they are approved immediately."""
    email = data.email.lower()  # may be shared with other people; the username is what is unique
    username = check_new_username(db, data.username) if data.username and data.username.strip() else suggest_username(db, data.name)
    user = User(
        name=data.name.strip(),
        username=username,
        email=email,
        department=check_department(db, data.department),
        password_hash=hash_password(data.password),
        role="user",
        account_status="approved",
        is_hall_manager=data.is_hall_manager,
        is_asset_manager=data.is_asset_manager,
        can_view_asset_details=data.can_view_asset_details,
        can_create_assets=data.can_create_assets,
        can_create_amc=data.can_create_amc,
        amc_category=__import__('json').dumps(data.amc_category) if data.amc_category else None,
        can_create_license=data.can_create_license,
        can_create_vendor=data.can_create_vendor,
        can_view_asset_history=data.can_view_asset_history,
        can_view_asset_repairs=data.can_view_asset_repairs,
        can_view_all_tickets=data.can_view_all_tickets,
        can_view_amc_dashboard=data.can_view_amc_dashboard,
        can_view_license_dashboard=data.can_view_license_dashboard,
        can_view_my_assets=data.can_view_my_assets,
        can_assign_assets=data.can_assign_assets,
        can_revoke_assets=data.can_revoke_assets,
        create_asset_groups=__import__('json').dumps(data.create_asset_groups) if data.create_asset_groups else None,
    )
    db.add(user)
    audit.log(db, admin, "account_created", f"{user.name} ({user.username}), user")
    db.commit()
    return user


# ------------------------------------------------------------ bulk import / export
@router.post("/users/import")
def import_users(
    file: UploadFile = File(..., description=".xlsx (the template) or .csv with the same columns"),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """
    Bulk-creates employee accounts from a filled-in copy of the template. Every row is validated on its
    own, so a few bad rows do not stop the good ones; the response lists which rows failed and why.
    """
    result = import_employees(db, file, admin.name)
    audit.log(db, admin, "accounts_imported", f"{result['created']} created, {len(result['failed'])} failed")
    return result


# ------------------------------------------------------------ support accounts
@router.post("/support", response_model=UserOut, status_code=201)
def create_support(data: SupportCreate, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Admin creates Support accounts only (never Admin). They are approved immediately."""
    email = data.email.lower()
    username = check_new_username(db, data.username) if data.username and data.username.strip() else suggest_username(db, data.name)
    department = check_department(db, data.department)
    user = User(
        name=data.name.strip(),
        username=username,
        email=email,
        department=department,
        password_hash=hash_password(data.password),
        role="support",
        account_status="approved",
        availability="available",
        can_post_notices=data.can_post_notices,
    )
    user.set_sub_types(check_names(db, data.sub_types, department=department))
    db.add(user)
    audit.log(db, admin, "account_created", f"{user.name} ({user.username}), support")
    db.commit()
    return user


@router.get("/support", response_model=list[SupportWorkload])
def list_support(db: Session = Depends(get_db)):
    members = db.scalars(
        select(User).where(SUPPORT_CAPABLE, User.account_status != "rejected").order_by(User.name)
    ).unique().all()
    counts = open_ticket_counts(db, [m.id for m in members])
    return [
        SupportWorkload(
            id=m.id, name=m.name, username=m.username, email=m.email, department=m.department, sub_types=m.sub_types,
            availability=m.availability, open_tickets=counts.get(m.id, 0), can_post_notices=bool(m.can_post_notices),
        )
        for m in members
    ]


@router.get("/support/export")
def export_support(db: Session = Depends(get_db)):
    """Download all support members as a styled .xlsx file."""
    members = db.scalars(
        select(User).where(SUPPORT_CAPABLE, User.account_status != "rejected").order_by(User.name)
    ).unique().all()
    counts = open_ticket_counts(db, [m.id for m in members])

    class _Row:
        pass

    rows = []
    for m in members:
        r = _Row()
        r.name = m.name
        r.username = m.username or ""
        r.email = m.email
        r.department = m.department or ""
        r.sub_types = m.sub_types or []
        r.availability = m.availability
        r.can_post_notices = bool(m.can_post_notices)
        r.open_tickets = counts.get(m.id, 0)
        rows.append(r)

    return Response(
        content=build_support_export(rows),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="support-team-export.xlsx"'},
    )


@router.patch("/support/{user_id}", response_model=UserOut)
def update_support(user_id: int, data: SupportUpdate, db: Session = Depends(get_db)):
    """Edit sub-type(s) and Available / On Leave status. (Changing a role is done in change_role.)"""
    user = _get_manageable(db, user_id)
    if user.role != "support":
        raise HTTPException(400, "This person is not a support member")
    if data.sub_types is not None:
        user.set_sub_types(check_names(db, data.sub_types, user.sub_types, department=user.department))
    if data.availability is not None:
        user.availability = data.availability.value
    if data.can_post_notices is not None:
        user.can_post_notices = data.can_post_notices
    if user.role == "support" and not user.sub_types:
        raise HTTPException(400, "A support member needs at least one sub-type")
    db.commit()
    return user


@router.get("/audit")
def audit_log(
    q: str | None = Query(None, max_length=100),
    action: str | None = Query(None, max_length=60),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    """The audit trail, newest first, one page at a time."""
    from app.models import AuditLog

    cond = []
    if q:
        like = f"%{q}%"
        cond.append(or_(AuditLog.actor_name.ilike(like), AuditLog.action.ilike(like), AuditLog.detail.ilike(like), AuditLog.ip.ilike(like)))
    if action:
        cond.append(AuditLog.action == action)
    total = db.scalar(select(func.count()).select_from(AuditLog).where(*cond)) or 0
    rows = db.scalars(select(AuditLog).where(*cond).order_by(AuditLog.id.desc()).limit(limit).offset(offset)).all()
    actions = list(db.scalars(select(AuditLog.action).distinct().order_by(AuditLog.action)))
    return {
        "total": total, "actions": actions,
        "items": [{"id": r.id, "at": r.at, "actor": r.actor_name, "action": r.action, "detail": r.detail, "ip": r.ip} for r in rows],
    }


class AuditDelete(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=500)  # these entries only
    older_than_days: int | None = Field(default=None, ge=0, le=3650)  # or everything older than this many days
    everything: bool = False  # or the whole log


@router.post("/audit/delete")
def delete_audit(data: AuditDelete, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """
    Deletes audit entries. Exactly one of ids / older_than_days / everything must be given.
    The deletion itself is written to the log afterwards, so it cannot happen unnoticed.
    """
    from datetime import timedelta

    from sqlalchemy import delete

    from app.models import AuditLog

    chosen = [data.ids is not None, data.older_than_days is not None, data.everything]
    if sum(chosen) != 1:
        raise HTTPException(400, "Choose exactly one: some entries, entries older than N days, or everything")
    if data.ids is not None:
        stmt, what = delete(AuditLog).where(AuditLog.id.in_(data.ids)), f"{len(data.ids)} selected"
    elif data.older_than_days is not None:
        stmt, what = delete(AuditLog).where(AuditLog.at < utcnow() - timedelta(days=data.older_than_days)), f"older than {data.older_than_days} days"
    else:
        stmt, what = delete(AuditLog), "everything"
    removed = db.execute(stmt).rowcount or 0
    audit.log(db, admin, "audit_deleted", f"{removed} entries removed ({what})")
    db.commit()
    return {"removed": removed}


@router.get("/service-log")
def service_log_list(
    q: str | None = Query(None, max_length=100),
    source: str | None = Query(None, max_length=40),
    level: str | None = Query(None, pattern="^(info|warn|error)$"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    """What the backend itself did in the background, newest first - see app/services/service_log.py."""
    from app.models import ServiceLog

    cond = []
    if q:
        like = f"%{q}%"
        cond.append(or_(ServiceLog.source.ilike(like), ServiceLog.message.ilike(like), ServiceLog.detail.ilike(like)))
    if source:
        cond.append(ServiceLog.source == source)
    if level:
        cond.append(ServiceLog.level == level)
    total = db.scalar(select(func.count()).select_from(ServiceLog).where(*cond)) or 0
    rows = db.scalars(select(ServiceLog).where(*cond).order_by(ServiceLog.id.desc()).limit(limit).offset(offset)).all()
    sources = list(db.scalars(select(ServiceLog.source).distinct().order_by(ServiceLog.source)))
    return {
        "total": total, "sources": sources,
        "items": [{"id": r.id, "at": r.at, "level": r.level, "source": r.source, "message": r.message, "detail": r.detail} for r in rows],
    }


class ServiceLogDelete(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=500)
    older_than_days: int | None = Field(default=None, ge=0, le=3650)
    everything: bool = False


@router.post("/service-log/delete")
def delete_service_log(data: ServiceLogDelete, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Same rules as /audit/delete: exactly one of ids / older_than_days / everything, and the deletion is itself
    written to the Audit log (it is a person's action, even though what is being deleted is not)."""
    from datetime import timedelta

    from sqlalchemy import delete

    from app.models import ServiceLog

    chosen = [data.ids is not None, data.older_than_days is not None, data.everything]
    if sum(chosen) != 1:
        raise HTTPException(400, "Choose exactly one: some entries, entries older than N days, or everything")
    if data.ids is not None:
        stmt, what = delete(ServiceLog).where(ServiceLog.id.in_(data.ids)), f"{len(data.ids)} selected"
    elif data.older_than_days is not None:
        stmt, what = delete(ServiceLog).where(ServiceLog.at < utcnow() - timedelta(days=data.older_than_days)), f"older than {data.older_than_days} days"
    else:
        stmt, what = delete(ServiceLog), "everything"
    removed = db.execute(stmt).rowcount or 0
    audit.log(db, admin, "service_log_deleted", f"{removed} entries removed ({what})")
    db.commit()
    return {"removed": removed}
