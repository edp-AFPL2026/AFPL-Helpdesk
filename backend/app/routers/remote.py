"""
Remote assistance.

We do NOT build remote desktop. An existing tool (RustDesk / AnyDesk / Quick Assist) does the
actual connection. This module only controls the process around it:

1. Support starts a session from the ticket page        -> status 'requested'
2. The ticket owner must consent EVERY time              -> status 'consented'
   (and gives the tool ID + optional one-time password)
3. Only after consent does the API reveal the connection details to support
4. Support or user ends the session                      -> status 'ended' (password wiped)

Every session records who, when and which ticket.
"""
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.deps import get_current_user, require_support_or_admin
from app.models import RemoteSession, Ticket, User, utcnow
from app.schemas import ConsentIn, RemoteConnectionOut, RemoteSessionOut
from app.services import email as mail

router = APIRouter(prefix="/api", tags=["Remote Access"])

ACTIVE = ("requested", "consented")


def _session(db: Session, session_id: int) -> RemoteSession:
    s = db.get(RemoteSession, session_id)
    if not s:
        raise HTTPException(404, "Remote session not found")
    return s


def _view(s: RemoteSession, viewer: User) -> RemoteConnectionOut:
    """Connection details are only shown to support/admin, and only after consent."""
    out = RemoteConnectionOut.model_validate(s)
    if not (viewer.role in ("support", "admin") and s.status == "consented"):
        out.remote_id = None
        out.one_time_password = None
    return out


@router.post("/tickets/{ticket_id}/remote", response_model=RemoteSessionOut, status_code=201)
def start_session(
    ticket_id: int,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(require_support_or_admin),
):
    t = db.get(Ticket, ticket_id)
    if not t or t.is_archived:
        raise HTTPException(404, "Ticket not found")
    if user.role == "support" and t.assigned_to_id != user.id:
        raise HTTPException(403, "Only the assigned support member can start a remote session")
    if t.status == "Closed":
        raise HTTPException(400, "Cannot start a remote session on a closed ticket")
    if t.raised_by_id == user.id:
        raise HTTPException(400, "You cannot start a remote session on your own computer")

    existing = db.scalar(select(RemoteSession).where(RemoteSession.ticket_id == t.id, RemoteSession.status.in_(ACTIVE)))
    if existing:
        raise HTTPException(409, "There is already an active remote session for this ticket")

    s = RemoteSession(
        ticket_id=t.id, support_id=user.id, support_name=user.name,
        end_user_id=t.raised_by_id, end_user_name=t.raised_by_name,
        tool=settings.remote_tool, status="requested",
    )
    db.add(s)
    db.commit()
    db.refresh(s)
    bg.add_task(mail.notify_remote_request, t.raised_by.email, t.raised_by.name, t.code, user.name)
    return RemoteSessionOut.model_validate(s)


@router.get("/tickets/{ticket_id}/remote", response_model=list[RemoteConnectionOut])
def list_sessions(ticket_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Session log for a ticket (who, when, which ticket)."""
    t = db.get(Ticket, ticket_id)
    allowed = t and (
        user.role == "admin" or t.raised_by_id == user.id or (user.role == "support" and t.assigned_to_id == user.id)
    )
    if not allowed:
        raise HTTPException(404, "Ticket not found")
    rows = db.scalars(select(RemoteSession).where(RemoteSession.ticket_id == t.id).order_by(RemoteSession.requested_at)).all()
    return [_view(s, user) for s in rows]


@router.patch("/remote/{session_id}/consent", response_model=RemoteSessionOut)
def consent(session_id: int, data: ConsentIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Only the person who raised the ticket can give consent, and it is needed for every session."""
    s = _session(db, session_id)
    if s.end_user_id != user.id:
        raise HTTPException(403, "Only the ticket owner can give consent")
    if s.status != "requested":
        raise HTTPException(400, f"Session is {s.status}; consent is only possible for a pending request")
    s.status = "consented"
    s.consent_at = utcnow()
    s.remote_id = data.remote_id.strip()
    s.one_time_password = data.one_time_password
    db.commit()
    return RemoteSessionOut.model_validate(s)


@router.patch("/remote/{session_id}/decline", response_model=RemoteSessionOut)
def decline(session_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = _session(db, session_id)
    if s.end_user_id != user.id:
        raise HTTPException(403, "Only the ticket owner can decline")
    if s.status != "requested":
        raise HTTPException(400, f"Session is {s.status}")
    s.status = "declined"
    s.ended_at = utcnow()
    db.commit()
    return RemoteSessionOut.model_validate(s)


@router.get("/remote/{session_id}/connection", response_model=RemoteConnectionOut)
def connection_details(session_id: int, db: Session = Depends(get_db), user: User = Depends(require_support_or_admin)):
    """Support fetches the tool ID/password. Refused unless the user has consented to this session."""
    s = _session(db, session_id)
    if user.role == "support" and s.support_id != user.id:
        raise HTTPException(403, "This session belongs to another support member")
    if s.status != "consented":
        raise HTTPException(403, "The user has not given consent for this session")
    return RemoteConnectionOut.model_validate(s)


@router.patch("/remote/{session_id}/end", response_model=RemoteSessionOut)
def end_session(session_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Support, the ticket owner or an admin can end the session. The one-time password is wiped."""
    s = _session(db, session_id)
    if user.role != "admin" and user.id not in (s.support_id, s.end_user_id):
        raise HTTPException(403, "Not allowed")
    if s.status not in ACTIVE:
        raise HTTPException(400, f"Session is already {s.status}")
    s.status = "ended"
    s.ended_at = utcnow()
    s.one_time_password = None
    db.commit()
    return RemoteSessionOut.model_validate(s)
