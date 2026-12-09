"""Admin view of the emails the portal read from the helpdesk mailbox."""
import json

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin
from app.brand import ticket_code
from app.models import InboundEmail, Mailbox, User
from app.services import audit, inbound, mail_classifier
from app.services.categories import check_names

router = APIRouter(prefix="/api/admin/inbox", tags=["Email inbox"], dependencies=[Depends(require_admin)])


class CreateIn(BaseModel):
    user_id: int | None = None  # who the ticket is for (needed when the sender has no account)
    category: str | None = None


def _row(r: InboundEmail) -> dict:
    return {
        "id": r.id, "sender": r.sender, "sender_name": r.sender_name, "subject": r.subject, "body": (r.body or "")[:6000],
        "ticket_code": ticket_code(r.ticket_id) if r.ticket_id else None,
        "judge": r.judge,
        "status": r.status, "reason": r.reason, "score": r.score, "suggested_category": r.suggested_category,
        "matched_user_id": r.matched_user_id, "mailbox": r.mailbox, "ticket_id": r.ticket_id, "received_at": r.received_at,
        "files": [f.get("filename") for f in json.loads(r.files_json or "[]")],  # pictures kept with a mail waiting for review
    }


@router.get("/status")
def status(db: Session = Depends(get_db)):
    sts = list(inbound.state.values())
    polls = [s["last_poll"] for s in sts if s.get("last_poll")]
    errs = [s["last_error"] for s in sts if s.get("last_error")]
    return {
        "mailboxes": db.scalar(select(func.count()).select_from(Mailbox)) or 0, "configured": inbound.configured(),
        "engine": mail_classifier.engine_name(), "rules": inbound.RULES_VERSION, "last_poll": max(polls) if polls else None,
        "last_error": errs[0] if errs else None, "last_count": sum(s.get("last_count", 0) for s in sts),
    }


@router.get("")
def list_inbox(status: str = Query("review", pattern="^(review|ticket|comment|all)$"),
               limit: int = Query(10, ge=1, le=100), offset: int = Query(0, ge=0),
               q: str | None = Query(None, max_length=100), db: Session = Depends(get_db)):
    """One page of mails (newest first)."""
    if status in ("review", "all"):
        inbound.recheck_review(db)  # outside mail kept by an older version and not an IT problem disappears at once
    where = [] if status == "all" else [InboundEmail.status == status]
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        where.append(or_(func.lower(InboundEmail.subject).like(like), func.lower(InboundEmail.sender).like(like),
                         func.lower(InboundEmail.sender_name).like(like)))
    total = db.scalar(select(func.count()).select_from(InboundEmail).where(*where)) or 0
    rows = db.scalars(select(InboundEmail).where(*where).order_by(InboundEmail.id.desc()).offset(offset).limit(limit))
    counts = dict(db.execute(select(InboundEmail.status, func.count()).group_by(InboundEmail.status)).all())
    return {"items": [_row(r) for r in rows], "counts": counts, "total": total}


class DeleteIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=100)


@router.post("/delete")
def delete_mails(data: DeleteIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Removes mails from the inbox for good. Tickets made from them stay; pictures of a mail still waiting for review are
    deleted with it (a made ticket keeps its own copies)."""
    n = 0
    for rec in db.scalars(select(InboundEmail).where(InboundEmail.id.in_(data.ids))):
        if rec.status == "review":
            inbound.discard_files(rec)
        db.delete(rec)
        n += 1
    if n:
        audit.log(db, admin, "email_deleted", f"{n} mail(s) removed from the email inbox")
    db.commit()
    return {"deleted": n}


@router.post("/{item_id}/ticket")
def make_ticket(item_id: int, data: CreateIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    rec = db.get(InboundEmail, item_id)
    if not rec:
        raise HTTPException(404, "Not found")
    if rec.status in ("ticket", "comment"):
        raise HTTPException(400, "A ticket was already made from this email")
    uid = data.user_id or rec.matched_user_id
    requester = db.get(User, uid) if uid else None
    if not requester or requester.account_status != "approved":
        raise HTTPException(400, "Choose who this ticket is for")
    category = check_names(db, [data.category or rec.suggested_category or ""])[0]
    t = inbound.create_ticket_from_email(db, rec, requester, category, by=admin)
    rec.reason = f"made into a ticket by {admin.name}"
    db.commit()
    inbound._send_after_commit(db, t, requester)
    return {"ticket_id": t.id, "code": t.code}


@router.post("/{item_id}/ignore")
def ignore(item_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    rec = db.get(InboundEmail, item_id)
    if not rec:
        raise HTTPException(404, "Not found")
    if rec.status in ("ticket", "comment"):
        raise HTTPException(400, "A ticket was already made from this email")
    audit.log(db, admin, "email_ignored", f"{rec.sender}: {rec.subject}"[:300])
    inbound.discard_files(rec)  # its pictures too
    db.delete(rec)  # nothing is kept for ignored mail
    db.commit()
    return {"ok": True}
