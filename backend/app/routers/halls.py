import calendar as cal
import re
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, is_hall_staff, require_hall_manager
from app.enums import HallStatus
from app.models import Booking, Hall, User
from app.schemas import CalendarEntry, HallIn, HallOut, HallUpdate

router = APIRouter(prefix="/api/halls", tags=["Conference Halls"])


def hall_out(h: Hall) -> HallOut:
    facilities = [f.strip() for f in (h.facilities or "").split(",") if f.strip()]
    return HallOut(id=h.id, name=h.name, location=h.location, capacity=h.capacity, facilities=facilities, status=h.status)


def _join(items: list[str]) -> str:
    return ",".join(i.strip().replace(",", " ") for i in items if i.strip())


@router.get("", response_model=list[HallOut])
def list_halls(
    include_inactive: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    stmt = select(Hall).order_by(Hall.name)
    if not (include_inactive and is_hall_staff(user)):
        stmt = stmt.where(Hall.status == "active")
    return [hall_out(h) for h in db.scalars(stmt).all()]


@router.post("", response_model=HallOut, status_code=201)
def create_hall(data: HallIn, db: Session = Depends(get_db), _: User = Depends(require_hall_manager)):
    if db.scalar(select(Hall).where(Hall.name == data.name.strip())):
        raise HTTPException(409, "A hall with this name already exists")
    hall = Hall(
        name=data.name.strip(), location=data.location, capacity=data.capacity,
        facilities=_join(data.facilities), status=data.status.value,
    )
    db.add(hall)
    db.commit()
    return hall_out(hall)


@router.patch("/{hall_id}", response_model=HallOut)
def update_hall(hall_id: int, data: HallUpdate, db: Session = Depends(get_db), _: User = Depends(require_hall_manager)):
    hall = db.get(Hall, hall_id)
    if not hall:
        raise HTTPException(404, "Hall not found")
    if data.name is not None:
        hall.name = data.name.strip()
    if data.location is not None:
        hall.location = data.location
    if data.capacity is not None:
        hall.capacity = data.capacity
    if data.facilities is not None:
        hall.facilities = _join(data.facilities)
    if data.status is not None:
        hall.status = data.status.value
    db.commit()
    return hall_out(hall)


@router.get("/{hall_id}/calendar", response_model=list[CalendarEntry])
def hall_calendar(
    hall_id: int,
    month: str = Query(..., pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="YYYY-MM"),
    include_pending: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Availability view: approved bookings (optionally pending ones too) for one month."""
    if not db.get(Hall, hall_id):
        raise HTTPException(404, "Hall not found")
    year, mon = map(int, re.split("-", month))
    first, last = date(year, mon, 1), date(year, mon, cal.monthrange(year, mon)[1])
    statuses = ["approved", "pending"] if include_pending else ["approved"]
    rows = db.scalars(
        select(Booking)
        .where(Booking.hall_id == hall_id, Booking.date >= first, Booking.date <= last, Booking.status.in_(statuses))
        .order_by(Booking.date, Booking.start_time)
    ).unique().all()
    return [
        CalendarEntry(
            booking_id=b.id, date=b.date, start_time=b.start_time, end_time=b.end_time,
            purpose=b.purpose, requested_by_name=b.requested_by.name, status=b.status,
        )
        for b in rows
    ]
