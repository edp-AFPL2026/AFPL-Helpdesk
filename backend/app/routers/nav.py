"""Small numbers for the side menu (red = waits for you, grey = for information)."""
from datetime import date

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, is_support_staff
from app.models import Asset, Booking, InboundEmail, Ticket, User

router = APIRouter(prefix="/api/nav", tags=["Menu counts"])


def _count(db: Session, model, *where) -> int:
    return db.scalar(select(func.count()).select_from(model).where(*where)) or 0


@router.get("/counts")
def counts(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict[str, int]:
    active = (Ticket.status != "Closed", Ticket.is_archived.is_(False))
    out = {"my_tickets": _count(db, Ticket, Ticket.raised_by_id == user.id, *active)}  # my own, not closed yet
    out["my_assets"] = _count(db, Asset, Asset.assigned_to_id == user.id, Asset.is_archived.is_(False))
    if is_support_staff(user):
        out["assigned"] = _count(db, Ticket, Ticket.assigned_to_id == user.id, *active)
    if user.role == "hod":
        out["department_tickets"] = _count(db, Ticket, func.lower(Ticket.department) == (user.department or "").strip().lower(), *active)
        out["pending_approvals"] = _count(db, Ticket, Ticket.status == "Pending Approval",
                                          func.lower(Ticket.department) == (user.department or "").strip().lower(),
                                          Ticket.is_archived.is_(False))
    if user.role == "admin":
        out["all_tickets"] = _count(db, Ticket, *active)
        out["unassigned"] = _count(db, Ticket, Ticket.assigned_to_id.is_(None), *active)
        out["email_review"] = _count(db, InboundEmail, InboundEmail.status == "review")
    if user.role == "admin" or user.is_hall_manager:
        out["booking_requests"] = _count(db, Booking, Booking.status == "pending", Booking.date >= date.today())
    return out
