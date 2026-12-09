"""
Web Push delivery.

Unlike the in-app bell, these arrive even when the browser is closed: Chrome keeps a
background process that receives them and hands them to the OS. Requires HTTPS and a
VAPID key pair in .env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY).

Sending is fire-and-forget on a worker thread, so a slow or dead push endpoint never
delays the request that triggered it.
"""
import json
import logging
import threading

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import SessionLocal
from app.models import PushSubscription

log = logging.getLogger("helpdesk.push")

try:
    from pywebpush import WebPushException, webpush
    _AVAILABLE = True
except ImportError:  # library not installed yet
    _AVAILABLE = False
    webpush = None
    WebPushException = Exception


def enabled() -> bool:
    return _AVAILABLE and bool(settings.vapid_private_key and settings.vapid_public_key)


def _send_one(sub_id: int, endpoint: str, p256dh: str, auth: str, payload: str) -> None:
    """Deliver to a single endpoint. Drops the subscription if the browser says it is gone."""
    try:
        webpush(
            subscription_info={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
            data=payload,
            vapid_private_key=settings.vapid_private_key,
            vapid_claims={"sub": settings.vapid_subject},
            timeout=10,
        )
    except WebPushException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (404, 410):
            # Subscription expired or the user cleared site data - remove it.
            with SessionLocal() as db:
                db.execute(delete(PushSubscription).where(PushSubscription.id == sub_id))
                db.commit()
            log.info("Removed stale push subscription %s", sub_id)
        else:
            log.warning("Push failed for subscription %s: %s", sub_id, exc)
    except Exception:  # noqa: BLE001
        log.exception("Push failed for subscription %s", sub_id)


def send_to_users(user_ids, title: str, message: str | None = None, link: str | None = None,
                  tag: str | None = None) -> None:
    """Push to every browser registered by these users. Safe to call when push is off."""
    if not enabled():
        return
    ids = {u for u in user_ids if u}
    if not ids:
        return

    with SessionLocal() as db:
        rows = db.scalars(
            select(PushSubscription).where(PushSubscription.user_id.in_(ids))
        ).all()
        targets = [(r.id, r.endpoint, r.p256dh, r.auth) for r in rows]

    if not targets:
        return

    payload = json.dumps({
        "title": title,
        "body": message or "",
        "link": link or "/",
        "tag": tag or f"hd-{title[:30]}",
    })

    def worker():
        for sub_id, endpoint, p256dh, auth in targets:
            _send_one(sub_id, endpoint, p256dh, auth, payload)

    threading.Thread(target=worker, daemon=True, name="webpush").start()


def send_to_user(user_id: int | None, title: str, message: str | None = None,
                 link: str | None = None, tag: str | None = None) -> None:
    if user_id:
        send_to_users([user_id], title, message, link, tag)


def purge_for_user(db: Session, user_id: int) -> None:
    """Called on logout-everywhere / account disable."""
    db.execute(delete(PushSubscription).where(PushSubscription.user_id == user_id))
