from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.models import Category, Ticket, User, UserSubType

# A support-capable user: a plain support member, or a HOD the admin has also made a support member.
SUPPORT_CAPABLE = or_(User.role == "support", and_(User.role == "hod", User.is_support.is_(True)))


def open_ticket_counts(db: Session, user_ids: list[int]) -> dict[int, int]:
    if not user_ids:
        return {}
    rows = db.execute(
        select(Ticket.assigned_to_id, func.count())
        .where(
            Ticket.assigned_to_id.in_(user_ids),
            Ticket.status != "Closed",
            Ticket.is_archived.is_(False),
        )
        .group_by(Ticket.assigned_to_id)
    ).all()
    return {uid: n for uid, n in rows}


def pick_assignee(db: Session, category: str) -> User | None:
    """
    Find the department that owns this category, then pick the least-loaded available
    support member in that department — regardless of their individual sub-types.
    Ties go to whoever was assigned a ticket least recently (round-robin effect).
    Returns None when nobody is available; the ticket then stays unassigned
    and the admin is alerted.
    """
    cat_obj = db.scalar(select(Category).where(func.lower(Category.name) == category.strip().lower()))
    if not cat_obj:
        return None
    dept = (cat_obj.department or "").strip().lower()
    if not dept:
        return None

    team = db.scalars(
        select(User)
        .where(
            SUPPORT_CAPABLE,
            User.account_status == "approved",
            User.availability == "available",
            func.lower(User.department) == dept,
        )
    ).unique().all()
    if not team:
        return None

    ids = [u.id for u in team]
    counts = open_ticket_counts(db, ids)
    last_rows = db.execute(
        select(Ticket.assigned_to_id, func.max(Ticket.created_at))
        .where(Ticket.assigned_to_id.in_(ids))
        .group_by(Ticket.assigned_to_id)
    ).all()
    last = {uid: ts.timestamp() for uid, ts in last_rows if ts}

    return min(team, key=lambda u: (counts.get(u.id, 0), last.get(u.id, 0.0), u.id))
