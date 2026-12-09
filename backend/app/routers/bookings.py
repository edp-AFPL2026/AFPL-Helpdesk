import uuid
from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, is_hall_staff, require_hall_manager
from app.enums import BookingStatus
from app.models import Booking, Hall, User, utcnow
from app.schemas import BookingDecision, BookingIn, BookingOut, BookingPage, ScheduleEntry
from app.services import email as mail
from app.services.notifications import notify, notify_many
from app.services.app_settings import get_value, hall_management_on
from app.services.clock import local_now
from app.services.recurrence import occurrence_dates

router = APIRouter(prefix="/api/bookings", tags=["Hall Bookings"])


def to_out(b: Booking, count: int = 1) -> BookingOut:
    return BookingOut(
        id=b.id, hall_id=b.hall_id, hall_name=b.hall.name,
        requested_by_id=b.requested_by_id, requested_by_name=b.requested_by.name,
        requested_by_department=b.requested_by.department,
        date=b.date, start_time=b.start_time, end_time=b.end_time, purpose=b.purpose,
        attendees=b.attendees, status=b.status, admin_remarks=b.admin_remarks, created_at=b.created_at,
        series_id=b.series_id, recurrence=b.recurrence, repeat_until=b.repeat_until, series_count=count,
    )


def collapse(rows: list[Booking]) -> list[BookingOut]:
    """A repeating booking is many rows; list it as ONE row (its next date) with a count."""
    today = datetime.now(timezone.utc).date()
    groups: dict[str, list[Booking]] = {}
    out: list[tuple[Booking, int]] = []
    for b in sorted(rows, key=lambda r: (r.date, r.start_time)):
        if b.series_id:
            groups.setdefault(b.series_id, []).append(b)
        else:
            out.append((b, 1))
    for items in groups.values():
        upcoming = [i for i in items if i.date >= today]
        out.append(((upcoming or items)[0], len(items)))
    out.sort(key=lambda t: (t[0].date, t[0].start_time), reverse=True)
    return [to_out(b, n) for b, n in out]


def clash_dates(
    db: Session, hall_id: int, days: list[date], start: time, end: time, exclude_ids: set[int] | None = None
) -> list[date]:
    """Dates (of the given ones) on which an APPROVED booking already overlaps. Overlap: a.start < b.end AND a.end > b.start."""
    stmt = select(Booking.date).where(
        Booking.hall_id == hall_id,
        Booking.date.in_(days),
        Booking.status == "approved",
        Booking.start_time < end,
        Booking.end_time > start,
    )
    if exclude_ids:
        stmt = stmt.where(Booking.id.notin_(exclude_ids))
    return sorted(set(db.scalars(stmt).all()))


def has_clash(db: Session, hall_id: int, day: date, start: time, end: time, exclude_id: int | None = None) -> bool:
    return bool(clash_dates(db, hall_id, [day], start, end, {exclude_id} if exclude_id else None))


def _fmt_dates(days: list[date]) -> str:
    shown = ", ".join(d.strftime("%d %b %Y") for d in days[:5])
    return shown + (f" and {len(days) - 5} more" if len(days) > 5 else "")


def _get_booking(db: Session, booking_id: int) -> Booking:
    b = db.get(Booking, booking_id)
    if not b:
        raise HTTPException(404, "Booking not found")
    return b


def _series(db: Session, b: Booking, statuses: tuple[str, ...], from_date: date | None = None) -> list[Booking]:
    """The booking itself, or every date of its repeat that is in one of the given statuses."""
    if not b.series_id:
        return [b] if b.status in statuses else []
    stmt = select(Booking).where(Booking.series_id == b.series_id, Booking.status.in_(statuses)).order_by(Booking.date)
    if from_date:
        stmt = stmt.where(Booking.date >= from_date)
    return list(db.scalars(stmt).unique().all())


