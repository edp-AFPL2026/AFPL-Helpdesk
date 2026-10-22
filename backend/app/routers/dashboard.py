from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin, require_support_or_admin
from app.enums import Category, Granularity, Priority
from app.models import Ticket, User
from app.schemas import AssignmentRow, AssignmentTicket, Counters, TimelinePoint

router = APIRouter(prefix="/api/dashboard", tags=["Dashboard"])


def _start(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=timezone.utc)


def _end(d: date) -> datetime:
    return datetime.combine(d, time.max, tzinfo=timezone.utc)


def _filters(category, priority, support_id, date_from, date_to):
    conds = [Ticket.is_archived.is_(False)]
    if category:
        conds.append(Ticket.category == category.value)
    if priority:
        conds.append(Ticket.priority == priority.value)
    if support_id:
        conds.append(Ticket.assigned_to_id == support_id)
    if date_from:
        conds.append(Ticket.created_at >= _start(date_from))
    if date_to:
        conds.append(Ticket.created_at <= _end(date_to))
    return conds


def _counters(db: Session, conds) -> Counters:
    rows = dict(db.execute(select(Ticket.status, func.count()).where(*conds).group_by(Ticket.status)).all())
    o, p, c = rows.get("Open", 0), rows.get("In Progress", 0), rows.get("Closed", 0)
    return Counters(open=o, in_progress=p, closed=c, total=o + p + c)


# ---------------------------------------------------------------- admin
@router.get("/counters", response_model=Counters)
def counters(
    category: Category | None = None,
    priority: Priority | None = None,
    support_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Open / In Progress / Closed counters, with the same filters as the ticket list."""
    return _counters(db, _filters(category, priority, support_id, date_from, date_to))


@router.get("/assignments", response_model=list[AssignmentRow])
def assignments(
    category: Category | None = None,
    priority: Priority | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Which ticket is assigned to which support member, with workload per person."""
    team = db.scalars(
        select(User).where(User.role == "support", User.account_status == "approved").order_by(User.name)
    ).unique().all()
    conds = [Ticket.is_archived.is_(False), Ticket.status != "Closed", Ticket.assigned_to_id.is_not(None)]
    if category:
        conds.append(Ticket.category == category.value)
    if priority:
        conds.append(Ticket.priority == priority.value)
    tickets = db.scalars(select(Ticket).where(*conds).order_by(Ticket.created_at)).unique().all()

    by_member: dict[int, list[Ticket]] = defaultdict(list)
    for t in tickets:
        by_member[t.assigned_to_id].append(t)

    return [
        AssignmentRow(
            support_id=m.id,
            support_name=m.name,
            sub_types=m.sub_types,
            availability=m.availability,
            open_tickets=len(by_member[m.id]),
            tickets=[
                AssignmentTicket(id=t.id, code=t.code, title=t.title, priority=t.priority, status=t.status)
                for t in by_member[m.id]
            ],
        )
        for m in team
    ]


def _bucket(d: date, g: Granularity) -> date:
    if g == Granularity.week:
        return d - timedelta(days=d.weekday())  # Monday
    if g == Granularity.month:
        return d.replace(day=1)
    return d


def _next(d: date, g: Granularity) -> date:
    if g == Granularity.week:
        return d + timedelta(days=7)
    if g == Granularity.month:
        return (d.replace(day=28) + timedelta(days=4)).replace(day=1)
    return d + timedelta(days=1)


@router.get("/timeline", response_model=list[TimelinePoint])
def timeline(
    granularity: Granularity = Granularity.day,
    category: Category | None = None,
    priority: Priority | None = None,
    support_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Tickets opened vs closed per day / week / month (dates are UTC). Gaps are filled with zeros."""
    today = datetime.now(timezone.utc).date()
    date_to = date_to or today
    default_span = {Granularity.day: 30, Granularity.week: 84, Granularity.month: 365}[granularity]
    date_from = date_from or (date_to - timedelta(days=default_span))

    conds = [Ticket.is_archived.is_(False)]
    if category:
        conds.append(Ticket.category == category.value)
    if priority:
        conds.append(Ticket.priority == priority.value)
    if support_id:
        conds.append(Ticket.assigned_to_id == support_id)

    opened_rows = db.scalars(
        select(Ticket.created_at).where(*conds, Ticket.created_at >= _start(date_from), Ticket.created_at <= _end(date_to))
    ).all()
    closed_rows = db.scalars(
        select(Ticket.closed_at).where(
            *conds, Ticket.closed_at.is_not(None), Ticket.closed_at >= _start(date_from), Ticket.closed_at <= _end(date_to)
        )
    ).all()

    opened: dict[date, int] = defaultdict(int)
    closed: dict[date, int] = defaultdict(int)
    for ts in opened_rows:
        opened[_bucket(ts.date(), granularity)] += 1
    for ts in closed_rows:
        closed[_bucket(ts.date(), granularity)] += 1

    points, cursor, last = [], _bucket(date_from, granularity), _bucket(date_to, granularity)
    while cursor <= last:
        points.append(TimelinePoint(period=cursor, opened=opened.get(cursor, 0), closed=closed.get(cursor, 0)))
        cursor = _next(cursor, granularity)
    return points


# ---------------------------------------------------------------- support
@router.get("/me", response_model=Counters)
def my_stats(db: Session = Depends(get_db), user: User = Depends(require_support_or_admin)):
    """Support members see personal stats only: counters for tickets assigned to them."""
    return _counters(db, [Ticket.is_archived.is_(False), Ticket.assigned_to_id == user.id])
