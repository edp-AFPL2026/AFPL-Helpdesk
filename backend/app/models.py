from datetime import date, datetime, time, timezone

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, Text, Time, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.brand import ticket_code
from app.database import Base


_DateType = date  # Booking has a column called `date`, which would shadow the type inside the class


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


# ---------------------------------------------------------------- Users
class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    department: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(20), default="user", index=True)
    account_status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    availability: Mapped[str] = mapped_column(String(20), default="available")
    remote_id: Mapped[str | None] = mapped_column(String(64), nullable=True)  # e.g. RustDesk ID

    subtype_rows: Mapped[list["UserSubType"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin", back_populates="user"
    )

    @property
    def sub_types(self) -> list[str]:
        return sorted(r.name for r in self.subtype_rows)

    def set_sub_types(self, names: list[str]) -> None:
        self.subtype_rows = [UserSubType(name=n) for n in dict.fromkeys(names)]


class UserSubType(Base):
    __tablename__ = "user_sub_types"
    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_user_subtype"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(40), index=True)

    user: Mapped[User] = relationship(back_populates="subtype_rows")


class ProfileChangeRequest(Base):
    """A user asked to change their name / email / department. Nothing changes until an admin approves."""

    __tablename__ = "profile_change_requests"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    # the values as they were when the request was made (so the admin sees old -> new)
    old_name: Mapped[str] = mapped_column(String(120))
    old_email: Mapped[str] = mapped_column(String(255))
    old_department: Mapped[str] = mapped_column(String(120))
    # requested values; NULL = not changing
    name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    department: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)  # pending|approved|rejected|withdrawn
    admin_remarks: Mapped[str | None] = mapped_column(String(300), nullable=True)
    decided_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    user: Mapped["User"] = relationship(foreign_keys=[user_id], lazy="joined")


# ---------------------------------------------------------------- Tickets
class Ticket(TimestampMixin, Base):
    __tablename__ = "tickets"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(40), index=True)
    priority: Mapped[str] = mapped_column(String(20), default="Medium", index=True)
    status: Mapped[str] = mapped_column(String(20), default="Open", index=True)

    raised_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    raised_by_name: Mapped[str] = mapped_column(String(120))  # snapshot for quick display
    department: Mapped[str] = mapped_column(String(120))

    assigned_to_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)

    image_path: Mapped[str | None] = mapped_column(String(255), nullable=True)  # path in storage
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)  # "delete" = archive

    raised_by: Mapped[User] = relationship(foreign_keys=[raised_by_id], lazy="joined")
    assigned_to: Mapped[User | None] = relationship(foreign_keys=[assigned_to_id], lazy="joined")

    comments: Mapped[list["TicketComment"]] = relationship(
        cascade="all, delete-orphan", order_by="TicketComment.created_at", lazy="selectin"
    )
    history: Mapped[list["TicketStatusHistory"]] = relationship(
        cascade="all, delete-orphan", order_by="TicketStatusHistory.created_at", lazy="selectin"
    )
    reassignments: Mapped[list["TicketReassignment"]] = relationship(
        cascade="all, delete-orphan", order_by="TicketReassignment.created_at", lazy="selectin"
    )

    @property
    def code(self) -> str:
        return ticket_code(self.id)


class TicketComment(Base):
    __tablename__ = "ticket_comments"

    id: Mapped[int] = mapped_column(primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    author_name: Mapped[str] = mapped_column(String(120))
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TicketStatusHistory(Base):
    __tablename__ = "ticket_status_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(20))
    changed_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    changed_by_name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TicketReassignment(Base):
    __tablename__ = "ticket_reassignments"

    id: Mapped[int] = mapped_column(primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    from_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    from_user_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    to_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    to_user_name: Mapped[str] = mapped_column(String(120))
    by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    by_user_name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# ---------------------------------------------------------------- Halls & bookings
class Hall(TimestampMixin, Base):
    __tablename__ = "halls"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    location: Mapped[str | None] = mapped_column(String(200), nullable=True)
    capacity: Mapped[int] = mapped_column(Integer)
    facilities: Mapped[str | None] = mapped_column(Text, nullable=True)  # comma-separated
    status: Mapped[str] = mapped_column(String(20), default="active")


class Booking(TimestampMixin, Base):
    __tablename__ = "bookings"

    id: Mapped[int] = mapped_column(primary_key=True)
    hall_id: Mapped[int] = mapped_column(ForeignKey("halls.id"), index=True)
    requested_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    start_time: Mapped[time] = mapped_column(Time)
    end_time: Mapped[time] = mapped_column(Time)
    purpose: Mapped[str] = mapped_column(String(300))
    attendees: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    decided_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    admin_remarks: Mapped[str | None] = mapped_column(String(300), nullable=True)
    # Repeating bookings: every date is its own row; rows of one repeat share a series_id
    series_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    recurrence: Mapped[str | None] = mapped_column(String(20), nullable=True)
    repeat_until: Mapped[_DateType | None] = mapped_column(Date, nullable=True)

    hall: Mapped[Hall] = relationship(lazy="joined")
    requested_by: Mapped[User] = relationship(foreign_keys=[requested_by_id], lazy="joined")


# ---------------------------------------------------------------- Remote sessions
class RemoteSession(Base):
    __tablename__ = "remote_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id"), index=True)
    support_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    support_name: Mapped[str] = mapped_column(String(120))
    end_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    end_user_name: Mapped[str] = mapped_column(String(120))
    tool: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="requested", index=True)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Connection details supplied by the user at consent time
    remote_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    one_time_password: Mapped[str | None] = mapped_column(String(64), nullable=True)  # wiped when session ends