@router.post("", response_model=BookingOut, status_code=201)
def request_booking(data: BookingIn, bg: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    hall = db.get(Hall, data.hall_id)
    if not hall or hall.status != "active":
        raise HTTPException(400, "Hall not found or not available for booking")
    now = local_now()
    if data.date < now.date():
        raise HTTPException(400, "Booking date cannot be in the past")
    if data.date == now.date() and data.start_time <= now.time():
        raise HTTPException(400, "That start time has already passed")
    if data.attendees > hall.capacity:
        raise HTTPException(400, f"Hall capacity is {hall.capacity}")
    ahead = get_value(db, "hall_max_days_ahead")
    last_day = data.repeat_until if data.recurrence.value != "none" and data.repeat_until else data.date
    if last_day > datetime.now(timezone.utc).date() + timedelta(days=ahead):
        raise HTTPException(400, f"Halls can be booked up to {ahead} days ahead")
    try:
        days = occurrence_dates(data.date, data.recurrence.value, data.repeat_until)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    clashes = clash_dates(db, hall.id, days, data.start_time, data.end_time)
    if clashes:
        if len(days) == 1:
            raise HTTPException(409, "This time slot is already booked for the selected hall")
        raise HTTPException(409, f"The hall is already booked at this time on: {_fmt_dates(clashes)}. "
                                 "Choose another time, hall or end date.")

    series_id = str(uuid.uuid4()) if len(days) > 1 else None
    needs_approval = hall_management_on(db)  # OFF = confirmed straight away
    rows = [
        Booking(
            hall_id=hall.id, requested_by_id=user.id, date=d, start_time=data.start_time,
            end_time=data.end_time, purpose=data.purpose.strip(), attendees=data.attendees,
            status="pending" if needs_approval else "approved",
            series_id=series_id,
            recurrence=data.recurrence.value if series_id else None,
            repeat_until=data.repeat_until if series_id else None,
        )
        for d in days
    ]
    db.add_all(rows)
    # tell the hall managers (or the admins if nobody is hall manager yet)
    managers = db.scalars(select(User).where(User.account_status == "approved", User.is_hall_manager.is_(True))).all() or \
        db.scalars(select(User).where(User.account_status == "approved", User.role == "admin")).all()
    notify_many(db, managers, f"Hall request: {hall.name}" if needs_approval else f"Hall booked: {hall.name}",
                f"{user.name} ({user.department}) on {days[0].strftime('%d %b')} "
                f"{data.start_time.strftime('%H:%M')}-{data.end_time.strftime('%H:%M')}",
                "/admin/bookings" if needs_approval else "/bookings", actor_id=user.id)
    db.commit()
    db.refresh(rows[0])
    when = f"{days[0].strftime('%d %b %Y')} {data.start_time.strftime('%H:%M')} - {data.end_time.strftime('%H:%M')}"
    repeat = f"Repeats {data.recurrence.value} until {data.repeat_until.isoformat()} ({len(days)} dates)" if series_id else None
    for m in managers if needs_approval else []:
        if m.id != user.id:
            bg.add_task(mail.notify_new_booking, m.email, m.name, hall.name, user.name, user.department, when, rows[0].purpose, repeat)
    return to_out(rows[0], len(rows))


@router.get("/mine", response_model=list[BookingOut])
def my_bookings(
    date_from: date | None = None,
    date_to: date | None = None,
    status: BookingStatus | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Booking history of the logged-in person, optionally filtered by date range and/or status."""
    stmt = select(Booking).where(Booking.requested_by_id == user.id)
    if date_from:
        stmt = stmt.where(Booking.date >= date_from)
    if date_to:
        stmt = stmt.where(Booking.date <= date_to)
    if status:
        stmt = stmt.where(Booking.status == status)
    rows = db.scalars(stmt).unique().all()
    return collapse(list(rows))


@router.get("", response_model=BookingPage)
def all_bookings(
    status: BookingStatus | None = None,
    hall_id: int | None = None,
    limit: int = Query(100, le=500),
    offset: int = 0,
    db: Session = Depends(get_db),
    _: User = Depends(require_hall_manager),
):
    stmt = select(Booking)
    if status:
        stmt = stmt.where(Booking.status == status.value)
    if hall_id:
        stmt = stmt.where(Booking.hall_id == hall_id)
    collapsed = collapse(list(db.scalars(stmt).unique().all()))
    return BookingPage(total=len(collapsed), items=collapsed[offset: offset + limit])


@router.get("/schedule", response_model=list[ScheduleEntry])
def schedule(
    date_from: date,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Who booked which hall, and from which department. Approved and pending bookings, up to 31 days."""
    date_to = date_to or date_from
    if date_to < date_from:
        raise HTTPException(400, "date_to cannot be before date_from")
    if (date_to - date_from).days > 30:
        raise HTTPException(400, "Choose a range of 31 days or less")
    rows = db.scalars(
        select(Booking)
        .where(Booking.date >= date_from, Booking.date <= date_to, Booking.status.in_(["approved", "pending"]))
        .order_by(Booking.date, Booking.start_time)
    ).unique().all()
    return [
        ScheduleEntry(
            booking_id=b.id, hall_id=b.hall_id, hall_name=b.hall.name, date=b.date, start_time=b.start_time,
            end_time=b.end_time, purpose=b.purpose, requested_by_name=b.requested_by.name,
            department=b.requested_by.department, status=b.status, recurrence=b.recurrence,
        )
        for b in rows
    ]


@router.get("/series/{series_id}", response_model=list[BookingOut])
def series_dates(series_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Every date of a repeating booking (owner or admin)."""
    rows = db.scalars(select(Booking).where(Booking.series_id == series_id).order_by(Booking.date)).unique().all()
    if not rows:
        raise HTTPException(404, "Booking not found")
    if not is_hall_staff(user) and rows[0].requested_by_id != user.id:
        raise HTTPException(403, "You can only view your own bookings")
    return [to_out(b, len(rows)) for b in rows]


def _notify(bg: BackgroundTasks, b: Booking, approved: bool, count: int = 1):
    repeat = None
    if count > 1 and b.recurrence:
        repeat = f"Repeats {b.recurrence} until {b.repeat_until.isoformat()} ({count} dates)"
    bg.add_task(
        mail.notify_booking_decision,
        b.requested_by.email, b.requested_by.name, b.hall.name,
        b.date.isoformat(), b.start_time.strftime("%H:%M"), b.end_time.strftime("%H:%M"),
        approved, b.admin_remarks, repeat,
    )


@router.patch("/{booking_id}/approve", response_model=BookingOut)
def approve(
    booking_id: int,
    bg: BackgroundTasks,
    data: BookingDecision | None = None,
    db: Session = Depends(get_db),
    admin: User = Depends(require_hall_manager),
):
    b = _get_booking(db, booking_id)
    if b.status != "pending":
        raise HTTPException(400, f"Only pending bookings can be approved (this one is {b.status})")
    if b.hall.status != "active":
        raise HTTPException(400, "Hall is not active")
    if b.attendees > b.hall.capacity:
        raise HTTPException(400, f"Attendees exceed hall capacity ({b.hall.capacity})")
    # A repeating booking is approved as a whole (every pending date from today on)
    today = datetime.now(timezone.utc).date()
    group = _series(db, b, ("pending",), today)
    # Re-check at approval time: several pending requests may overlap each other
    clashes = clash_dates(db, b.hall_id, [g.date for g in group], b.start_time, b.end_time, {g.id for g in group})
    if clashes:
        raise HTTPException(409, f"Cannot approve: it overlaps with an already approved booking on {_fmt_dates(clashes)}")

    for g in group:
        g.status = "approved"
        g.decided_by_id, g.decided_at = admin.id, utcnow()
        g.admin_remarks = data.remarks if data else None
    notify(db, b.requested_by_id, f"Booking approved: {b.hall.name}", f"{b.date.strftime('%d %b')} {b.start_time.strftime('%H:%M')}-{b.end_time.strftime('%H:%M')}"
           + (f" (+{len(group) - 1} more dates)" if len(group) > 1 else ""), "/bookings", actor_id=admin.id)
    db.commit()
    _notify(bg, b, True, len(group))
    return to_out(b, len(group))


@router.patch("/{booking_id}/reject", response_model=BookingOut)
def reject(
    booking_id: int,
    bg: BackgroundTasks,
    data: BookingDecision | None = None,
    db: Session = Depends(get_db),
    admin: User = Depends(require_hall_manager),
):
    b = _get_booking(db, booking_id)
    if b.status != "pending":
        raise HTTPException(400, f"Only pending bookings can be rejected (this one is {b.status})")
    group = _series(db, b, ("pending",))
    for g in group:
        g.status = "rejected"
        g.decided_by_id, g.decided_at = admin.id, utcnow()
        g.admin_remarks = data.remarks if data else None
    notify(db, b.requested_by_id, f"Booking rejected: {b.hall.name}", (data.remarks if data and data.remarks else f"{b.date.strftime('%d %b')} {b.start_time.strftime('%H:%M')}"), "/bookings", actor_id=admin.id)
    db.commit()
    _notify(bg, b, False, len(group))
    return to_out(b, len(group))


@router.patch("/{booking_id}/cancel", response_model=BookingOut)
def cancel(
    booking_id: int,
    scope: str = Query("one", pattern="^(one|series)$", description="series = this and every later date of a repeat"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Owner or admin can cancel a pending or approved booking (one date, or a whole repeating booking)."""
    b = _get_booking(db, booking_id)
    if not is_hall_staff(user) and b.requested_by_id != user.id:
        raise HTTPException(403, "You can only cancel your own bookings")
    if b.status not in ("pending", "approved"):
        raise HTTPException(400, f"A {b.status} booking cannot be cancelled")
    if scope == "one" and datetime.combine(b.date, b.end_time) <= local_now():
        raise HTTPException(400, "This booking has already finished, so it cannot be cancelled")
    if scope == "series" and b.series_id:
        today = datetime.now(timezone.utc).date()
        group = _series(db, b, ("pending", "approved"), today)
    else:
        group = [b]
    for g in group:
        g.status = "cancelled"
    db.commit()
    return to_out(b, len(group))
