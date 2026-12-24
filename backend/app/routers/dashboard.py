from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from fastapi import HTTPException

from app.deps import get_current_user, is_support_staff, require_admin, require_hod, require_support_or_admin
from app.enums import Granularity, Priority
from app.models import Asset, Category, Ticket, TicketStatusHistory, User, UserSubType
from app.services.assignment import SUPPORT_CAPABLE
from app.schemas import (
    AssignmentRow, AssignmentTicket, CategoryStat, Counters, DepartmentPeople, MyDashboard, OverduePoint, PersonBrief,
    PersonStats, TimelinePoint,
)

router = APIRouter(prefix="/api/dashboard", tags=["Dashboard"])


def _start(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=timezone.utc)


def _end(d: date) -> datetime:
    return datetime.combine(d, time.max, tzinfo=timezone.utc)


def _aware(dt: datetime) -> datetime:
    """SQLite has no real timezone-aware storage, so a DateTime(timezone=True) column can come
    back from the DB as a naive datetime even though every value we write is UTC. Normalize before
    comparing against a datetime we built ourselves (which is always UTC-aware)."""
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _filters(category, priority, support_id, date_from, date_to, department=None):
    conds = [Ticket.is_archived.is_(False)]
    if department:
        conds.append(func.lower(Ticket.department) == department.strip().lower())
    if category:
        conds.append(Ticket.category == category)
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
    o, p, c, pa = rows.get("Open", 0), rows.get("In Progress", 0), rows.get("Closed", 0), rows.get("Pending Approval", 0)
    return Counters(open=o, in_progress=p, closed=c, pending_approval=pa, total=o + p + c + pa)


def _category_stats(db: Session, conds, include_empty: bool = True) -> list[CategoryStat]:
    rows = db.execute(
        select(Ticket.category, Ticket.status, func.count()).where(*conds).group_by(Ticket.category, Ticket.status)
    ).all()
    acc: dict[str, dict[str, int]] = {}
    if include_empty:
        for name in db.scalars(select(Category.name).where(Category.is_active.is_(True))).all():
            acc[name] = {}
    for cat, st, n in rows:
        acc.setdefault(cat, {})[st] = n
    out = []
    for cat, d in sorted(acc.items()):
        o, p, c = d.get("Open", 0), d.get("In Progress", 0), d.get("Closed", 0)
        out.append(CategoryStat(category=cat, open=o, in_progress=p, closed=c, total=o + p + c))
    return out


def _overdue_timeline(db: Session, conds, granularity: "Granularity", date_from: date | None, date_to: date | None) -> list["OverduePoint"]:
    """
    How many tickets in this scope were overdue (target date already passed, not yet closed) as of the end of
    each period, split by priority. There is no stored daily snapshot of this, so it is reconstructed from each
    candidate ticket's status history: a ticket counts for a given day if its target date was before that day
    and its status, as of the end of that day, was not yet "Closed". (A ticket reopened after being closed is
    handled correctly too, since the full history - not just the current status - decides each day's answer.)
    """
    today = datetime.now(timezone.utc).date()
    date_to = date_to or today
    default_span = {Granularity.day: 30, Granularity.week: 84, Granularity.month: 365}[granularity]
    date_from = date_from or (date_to - timedelta(days=default_span))
    if date_to < date_from:
        return []

    candidates = db.execute(
        select(Ticket.id, Ticket.target_date, Ticket.priority, Ticket.created_at).where(*conds, Ticket.target_date.is_not(None))
    ).all()
    if not candidates:
        points, cursor, last = [], _bucket(date_from, granularity), _bucket(date_to, granularity)
        while cursor <= last:
            points.append(OverduePoint(period=cursor, critical=0, high=0, medium=0, low=0, total=0))
            cursor = _next(cursor, granularity)
        return points

    ids = [c.id for c in candidates]
    history: dict[int, list[tuple[datetime, str]]] = defaultdict(list)
    for tid, status, ts in db.execute(
        select(TicketStatusHistory.ticket_id, TicketStatusHistory.status, TicketStatusHistory.created_at)
        .where(TicketStatusHistory.ticket_id.in_(ids)).order_by(TicketStatusHistory.ticket_id, TicketStatusHistory.created_at)
    ).all():
        history[tid].append((_aware(ts), status))

    def status_as_of(tid: int, end_of_day: datetime) -> str | None:
        status = None
        for ts, st in history.get(tid, ()):
            if ts > end_of_day:
                break
            status = st
        return status

    key_by_priority = {"Critical": "critical", "High": "high", "Medium": "medium", "Low": "low"}
    points: list[OverduePoint] = []
    cursor, last = _bucket(date_from, granularity), _bucket(date_to, granularity)
    while cursor <= last:
        bucket_last_day = min(_next(cursor, granularity) - timedelta(days=1), min(date_to, today))
        bucket_end = _end(bucket_last_day)
        counts = {"critical": 0, "high": 0, "medium": 0, "low": 0}
        for c in candidates:
            if c.target_date >= bucket_last_day or _aware(c.created_at) > bucket_end:
                continue
            if status_as_of(c.id, bucket_end) == "Closed":
                continue
            counts[key_by_priority.get(c.priority, "low")] += 1
        points.append(OverduePoint(period=cursor, total=sum(counts.values()), **counts))
        cursor = _next(cursor, granularity)
    return points


