from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user
from app.models import Notification, User, utcnow
from app.services.notifications import purge_expired

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


class NotificationOut(BaseModel):
    model_config = {"from_attributes": True}
    id: int
    title: str
    message: str | None = None
    link: str | None = None
    created_at: datetime
    read: bool = False


class NotificationList(BaseModel):
    unread: int
    items: list[NotificationOut]


def _out(n: Notification) -> NotificationOut:
    return NotificationOut(id=n.id, title=n.title, message=n.message, link=n.link, created_at=n.created_at, read=n.read_at is not None)


@router.get("", response_model=NotificationList)
def my_notifications(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Newest first. Anything already seen more than a day ago is removed first."""
    purge_expired(db, user.id)
    rows = db.scalars(
        select(Notification).where(Notification.user_id == user.id).order_by(Notification.created_at.desc()).limit(50)
    ).all()
    unread = db.scalar(select(func.count()).select_from(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None)))
    return NotificationList(unread=unread or 0, items=[_out(n) for n in rows])


@router.post("/seen", response_model=NotificationList)
def mark_seen(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The person has opened the bell: everything unread counts as seen now (and is removed the next day)."""
    db.execute(update(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None)).values(read_at=utcnow()))
    db.commit()
    return my_notifications(db, user)


@router.delete("/{notification_id}", status_code=204)
def dismiss(notification_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    n = db.get(Notification, notification_id)
    if not n or n.user_id != user.id:
        raise HTTPException(404, "Notification not found")
    db.delete(n)
    db.commit()
