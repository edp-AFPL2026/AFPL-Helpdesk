"""
Ticket categories. A category is also the support "sub-type": a Network ticket goes to a support member
whose sub-types include Network. The admin manages the list (see routers/categories.py).
"""
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Category, Ticket, UserSubType

DEFAULTS = ["Software", "Network", "Hardware", "Access", "Travel Booking"]


def seed_categories(db: Session) -> None:
    """First start: add the defaults. Every start: also add any name already used by old tickets or support members."""
    have = {n.lower() for n in db.scalars(select(Category.name)).all()}
    wanted = [] if have else list(DEFAULTS)
    wanted += db.scalars(select(Ticket.category).distinct()).all()
    wanted += db.scalars(select(UserSubType.name).distinct()).all()
    for name in wanted:
        if name and name.lower() not in have:
            db.add(Category(name=name))
            have.add(name.lower())
    db.commit()


def check_names(db: Session, names: list[str], already_held: list[str] | None = None,
                department: str | None = None) -> list[str]:
    """
    Returns the names exactly as stored. Every name must be an enabled category (a person may keep a disabled
    one they already have). When department is given, a support member may only pick up categories owned by
    their own department (one they already hold from before a department change is still kept). Raises 400
    for anything else.
    """
    held = {n.lower() for n in (already_held or [])}
    rows = {c.name.lower(): c for c in db.scalars(select(Category)).all()}
    dept = (department or "").strip().lower()
    out: list[str] = []
    for n in names:
        c = rows.get(n.strip().lower())
        if c is None:
            raise HTTPException(400, f"'{n}' is not a category. Ask the admin to add it first.")
        if not c.is_active and c.name.lower() not in held:
            raise HTTPException(400, f"The category '{c.name}' is disabled")
        if dept and c.department.strip().lower() != dept and c.name.lower() not in held:
            raise HTTPException(400, f"'{c.name}' belongs to {c.department}, not {department}")
        out.append(c.name)
    return list(dict.fromkeys(out))


def counts(db: Session) -> tuple[dict[str, int], dict[str, int]]:
    tickets = dict(db.execute(select(Ticket.category, func.count()).where(Ticket.is_archived.is_(False)).group_by(Ticket.category)).all())
    support = dict(db.execute(select(UserSubType.name, func.count()).group_by(UserSubType.name)).all())
    return tickets, support
