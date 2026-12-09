"""Admin: the mailboxes the portal reads to turn emails into tickets. Passwords are encrypted and never sent back."""
import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.deps import require_admin
from app.models import Mailbox, User
from app.services import audit, inbound, secrets_box
from app.services.categories import check_names

router = APIRouter(prefix="/api/admin/mailboxes", tags=["Mailboxes"], dependencies=[Depends(require_admin)])

_HOST = re.compile(r"^[a-z0-9.-]{3,100}$")


def _clean_pw(v: str | None) -> str | None:
    if v is None:
        return None
    v = re.sub(r"\s+", "", v)  # Google shows app passwords in groups of four with spaces
    if not 8 <= len(v) <= 64 or not v.isprintable():
        raise ValueError("the app password must be 8 to 64 characters")
    return v


class MailboxCreate(BaseModel):
    label: str = Field(min_length=2, max_length=60)
    address: EmailStr
    password: str
    host: str = "imap.gmail.com"
    default_category: str | None = None
    verify_sender: bool = True
    enabled: bool = True

    _pw = field_validator("password")(classmethod(lambda cls, v: _clean_pw(v)))

    @field_validator("host")
    @classmethod
    def _host(cls, v):
        v = v.strip().lower()
        if not _HOST.match(v):
            raise ValueError("not a valid server name")
        return v


class MailboxUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=2, max_length=60)
    password: str | None = None  # only when it is being replaced
    default_category: str | None = None
    verify_sender: bool | None = None
    enabled: bool | None = None
    clear_default_category: bool = False

    _pw = field_validator("password")(classmethod(lambda cls, v: _clean_pw(v)))


def _out(m: Mailbox | None, *, env: bool = False) -> dict:
    if env:
        st = inbound.state.get(inbound.ENV_KEY, {})
        return {"id": None, "source": "env", "label": "Server setting (.env)", "address": settings.inbound_imap_user,
                "host": settings.inbound_imap_host, "default_category": None, "verify_sender": settings.inbound_verify_sender,
                "enabled": True, "has_password": True, "last_error": st.get("last_error"), "last_poll": st.get("last_poll"),
                "last_count": st.get("last_count", 0), "created_by": "", "created_at": None}
    st = inbound.state.get(str(m.id), {})
    return {"id": m.id, "source": "portal", "label": m.label, "address": m.address, "host": m.host,
            "default_category": m.default_category, "verify_sender": m.verify_sender, "enabled": m.enabled,
            "has_password": bool(m.password_enc), "last_error": st.get("last_error") or m.last_error,
            "last_poll": st.get("last_poll"), "last_count": st.get("last_count", 0), "created_by": m.created_by, "created_at": m.created_at}


def explain(reason: str) -> str:
    """Turns the mail server's refusal into plain advice."""
    r = reason.lower()
    if "application-specific password" in r or "app password" in r:
        return "The mail server says an APP PASSWORD is required. The normal account password was used. Create one at myaccount.google.com/apppasswords."
    if "imap" in r and ("disabled" in r or "not enabled" in r or "not allowed" in r):
        return "IMAP is switched off for this account (or blocked by the Google Workspace admin)."
    if "web login required" in r or "unlock" in r or "suspicious" in r:
        return "Google blocked the sign-in as unusual. Open the Gmail account in a browser, approve the security alert, then try again."
    if "authenticationfailed" in r or "invalid credentials" in r or "authentication failed" in r:
        return ("The address and app password do not match. Check the address is the Gmail account the app password was created in, "
                "that the password is the 16 letters Google showed (not the normal password), and that it was not revoked. Making a new app password usually fixes it.")
    return "The mail server refused the sign-in."


def _test(host: str, address: str, password: str) -> None:
    try:
        inbound.check_login(host, address, password)
    except inbound.MailboxAuthError as e:
        raise HTTPException(400, f"{explain(str(e))} (Server said: {str(e)[:120]})")
    except ValueError as e:
        raise HTTPException(400, str(e).capitalize())
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"Could not reach the mail server ({type(e).__name__}). Check the server's internet access.")


class LoginTest(BaseModel):
    address: EmailStr
    password: str
    host: str = "imap.gmail.com"

    _pw = field_validator("password")(classmethod(lambda cls, v: _clean_pw(v)))


