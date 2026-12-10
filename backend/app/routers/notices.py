"""
Global notices — support/admin can broadcast system-wide alerts (e.g. SAP down) to all users.
"""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.deps import get_current_user
from app.models import GlobalNotice, User, utcnow
from app.schemas import GlobalNoticeCreate, GlobalNoticeOut, MessageOut
from app.services import push

router = APIRouter(prefix="/api/notices", tags=["Notices"])

SEVERITY_ICON = {"critical": "🚨", "warning": "⚠️", "info": "ℹ️", "success": "✅"}


def _within_window(n: GlobalNotice, now: datetime) -> bool:
    """Whether the notice is live right now. Scheduled ones must not broadcast early."""
    def aware(dt):  # MySQL can hand back naive datetimes even for timezone=True columns
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    if n.start_date and aware(n.start_date) > now:
        return False
    if n.end_date and aware(n.end_date) < now:
        return False
    return True


def _require_support_or_admin(user: User = Depends(get_current_user)) -> User:
    """Admin always. A support member or Department-Support-HOD only if the admin has separately granted
    them the "System Notices" permission (see /admin/support and /admin/users/{id}/hod-support) - unlike
    their other support capabilities, this one is opt-in per person, not automatic for the role."""
    is_support_capable = user.role == "support" or (user.role == "hod" and bool(user.is_support))
    if user.role != "admin" and not (is_support_capable and user.can_post_notices):
        raise HTTPException(403, "You do not have permission to manage system notices")
    return user


def _load(db: Session):
    return db.scalars(
        select(GlobalNotice)
        .options(selectinload(GlobalNotice.created_by), selectinload(GlobalNotice.resolved_by))
        .order_by(GlobalNotice.created_at.desc())
    ).all()


@router.get("/active", response_model=list[GlobalNoticeOut])
def get_active(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Return notices that are active and within their date window."""
    now = utcnow()
    rows = db.scalars(
        select(GlobalNotice)
        .options(selectinload(GlobalNotice.created_by))
        .where(GlobalNotice.is_active == True)
        .where(or_(GlobalNotice.start_date == None, GlobalNotice.start_date <= now))
        .where(or_(GlobalNotice.end_date == None, GlobalNotice.end_date >= now))
        .order_by(GlobalNotice.created_at.desc())
    ).all()
    return [GlobalNoticeOut.from_model(n) for n in rows]


@router.get("", response_model=list[GlobalNoticeOut])
def list_notices(db: Session = Depends(get_db), _: User = Depends(_require_support_or_admin)):
    """List all notices (active + resolved) — for the management page."""
    return [GlobalNoticeOut.from_model(n) for n in _load(db)]


@router.post("", response_model=GlobalNoticeOut)
def create_notice(
    data: GlobalNoticeCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(_require_support_or_admin),
):
    n = GlobalNotice(
        title=data.title.strip(),
        message=data.message.strip(),
        eta=data.eta.strip() if data.eta else None,
        severity=data.severity,
        start_date=data.start_date,
        end_date=data.end_date,
        created_by_id=actor.id,
    )
    db.add(n)
    db.commit()
    db.refresh(n)
    db.refresh(n, attribute_names=["created_by", "resolved_by"])

    # Broadcast to everyone's desktop. Notices are shown from /notices/active rather
    # than the bell, so no Notification rows are created - that would double them up.
    if _within_window(n, utcnow()):
        recipients = db.scalars(
            select(User.id).where(User.account_status == "approved", User.id != actor.id)
        ).all()
        body = f"{n.message}\n\nEstimated: {n.eta}" if n.eta else n.message
        push.send_to_users(
            recipients,
            f"{SEVERITY_ICON.get(n.severity, '⚠️')} {n.title}",
            body,
            "/",
            tag=f"notice-{n.id}",
        )

    return GlobalNoticeOut.from_model(n)


@router.patch("/{notice_id}/resolve", response_model=GlobalNoticeOut)
def resolve_notice(
    notice_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(_require_support_or_admin),
):
    n = db.get(GlobalNotice, notice_id)
    if not n:
        raise HTTPException(404, "Notice not found")
    n.is_active = False
    n.resolved_at = utcnow()
    n.resolved_by_id = actor.id
    db.commit()
    db.refresh(n)
    db.refresh(n, attribute_names=["created_by", "resolved_by"])
    return GlobalNoticeOut.from_model(n)


@router.delete("/{notice_id}", response_model=MessageOut)
def delete_notice(
    notice_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(_require_support_or_admin),
):
    n = db.get(GlobalNotice, notice_id)
    if not n:
        raise HTTPException(404, "Notice not found")
    db.delete(n)
    db.commit()
    return {"message": "Notice deleted."}
