"""
Login names. Several people can share one email address, so the email is only contact information and
each person signs in with their own unique username (letters, numbers, dot, underscore, hyphen).
Usernames are stored in lower case, so "Digambar" and "digambar" are the same name.
"""
import re

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{2,39}$")
RULES = "A username has 3 to 40 characters: letters, numbers, dot, underscore or hyphen (no spaces)."


def clean_username(text: str | None) -> str:
    """Turn a name or email start into a valid username ("Digambar Patil" -> "digambar.patil")."""
    t = re.sub(r"[^a-z0-9._-]+", ".", (text or "").strip().lower())
    t = re.sub(r"[._-]{2,}", ".", t).strip("._-")[:40].strip("._-")
    while len(t) < 3:
        t = (t + "user")[:6] if t else "user"
    return t


def is_valid_username(u: str) -> bool:
    return bool(USERNAME_RE.match(u))


def username_taken(db: Session, username: str, exclude_id: int | None = None) -> bool:
    from app.models import User

    stmt = select(User.id).where(User.username == username)
    if exclude_id:
        stmt = stmt.where(User.id != exclude_id)
    return db.scalar(stmt) is not None


def suggest_username(db: Session, base: str | None) -> str:
    """A free username starting from `base` ("ravi.patil", "ravi.patil2", ...)."""
    root = clean_username(base)
    candidate, n = root, 1
    while username_taken(db, candidate):
        n += 1
        candidate = f"{root[: 40 - len(str(n))]}{n}"
    return candidate


def check_new_username(db: Session, wanted: str, exclude_id: int | None = None) -> str:
    """Validate a username someone typed; raises a clear error if it is badly formed or already used."""
    u = (wanted or "").strip().lower()
    if not is_valid_username(u):
        raise HTTPException(422, RULES)
    if username_taken(db, u, exclude_id):
        raise HTTPException(409, f"The username '{u}' is already taken. Try '{suggest_username(db, u)}'.")
    return u