# ---------------------------------------------------------------- user: own tickets
@router.get("/my-complaints", response_model=MyDashboard)
def my_dashboard(
    date_from: date | None = None,
    date_to: date | None = None,
    priority: Priority | None = None,
    category: str | None = Query(None, max_length=80),
    department: str | None = Query(None, max_length=120),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """
    The signed-in person's own complaints: how many are open / in progress / closed, and by category.
    date_from / date_to (inclusive) limit it to complaints raised in that period; leave both out for all time.
    """
    if date_from and date_to and date_to < date_from:
        raise HTTPException(400, "The end date cannot be before the start date")
    conds = [Ticket.is_archived.is_(False), Ticket.raised_by_id == user.id]
    if date_from:
        conds.append(Ticket.created_at >= _start(date_from))
    if date_to:
        conds.append(Ticket.created_at <= _end(date_to))
    if priority:
        conds.append(Ticket.priority == priority.value)
    if category:
        conds.append(Ticket.category == category)
    if department:
        conds.append(func.lower(Ticket.department) == department.strip().lower())
    return MyDashboard(counters=_counters(db, conds), by_category=_category_stats(db, conds, include_empty=False))


# ---------------------------------------------------------------- HOD: own department's complaints
@router.get("/department", response_model=MyDashboard)
def department_dashboard(
    date_from: date | None = None,
    date_to: date | None = None,
    priority: Priority | None = None,
    category: str | None = Query(None, max_length=80),
    db: Session = Depends(get_db),
    user: User = Depends(require_hod),
):
    """
    Every complaint raised in the HOD's own department: how many are open / in progress / closed, and by
    category. date_from / date_to (inclusive) limit it to complaints raised in that period; leave both out for all time.
    """
    if date_from and date_to and date_to < date_from:
        raise HTTPException(400, "The end date cannot be before the start date")
    conds = [Ticket.is_archived.is_(False), func.lower(Ticket.department) == (user.department or "").strip().lower()]
    if date_from:
        conds.append(Ticket.created_at >= _start(date_from))
    if date_to:
        conds.append(Ticket.created_at <= _end(date_to))
    if priority:
        conds.append(Ticket.priority == priority.value)
    if category:
        conds.append(Ticket.category == category)
    return MyDashboard(counters=_counters(db, conds), by_category=_category_stats(db, conds, include_empty=False))


@router.get("/department-overdue-timeline", response_model=list[OverduePoint])
def department_overdue_timeline(
    granularity: Granularity = Granularity.day,
    date_from: date | None = None,
    date_to: date | None = None,
    priority: Priority | None = None,
    category: str | None = Query(None, max_length=80),
    db: Session = Depends(get_db),
    user: User = Depends(require_hod),
):
    """The HOD's own department's overdue trend: complaints overdue in their department, per day / week / month."""
    conds = [Ticket.is_archived.is_(False), func.lower(Ticket.department) == (user.department or "").strip().lower()]
    if priority:
        conds.append(Ticket.priority == priority.value)
    if category:
        conds.append(Ticket.category == category)
    return _overdue_timeline(db, conds, granularity, date_from, date_to)


@router.get("/department-support", response_model=MyDashboard)
def department_support_dashboard(
    date_from: date | None = None,
    date_to: date | None = None,
    priority: Priority | None = None,
    category: str | None = Query(None, max_length=80),
    department: str | None = Query(None, max_length=120),
    db: Session = Depends(get_db),
    user: User = Depends(require_hod),
):
    """
    Stats for every ticket routed to the HOD's department's support team (by category),
    regardless of which department raised it — mirrors the /tickets/department-support list.
    """
    if date_from and date_to and date_to < date_from:
        raise HTTPException(400, "The end date cannot be before the start date")
    dept = (user.department or "").strip().lower()
    dept_categories = select(Category.name).where(func.lower(Category.department) == dept)
    conds = [Ticket.is_archived.is_(False), Ticket.category.in_(dept_categories)]
    if date_from:
        conds.append(Ticket.created_at >= _start(date_from))
    if date_to:
        conds.append(Ticket.created_at <= _end(date_to))
    if priority:
        conds.append(Ticket.priority == priority.value)
    if category:
        conds.append(Ticket.category == category)
    if department:
        conds.append(func.lower(Ticket.department) == department.strip().lower())
    return MyDashboard(counters=_counters(db, conds), by_category=_category_stats(db, conds, include_empty=False))


@router.get("/department-support-overdue-timeline", response_model=list[OverduePoint])
def department_support_overdue_timeline(
    granularity: Granularity = Granularity.day,
    date_from: date | None = None,
    date_to: date | None = None,
    priority: Priority | None = None,
    category: str | None = Query(None, max_length=80),
    department: str | None = Query(None, max_length=120),
    db: Session = Depends(get_db),
    user: User = Depends(require_hod),
):
    """Overdue trend for the department's support team queue."""
    dept = (user.department or "").strip().lower()
    dept_categories = select(Category.name).where(func.lower(Category.department) == dept)
    conds = [Ticket.is_archived.is_(False), Ticket.category.in_(dept_categories)]
    if priority:
        conds.append(Ticket.priority == priority.value)
    if category:
        conds.append(Ticket.category == category)
    if department:
        conds.append(func.lower(Ticket.department) == department.strip().lower())
    return _overdue_timeline(db, conds, granularity, date_from, date_to)


@router.get("/department-people", response_model=DepartmentPeople)
def department_people(db: Session = Depends(get_db), user: User = Depends(require_hod)):
    """For the 'Tickets by person' panel on a HOD's own dashboard: the support team that handles this
    department's categories (so the HOD can see what's assigned to each of them), plus everyone else in
    the department (so the HOD can see what they've raised). Empty team when the department has no support
    member yet - the panel hides itself in that case on the frontend."""
    dept = (user.department or "").strip().lower()
    team = db.scalars(
        select(User)
        .where(SUPPORT_CAPABLE, User.account_status == "approved", func.lower(User.department) == dept)
        .order_by(User.name)
    ).unique().all()
    team_ids = {p.id for p in team}
    members = db.scalars(
        select(User).where(
            func.lower(User.department) == dept, User.role == "user", User.account_status == "approved",
        ).order_by(User.name)
    ).all()
    return DepartmentPeople(
        team=[PersonBrief(id=p.id, name=p.name, role=p.role, department=p.department) for p in team],
        members=[PersonBrief(id=p.id, name=p.name, role=p.role, department=p.department) for p in members if p.id not in team_ids],
    )


# ---------------------------------------------------------------- admin
@router.get("/by-category", response_model=list[CategoryStat])
def by_category(
    priority: Priority | None = None,
    department: str | None = None,
    support_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Tickets per category, split into open / in progress / closed."""
    return _category_stats(db, _filters(None, priority, support_id, date_from, date_to, department))


@router.get("/by-department")
def by_department(
    category: str | None = None,
    priority: Priority | None = None,
    support_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Complaints per department (open / in progress / closed), so the admin can compare departments."""
    conds = _filters(category, priority, support_id, date_from, date_to)
    rows = db.execute(
        select(Ticket.department, Ticket.status, func.count()).where(*conds).group_by(Ticket.department, Ticket.status)
    ).all()
    acc: dict[str, dict[str, int]] = {}
    for dep, st, n in rows:
        acc.setdefault(dep, {})[st] = n
    out = []
    for dep, d in sorted(acc.items()):
        o, p, c = d.get("Open", 0), d.get("In Progress", 0), d.get("Closed", 0)
        out.append({"department": dep, "open": o, "in_progress": p, "closed": c, "total": o + p + c})
    return out


@router.get("/department-category")
def department_category(
    department: str | None = None,
    priority: Priority | None = None,
    support_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Complaint counts per (category, department): the data for the 'Complaints by department' bar graph."""
    conds = _filters(None, priority, support_id, date_from, date_to, department)
    rows = db.execute(
        select(Ticket.category, Ticket.department, func.count()).where(*conds).group_by(Ticket.category, Ticket.department)
    ).all()
    return [{"category": c, "department": d, "total": n} for c, d, n in sorted(rows)]


@router.get("/person/{user_id}", response_model=PersonStats)
def person_stats(user_id: int, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    """For one user or support member: tickets they raised, and tickets assigned to them (open / in progress / closed).
    Admin can look up anyone. A HOD can only look up people /department-people would offer them - their own
    department's support team, or another member of their own department - so the rest stays private."""
    if actor.role not in ("admin", "hod"):
        raise HTTPException(403, "You do not have permission to do this")
    p = db.get(User, user_id)
    if not p:
        raise HTTPException(404, "User not found")
    if actor.role == "hod":
        dept = (actor.department or "").strip().lower()
        in_team = is_support_staff(p) and db.scalar(
            select(UserSubType.id).join(Category, func.lower(Category.name) == func.lower(UserSubType.name))
            .where(UserSubType.user_id == p.id, func.lower(Category.department) == dept).limit(1)
        )
        in_dept = (p.department or "").strip().lower() == dept
        if not (in_team or in_dept):
            raise HTTPException(403, "You can only view people in your own department")
    base = [Ticket.is_archived.is_(False)]
    return PersonStats(
        person=PersonBrief(id=p.id, name=p.name, role=p.role, department=p.department),
        raised=_counters(db, base + [Ticket.raised_by_id == p.id]),
        assigned=_counters(db, base + [Ticket.assigned_to_id == p.id]),
    )


@router.get("/warranty-expiry")
def warranty_expiry(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Every active asset with a recorded warranty end date, bucketed by how soon it expires - the
    Admin Dashboard's "warranty expiring soon" chart. One lightweight query (just the date column),
    bucketed in Python rather than per-asset round trips."""
    today = date.today()
    ends = db.scalars(select(Asset.warranty_end).where(Asset.is_archived.is_(False), Asset.warranty_end.isnot(None))).all()
    buckets = {"Expired": 0, "Within 30 days": 0, "31–60 days": 0, "61–90 days": 0}
    for end in ends:
        days = (end - today).days
        if days < 0:
            buckets["Expired"] += 1
        elif days <= 30:
            buckets["Within 30 days"] += 1
        elif days <= 60:
            buckets["31–60 days"] += 1
        elif days <= 90:
            buckets["61–90 days"] += 1
        # anything further out than 90 days isn't "nearing expiry" and is left out of this chart
    return [{"bucket": k, "count": v} for k, v in buckets.items()]


@router.get("/counters", response_model=Counters)
def counters(
    department: str | None = None,
    category: str | None = None,
    priority: Priority | None = None,
    support_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Open / In Progress / Closed counters, with the same filters as the ticket list."""
    return _counters(db, _filters(category, priority, support_id, date_from, date_to, department))


@router.get("/assignments", response_model=list[AssignmentRow])
def assignments(
    category: str | None = None,
    priority: Priority | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Which ticket is assigned to which support member, with workload per person."""
    team = db.scalars(
        select(User).where(SUPPORT_CAPABLE, User.account_status == "approved").order_by(User.name)
    ).unique().all()
    conds = [Ticket.is_archived.is_(False), Ticket.status != "Closed", Ticket.assigned_to_id.is_not(None)]
    if category:
        conds.append(Ticket.category == category)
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
    department: str | None = None,
    category: str | None = None,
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
    if department:
        conds.append(func.lower(Ticket.department) == department.strip().lower())
    if category:
        conds.append(Ticket.category == category)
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


@router.get("/overdue-timeline", response_model=list[OverduePoint])
def overdue_timeline(
    granularity: Granularity = Granularity.day,
    department: str | None = None,
    category: str | None = None,
    priority: Priority | None = None,
    support_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """How many tickets were overdue (target date passed, still open) per day / week / month, split by priority."""
    conds = [Ticket.is_archived.is_(False)]
    if department:
        conds.append(func.lower(Ticket.department) == department.strip().lower())
    if category:
        conds.append(Ticket.category == category)
    if priority:
        conds.append(Ticket.priority == priority.value)
    if support_id:
        conds.append(Ticket.assigned_to_id == support_id)
    return _overdue_timeline(db, conds, granularity, date_from, date_to)


# ---------------------------------------------------------------- support
@router.get("/me", response_model=Counters)
def my_stats(db: Session = Depends(get_db), user: User = Depends(require_support_or_admin)):
    """Support members see personal stats only: counters for tickets assigned to them."""
    return _counters(db, [Ticket.is_archived.is_(False), Ticket.assigned_to_id == user.id])


@router.get("/my-work", response_model=MyDashboard)
def my_work_dashboard(
    date_from: date | None = None,
    date_to: date | None = None,
    priority: Priority | None = None,
    category: str | None = Query(None, max_length=80),
    department: str | None = Query(None, max_length=120),
    db: Session = Depends(get_db),
    user: User = Depends(require_support_or_admin),
):
    """A support member's own dashboard: the tickets assigned to them, by the date they were raised."""
    if date_from and date_to and date_to < date_from:
        raise HTTPException(400, "The end date cannot be before the start date")
    conds = [Ticket.is_archived.is_(False), Ticket.assigned_to_id == user.id]
    if date_from:
        conds.append(Ticket.created_at >= _start(date_from))
    if date_to:
        conds.append(Ticket.created_at <= _end(date_to))
    if priority:
        conds.append(Ticket.priority == priority)
    if category:
        conds.append(Ticket.category == category)
    if department:
        conds.append(Ticket.department == department)
    return MyDashboard(counters=_counters(db, conds), by_category=_category_stats(db, conds, include_empty=False))


@router.get("/my-overdue-timeline", response_model=list[OverduePoint])
def my_overdue_timeline(
    granularity: Granularity = Granularity.day,
    date_from: date | None = None,
    date_to: date | None = None,
    priority: Priority | None = None,
    category: str | None = Query(None, max_length=80),
    department: str | None = Query(None, max_length=120),
    db: Session = Depends(get_db),
    user: User = Depends(require_support_or_admin),
):
    """A support member's own overdue trend: tickets assigned to them that are overdue, per day / week / month."""
    conds = [Ticket.is_archived.is_(False), Ticket.assigned_to_id == user.id]
    if priority:
        conds.append(Ticket.priority == priority)
    if category:
        conds.append(Ticket.category == category)
    if department:
        conds.append(Ticket.department == department)
    return _overdue_timeline(db, conds, granularity, date_from, date_to)
