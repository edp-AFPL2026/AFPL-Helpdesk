from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AppSetting

# key -> default. Booleans are stored as "on" / "off", numbers as text.
DEFAULTS: dict[str, bool | int | str] = {
    # OFF: a hall booking is confirmed straight away. ON: it waits for a hall manager / admin to approve it.
    "hall_management": False,
    # How far ahead a hall can be booked (days).
    "hall_max_days_ahead": 365,
    # OFF: the portal sends no emails (in-app notifications still work).
    "email_notifications": True,
    # OFF: support members cannot start remote-assistance sessions.
    "remote_assist": True,
    # ON: a new ticket goes to the least busy support member of its category. OFF: it stays unassigned for the admin.
    "auto_assign": True,
    # ON: the portal reads the helpdesk mailbox and turns emails from staff into tickets (needs INBOUND_IMAP_* in .env).
    "email_to_ticket": False,
    # Which tool support uses for remote help (REMOTE_TOOL in .env is the starting value).
    "remote_tool": "rustdesk",
    # 0 = requester can reopen only on the same calendar day it was closed. N = that plus N more days.
    "reopen_window_days": 0,
}
REMOTE_TOOLS = ("rustdesk", "quickassist")  # UltraViewer and AnyDesk were removed
HALL_MANAGEMENT = "hall_management"
RANGES = {"hall_max_days_ahead": (1, 730), "reopen_window_days": (0, 365)}


def get_value(db: Session, key: str):
    default = DEFAULTS[key]
    if key == "remote_tool":
        from app.config import settings

        default = settings.remote_tool if settings.remote_tool in REMOTE_TOOLS else default
    row = db.scalar(select(AppSetting).where(AppSetting.key == key))
    if row is None:
        return default
    if key == "remote_tool" and row.value not in REMOTE_TOOLS:
        return default  # a tool that was removed (UltraViewer / AnyDesk) falls back to RustDesk
    if isinstance(default, str):
        return row.value or default
    if isinstance(default, bool):
        return row.value == "on"
    try:
        return int(row.value)
    except ValueError:
        return default


def set_value(db: Session, key: str, value) -> None:
    kind = DEFAULTS[key]
    text = str(value) if isinstance(kind, str) else ("on" if value else "off") if isinstance(kind, bool) else str(int(value))
    row = db.scalar(select(AppSetting).where(AppSetting.key == key))
    if row is None:
        db.add(AppSetting(key=key, value=text))
    else:
        row.value = text


def all_values(db: Session) -> dict:
    return {k: get_value(db, k) for k in DEFAULTS}


# kept for the older callers
def get_flag(db: Session, key: str, default: bool = False) -> bool:
    return bool(get_value(db, key))


def set_flag(db: Session, key: str, on: bool) -> None:
    set_value(db, key, on)


def hall_management_on(db: Session) -> bool:
    return get_value(db, HALL_MANAGEMENT)