@router.post("/test-login")
def test_login(data: LoginTest, admin: User = Depends(require_admin)):
    """Checks an address + app password WITHOUT saving anything, so a wrong password can be fixed before adding."""
    host = data.host.strip().lower()
    if host not in inbound.allowed_hosts():
        raise HTTPException(400, "This mail server is not on the allowed list.")
    _test(host, data.address.lower(), data.password)
    return {"ok": True}


@router.get("")
def list_mailboxes(db: Session = Depends(get_db)):
    items = [_out(m) for m in db.scalars(select(Mailbox).order_by(Mailbox.id))]
    if inbound.configured() and not any(i["address"].lower() == settings.inbound_imap_user.lower() for i in items):
        items.append(_out(None, env=True))
    return {"items": items, "hosts": sorted(inbound.allowed_hosts()), "limit": settings.inbound_max_mailboxes}


@router.post("", status_code=201)
def add_mailbox(data: MailboxCreate, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    if data.host not in inbound.allowed_hosts():
        raise HTTPException(400, "This mail server is not on the allowed list. The server owner can add it in INBOUND_ALLOWED_HOSTS.")
    addr = data.address.lower()
    if db.scalar(select(Mailbox.id).where(func.lower(Mailbox.address) == addr)):
        raise HTTPException(409, "This mailbox is already added")
    if (db.scalar(select(func.count()).select_from(Mailbox)) or 0) >= settings.inbound_max_mailboxes:
        raise HTTPException(400, f"At most {settings.inbound_max_mailboxes} mailboxes can be added")
    cat = check_names(db, [data.default_category])[0] if data.default_category else None
    _test(data.host, addr, data.password)  # nothing is saved unless the sign-in works
    m = Mailbox(label=data.label.strip(), address=addr, host=data.host, password_enc=secrets_box.encrypt(data.password, "mailbox-password"),
                default_category=cat, verify_sender=data.verify_sender, enabled=data.enabled, created_by=admin.name)
    db.add(m)
    audit.log(db, admin, "mailbox_added", f"{addr} ({m.label})")
    db.commit()
    return _out(m)


def _get(db: Session, mid: int) -> Mailbox:
    m = db.get(Mailbox, mid)
    if not m:
        raise HTTPException(404, "Mailbox not found")
    return m


@router.patch("/{mid}")
def update_mailbox(mid: int, data: MailboxUpdate, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    m = _get(db, mid)
    changed = []
    if data.label is not None:
        m.label = data.label.strip(); changed.append("label")
    if data.verify_sender is not None and data.verify_sender != m.verify_sender:
        m.verify_sender = data.verify_sender; changed.append(f"verify_sender={data.verify_sender}")
    if data.clear_default_category:
        m.default_category = None; changed.append("default category cleared")
    elif data.default_category is not None:
        m.default_category = check_names(db, [data.default_category])[0]; changed.append("default category")
    if data.password:
        _test(m.host, m.address, data.password)
        m.password_enc = secrets_box.encrypt(data.password, "mailbox-password"); changed.append("password replaced")
        inbound.state.pop(str(m.id), None)
        m.last_error = None
    if data.enabled is not None and data.enabled != m.enabled:
        if data.enabled:  # resuming: prove it works first
            pw = secrets_box.decrypt(m.password_enc, "mailbox-password")
            if not pw:
                raise HTTPException(400, "Enter the app password again (the saved one cannot be read)")
            _test(m.host, m.address, pw)
            m.last_error = None
            inbound.state.pop(str(m.id), None)
        m.enabled = data.enabled; changed.append("resumed" if data.enabled else "paused")
    if changed:
        audit.log(db, admin, "mailbox_changed", f"{m.address}: {', '.join(changed)}")
    db.commit()
    return _out(m)


@router.post("/{mid}/test")
def test_mailbox(mid: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    m = _get(db, mid)
    pw = secrets_box.decrypt(m.password_enc, "mailbox-password")
    if not pw:
        raise HTTPException(400, "The saved password cannot be read. Enter the app password again.")
    _test(m.host, m.address, pw)
    return {"ok": True}


@router.delete("/{mid}")
def delete_mailbox(mid: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    m = _get(db, mid)
    audit.log(db, admin, "mailbox_removed", f"{m.address} ({m.label})")
    inbound.state.pop(str(m.id), None)
    db.delete(m)
    db.commit()
    return {"ok": True}
