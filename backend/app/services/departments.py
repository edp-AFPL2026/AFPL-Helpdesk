"""
Departments. The admin keeps the list; people pick one from a drop-down when they sign up
(see routers/departments.py). A department is never deleted, only disabled, so old tickets keep theirs.
"""
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Department, Ticket, User

DEFAULTS = ["IT", "HR", "Accounts", "Finance", "Production", "Stores", "Purchase", "Sales", "Maintenance", "Quality"]


def seed_departments(db: Session) -> None:
    """First start: the defaults. Every start: also any department name already used by an account or ticket."""
    have = {n.lower() for n in db.scalars(select(Department.name)).all()}
    wanted = [] if have else list(DEFAULTS)
    wanted += db.scalars(select(User.department).distinct()).all()
    wanted += db.scalars(select(Ticket.department).distinct()).all()
    for name in wanted:
        name = " ".join((name or "").split())
        if name and name.lower() not in have:
            db.add(Department(name=name))
            have.add(name.lower())
    db.commit()


def check_department(db: Session, name: str, already_held: str | None = None) -> str:
    """The department exactly as stored. It must exist and be enabled (a person may keep one that was disabled later)."""
    wanted = " ".join((name or "").split()).lower()
    row = next((d for d in db.scalars(select(Department)).all() if d.name.lower() == wanted), None)
    if row is None:
        raise HTTPException(400, f"'{name}' is not in the department list. Please choose one from the list.")
    if not row.is_active and row.name.lower() != (already_held or "").strip().lower():
        raise HTTPException(400, f"The department '{row.name}' is not available any more. Please choose another.")
    return row.name


def user_counts(db: Session) -> dict[str, int]:
    return dict(db.execute(select(User.department, func.count()).group_by(User.department)).all())
