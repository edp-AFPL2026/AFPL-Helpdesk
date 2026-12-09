"""
Remote assistance.

We do NOT build remote desktop. An existing tool (RustDesk or Microsoft Quick Assist) does the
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
from app.deps import get_current_user, is_support_staff, require_support_or_admin
from app.models import RemoteSession, Ticket, User, utcnow
from app.schemas import ConsentIn, RemoteConnectionOut, RemoteSessionAdminOut, RemoteSessionOut, RemoteStartIn, ShareCodeIn
from app.services import audit, email as mail, secrets_box
from app.services.app_settings import get_value
from app.services.notifications import notify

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
    out.one_time_password = secrets_box.decrypt(s.one_time_password_enc)
    out.has_share_code = bool(s.share_code)
    if not (viewer.role in ("support", "admin") and s.status == "consented"):
        out.remote_id = None
        out.one_time_password = None
    # Quick Assist works the other way round: support makes a code, the user enters it. The code only joins support's own
    # Quick Assist session and the user still has to allow screen sharing inside Quick Assist, so the user may hold it while
    # deciding: clicking Allow then copies it and opens Quick Assist in one go.
    out.share_code = s.share_code if s.status in ACTIVE else None
    return out


@router.post("/tickets/{ticket_id}/remote", response_model=RemoteSessionOut, status_code=201)
def start_session(
    ticket_id: int,
    bg: BackgroundTasks,
    data: RemoteStartIn | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_support_or_admin),
):
    from app.services.app_settings import get_value

    tool = get_value(db, "remote_tool")  # the admin decides the one tool everybody uses
    if data and data.tool and data.tool != tool:
        raise HTTPException(400, f"The admin has set {'Quick Assist' if tool == 'quickassist' else 'RustDesk'} as the remote tool")

    if not get_value(db, "remote_assist"):
        raise HTTPException(403, "Remote assistance is turned off by the admin")
    t = db.get(Ticket, ticket_id)
    if not t or t.is_archived:
        raise HTTPException(404, "Ticket not found")
    if is_support_staff(user) and t.assigned_to_id != user.id:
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
        tool=tool, status="requested",
    )
    db.add(s)
    audit.log(db, user, "remote_requested", f"ticket {t.code}, user {t.raised_by_name}")
    # Quick Assist: the user is asked only once support has the code, so one click on Allow copies it and opens Quick Assist
    if tool != "quickassist":
        notify(db, t.raised_by_id, f"{user.name} wants to help remotely ({t.code})", "Open the ticket to allow or decline.", f"/tickets/{t.id}", actor_id=user.id)
    db.commit()
    db.refresh(s)
    if tool != "quickassist":
        bg.add_task(mail.notify_remote_request, t.raised_by.email, t.raised_by.name, t.code, user.name)
    return RemoteSessionOut.model_validate(s)


@router.get("/tickets/{ticket_id}/remote", response_model=list[RemoteConnectionOut])
def list_sessions(ticket_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Session log for a ticket (who, when, which ticket)."""
    t = db.get(Ticket, ticket_id)
    allowed = t and (
        user.role == "admin" or t.raised_by_id == user.id or (is_support_staff(user) and t.assigned_to_id == user.id)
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
    if s.tool == "quickassist" and not s.share_code:
        raise HTTPException(400, f"{s.support_name} has not sent the Quick Assist code yet. Please wait a moment.")
    if s.tool == "quickassist":  # nothing to give: the user types support's code into Quick Assist and allows it there
        audit.log(db, user, "remote_consent", f"ticket #{s.ticket_id}: allowed {s.support_name} (Quick Assist)")
        db.commit()
        return RemoteSessionOut.model_validate(s)
    pwd = data.one_time_password
    if not data.remote_id:
        raise HTTPException(400, "Please enter your remote tool ID")
    s.remote_id = data.remote_id.strip()
    if not pwd and data.use_saved_password:
        pwd = secrets_box.decrypt(user.remote_password_enc)
        if pwd is None:
            raise HTTPException(400, "No saved password found in your profile. Type it here or save it in your profile first.")
    s.one_time_password = None
    s.one_time_password_enc = secrets_box.encrypt(pwd) if pwd else None  # never stored in plain text
    if data.save_to_profile:  # keep them for next time, so the person never types them again
        user.remote_id = s.remote_id
        if pwd:
            user.remote_password_enc = secrets_box.encrypt(pwd)
    audit.log(db, user, "remote_consent", f"ticket #{s.ticket_id}: allowed {s.support_name}")
    db.commit()
    if data.save_to_profile:
        import logging
        logging.getLogger("helpdesk").info("Consent form: ID %s and password %s kept in profile of %s", "saved", "saved" if pwd else "NOT given", user.username)
        from app.services import remote_store
        try:
            remote_store.save(user)
        except remote_store.NotStored:
            pass  # consent itself is done; the error is in the log and the person can save it in Profile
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
    if is_support_staff(user) and s.support_id != user.id:
        raise HTTPException(403, "This session belongs to another support member")
    if s.status != "consented":
        raise HTTPException(403, "The user has not given consent for this session")
    audit.log(db, user, "remote_details_viewed", f"ticket #{s.ticket_id}, user {s.end_user_name}")
    db.commit()
    return _view(s, user)


@router.patch("/remote/{session_id}/end", response_model=RemoteSessionOut)
def end_session(session_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Support, the ticket owner or an admin can end the session. The one-time password is wiped."""
    s = _session(db, session_id)
    if user.role != "admin" and user.id not in (s.support_id, s.end_user_id):
        raise HTTPException(403, "Not allowed")
    if s.status not in ACTIVE:
        return RemoteSessionOut.model_validate(s)  # the other side already ended it: nothing left to do, not an error
    s.status = "ended"
    s.ended_at = utcnow()
    s.ended_by_name = user.name
    s.share_code = None
    other = s.support_id if user.id == s.end_user_id else s.end_user_id
    if other != user.id:  # tell the other side at once (bell + their open page)
        notify(db, other, f"{user.name} ended the remote session", "Disconnect now if the remote tool is still connected.",
               f"/tickets/{s.ticket_id}", actor_id=user.id)
    s.one_time_password = None
    s.one_time_password_enc = None
    audit.log(db, user, "remote_ended", f"ticket #{s.ticket_id}")
    db.commit()
    return RemoteSessionOut.model_validate(s)


@router.patch("/remote/{session_id}/code", response_model=RemoteSessionOut)
def set_share_code(session_id: int, data: ShareCodeIn, bg: BackgroundTasks, db: Session = Depends(get_db),
                   user: User = Depends(require_support_or_admin)):
    """Quick Assist: support types the security code Quick Assist gave them; the user sees it once they allow."""
    s = _session(db, session_id)
    if is_support_staff(user) and s.support_id != user.id:
        raise HTTPException(403, "This session belongs to another support member")
    if s.tool != "quickassist":
        raise HTTPException(400, "Only Quick Assist sessions use a security code")
    if s.status not in ACTIVE:
        raise HTTPException(400, f"Session is {s.status}")
    first = not s.share_code
    s.share_code = data.code
    audit.log(db, user, "remote_code_set", f"ticket #{s.ticket_id}")
    t = db.get(Ticket, s.ticket_id)
    if first and s.status == "requested":  # now the user is asked (bell, pop-up, email)
        notify(db, s.end_user_id, f"{user.name} wants to help remotely ({t.code})", "Open the ticket and click Allow: Quick Assist opens with the code ready.",
               f"/tickets/{t.id}", actor_id=user.id)
    db.commit()
    if first and s.status == "requested":
        bg.add_task(mail.notify_remote_request, t.raised_by.email, t.raised_by.name, t.code, user.name)
    return RemoteSessionOut.model_validate(s).model_copy(update={"has_share_code": True})


@router.get("/remote/active", response_model=list[RemoteSessionAdminOut])
def active_sessions(db: Session = Depends(get_db), user: User = Depends(require_support_or_admin)):
    """Every remote session nobody has ended yet (status 'requested' or 'consented'), so a session a
    support member started and forgot to close can be found and closed without opening every ticket one
    by one. An admin sees every open session; a support member sees only the ones they themselves
    started - the same scoping /end already enforces."""
    stmt = select(RemoteSession).where(RemoteSession.status.in_(ACTIVE)).order_by(RemoteSession.requested_at.desc())
    if user.role != "admin":
        stmt = stmt.where(RemoteSession.support_id == user.id)
    rows = db.scalars(stmt).all()
    out = []
    for s in rows:
        t = db.get(Ticket, s.ticket_id)
        out.append(RemoteSessionAdminOut(
            **RemoteSessionOut.model_validate(s).model_dump(),
            ticket_code=t.code if t else "", ticket_title=t.title if t else "(ticket not found)",
        ))
    return out


@router.get("/remote/pending")
def my_pending_requests(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Requests waiting for THIS person's answer, so every page can show a pop-up."""
    rows = db.scalars(select(RemoteSession).where(RemoteSession.end_user_id == user.id, RemoteSession.status == "requested")
                      .order_by(RemoteSession.requested_at.desc()).limit(5)).all()
    rows = [s for s in rows if s.tool != "quickassist" or s.share_code]  # Quick Assist: only once the code is ready
    out = []
    for s in rows:
        t = db.get(Ticket, s.ticket_id)
        out.append({"id": s.id, "ticket_id": s.ticket_id, "ticket_code": t.code if t else "", "ticket_title": t.title if t else "",
                    "support_name": s.support_name, "tool": s.tool, "requested_at": s.requested_at})
    return out
