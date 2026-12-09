"""
In-app notifications (the bell in the app).

- notify(...) adds a row; the caller commits it together with its own change.
- Once a person has opened the bell, those notifications are marked read. They are deleted
  settings.notification_keep_hours (24 = the next day) after that. Never-opened ones go after
  settings.notification_max_days. Cleanup runs when someone loads their list and once an hour.
"""
import asyncio
import logging
from datetime import timedelta

from sqlalchemy import delete, or_
from sqlalchemy.orm import Session

from app.config import settings
from app.database import SessionLocal
from app.models import Notification, User, utcnow
from app.services import push

log = logging.getLogger("helpdesk.notifications")


def notify(db: Session, user_id: int | None, title: str, message: str | None = None, link: str | None = None,
           actor_id: int | None = None) -> None:
    """Queue a notification. Nothing is sent to the person who caused it (actor_id)."""
    if not user_id or user_id == actor_id:
        return
    db.add(Notification(user_id=user_id, title=title[:160], message=(message or "")[:400] or None, link=link))
    push.send_to_user(user_id, title, message, link)


def notify_many(db: Session, users, title: str, message: str | None = None, link: str | None = None,
                actor_id: int | None = None) -> None:
    targets = []
    for uid in {u.id if isinstance(u, User) else u for u in users}:
        if not uid or uid == actor_id:
            continue
        db.add(Notification(user_id=uid, title=title[:160], message=(message or "")[:400] or None, link=link))
        targets.append(uid)
    # One push batch for the whole group rather than one thread per person.
    push.send_to_users(targets, title, message, link)


def purge_expired(db: Session, user_id: int | None = None) -> int:
    now = utcnow()
    cond = or_(
        Notification.read_at < now - timedelta(hours=settings.notification_keep_hours),
        Notification.created_at < now - timedelta(days=settings.notification_max_days),
    )
    stmt = delete(Notification).where(cond)
    if user_id:
        stmt = stmt.where(Notification.user_id == user_id)
    n = db.execute(stmt).rowcount
    db.commit()
    return n


async def notification_cleanup_loop() -> None:
    while True:
        try:
            def sweep():
                from app.services import service_log
                with SessionLocal() as db:
                    n = purge_expired(db)
                    if n:
                        service_log.add(db, "Notifications", f"Cleaned up {n} old notification(s)")
                        db.commit()
                    return n
            removed = await asyncio.to_thread(sweep)
            if removed:
                log.info("Removed %s old notifications", removed)
        except Exception:  # noqa: BLE001
            log.exception("Notification cleanup failed")
        await asyncio.sleep(3600)
