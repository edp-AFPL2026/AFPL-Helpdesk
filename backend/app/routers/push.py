"""Web Push subscription management (browser registers its endpoint here)."""
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.deps import get_current_user
from app.models import PushSubscription, User, utcnow
from app.services import push as push_service

router = APIRouter(prefix="/api/push", tags=["Push"])


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=10, max_length=200)
    auth: str = Field(min_length=5, max_length=100)


class SubscribeIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=500)
    keys: PushKeys


class VapidOut(BaseModel):
    public_key: str
    enabled: bool


@router.get("/vapid-key", response_model=VapidOut)
def vapid_key(user: User = Depends(get_current_user)):
    """The browser needs this public key to create a subscription."""
    return VapidOut(public_key=settings.vapid_public_key, enabled=push_service.enabled())


@router.post("/subscribe", status_code=204)
def subscribe(data: SubscribeIn, request: Request, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    """Register (or re-point) this browser's push endpoint for the signed-in user."""
    existing = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == data.endpoint))
    if existing:
        existing.user_id = user.id
        existing.p256dh = data.keys.p256dh
        existing.auth = data.keys.auth
        existing.last_used_at = utcnow()
    else:
        db.add(PushSubscription(
            user_id=user.id,
            endpoint=data.endpoint,
            p256dh=data.keys.p256dh,
            auth=data.keys.auth,
            user_agent=(request.headers.get("user-agent") or "")[:300] or None,
        ))
    db.commit()


@router.post("/unsubscribe", status_code=204)
def unsubscribe(data: SubscribeIn, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    db.execute(
        delete(PushSubscription).where(
            PushSubscription.endpoint == data.endpoint,
            PushSubscription.user_id == user.id,
        )
    )
    db.commit()


@router.post("/test", status_code=204)
def send_test(user: User = Depends(get_current_user)):
    """Fire a test push to every browser this user has registered."""
    push_service.send_to_user(
        user.id,
        "Test notification",
        "Web Push is working. You will get alerts even with the browser closed.",
        "/",
        tag="hd-test",
    )
