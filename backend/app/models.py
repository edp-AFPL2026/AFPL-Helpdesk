from datetime import date, datetime, time, timezone

from sqlalchemy import Boolean, Column, Date, DateTime, Float, ForeignKey, Integer, String, Table, Text, Time, UniqueConstraint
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
    # Several people may share one email address (a department mailbox). The login name is the username.
    email: Mapped[str] = mapped_column(String(255), index=True)
    username: Mapped[str | None] = mapped_column(String(40), unique=True, index=True, nullable=True)
    department: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(255))
    # raised when the password is changed/reset, or the account is deactivated or changes role: older tokens stop working
    token_version: Mapped[int | None] = mapped_column(Integer, nullable=True, default=0)
    role: Mapped[str] = mapped_column(String(20), default="user", index=True)
    account_status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    availability: Mapped[str] = mapped_column(String(20), default="available")
    remote_id: Mapped[str | None] = mapped_column(String(64), nullable=True)  # e.g. UltraViewer / RustDesk ID
    remote_password_enc: Mapped[str | None] = mapped_column(String(400), nullable=True)  # encrypted, see secrets_box.py
    # Hall manager: may run the conference halls (add / edit halls, approve / reject / cancel bookings), like an admin
    # for that one area only. NULL means no.
    is_hall_manager: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    # Asset manager: may manage Vendors / IT Assets / AMC contracts, like an admin for that one area only. NULL means no.
    is_asset_manager: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    # A HOD who is ALSO a support member: tickets of their chosen categories (see subtype_rows, shared with
    # the "support" role) can be auto-assigned to them and they act as a normal assignee on those tickets.
    # Meaningless unless role == "hod" (a plain "support" user is already a support member without this).
    is_support: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    # Support member (plain, or a Department-Support-HOD) allowed to post system-wide notices. NULL means no.
    can_post_notices: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    # Narrow IT-asset permissions an admin can grant without making someone a full asset manager. NULL means no.
    can_view_asset_details: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_create_assets: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_create_amc: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_create_license: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_create_vendor: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_view_asset_history: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_view_asset_repairs: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    # JSON array of asset group keys user is allowed to create e.g. ["it_major","it_minor"]. NULL/[] = all allowed.
    create_asset_groups: Mapped[str | None] = mapped_column(Text, nullable=True)
    # AMC category restriction: JSON array e.g. ["it"] / ["non_it"] / ["it","non_it"]. NULL/[] = all categories.
    amc_category: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Dashboard access permissions: let non-admins view reporting/list pages without full admin role.
    can_view_all_tickets: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_view_amc_dashboard: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_view_license_dashboard: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_view_my_assets: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_assign_assets: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    can_revoke_assets: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    subtype_rows: Mapped[list["UserSubType"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin", back_populates="user"
    )

    @property
    def sub_types(self) -> list[str]:
        return sorted(r.name for r in self.subtype_rows)

    @property
    def has_remote_password(self) -> bool:
        return bool(self.remote_password_enc)

    def set_sub_types(self, names: list[str]) -> None:
        wanted = list(dict.fromkeys(names))
        # keep rows that stay, drop the rest, add only the new ones (replacing all rows would insert a duplicate
        # before the old row is deleted and break the unique constraint)
        self.subtype_rows = [r for r in self.subtype_rows if r.name in wanted]
        have = {r.name for r in self.subtype_rows}
        self.subtype_rows.extend(UserSubType(name=n) for n in wanted if n not in have)


class RefreshToken(Base):
    """Tracks every issued refresh token so logout can revoke them and rotation detects replay attacks."""
    __tablename__ = "refresh_tokens"

    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)   # SHA-256 hex of the raw token
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    family_id: Mapped[str] = mapped_column(String(36), index=True)                 # UUID shared by all rotations of one login
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Grace window: after rotation the old token is kept valid for 10 s so concurrent tab requests succeed
    rotating_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    rotated_to_hash: Mapped[str | None] = mapped_column(String(64), nullable=True) # hash of the successor token


class LoginAttempt(Base):
    """Failed login attempts — persisted so lockouts survive backend restarts."""
    __tablename__ = "login_attempts"

    id: Mapped[int] = mapped_column(primary_key=True)
    ip: Mapped[str] = mapped_column(String(45), index=True)
    username_key: Mapped[str] = mapped_column(String(254), index=True)
    attempted_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None), index=True)


class UserSubType(Base):
    __tablename__ = "user_sub_types"
    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_user_subtype"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(40), index=True)

    user: Mapped[User] = relationship(back_populates="subtype_rows")


class Category(Base):
    """Ticket category = support sub-type. Managed by the admin."""

    __tablename__ = "categories"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)
    # Which department's support team handles this category (e.g. "IT", "HR", "Accounts"). Any employee can
    # still raise a ticket in any category - this only decides who it gets routed to and who may pick it up.
    department: Mapped[str] = mapped_column(String(120), default="IT", server_default="'IT'")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    # How many working days to resolve a ticket of this category. NULL means no auto-target.
    default_resolution_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# ---------------------------------------------------------------- Tickets
class Ticket(TimestampMixin, Base):
    __tablename__ = "tickets"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(40), index=True)
    priority: Mapped[str] = mapped_column(String(20), default="Medium", index=True)
    status: Mapped[str] = mapped_column(String(20), default="Open", index=True)
    approval_note: Mapped[str | None] = mapped_column(Text, nullable=True)

    raised_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    raised_by_name: Mapped[str] = mapped_column(String(120))  # snapshot for quick display
    department: Mapped[str] = mapped_column(String(120))
    # set only when support/admin raised this ticket for someone else (raised_by_* above is still that someone else)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_by_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # like a Jira due date: when it should be resolved by. Overdue = past this date and still not Closed.
    target_date: Mapped[_DateType | None] = mapped_column(Date, nullable=True, index=True)
    # set once the "this ticket is due soon" email has gone to the assignee, so it is sent only once per target
    # date. Cleared whenever target_date changes, so a pushed-out date can warn again closer to the time.
    due_reminder_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    assigned_to_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)

    image_path: Mapped[str | None] = mapped_column(String(255), nullable=True)  # path in storage
    # the device the ticket was raised from (PC: computer name + Windows username are required)
    device_type: Mapped[str | None] = mapped_column(String(10), nullable=True)  # pc | mobile
    client_ip: Mapped[str | None] = mapped_column(String(45), nullable=True)
    computer_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    os_username: Mapped[str | None] = mapped_column(String(100), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(300), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # How it was fixed, written by whoever closed it. This is the knowledge base: closed tickets with a
    # resolution are what "similar issue" suggestions are built from (see app/services/similar.py).
    resolution: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_by_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Retired: the "Archived" feature was removed. The column stays (nothing ever sets it again, and the
    # app unarchives any old data on startup) so no history is lost, but it no longer means anything live.
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)

    raised_by: Mapped[User] = relationship(foreign_keys=[raised_by_id], lazy="joined")
    assigned_to: Mapped[User | None] = relationship(foreign_keys=[assigned_to_id], lazy="joined")

    comments: Mapped[list["TicketComment"]] = relationship(
        cascade="all, delete-orphan", order_by="TicketComment.created_at", lazy="selectin"
    )
    history: Mapped[list["TicketStatusHistory"]] = relationship(
        cascade="all, delete-orphan", order_by="TicketStatusHistory.created_at", lazy="selectin"
    )
    attachments: Mapped[list["TicketAttachment"]] = relationship(
        cascade="all, delete-orphan", order_by="TicketAttachment.created_at", lazy="selectin"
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


class TicketAttachment(Base):
    """A PDF or image that support/admin attached to explain why the problem happens."""

    __tablename__ = "ticket_attachments"

    id: Mapped[int] = mapped_column(primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    uploaded_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    uploaded_by_name: Mapped[str] = mapped_column(String(120))
    filename: Mapped[str] = mapped_column(String(120))
    content_type: Mapped[str] = mapped_column(String(40))
    size: Mapped[int] = mapped_column(default=0)
    storage_ref: Mapped[str] = mapped_column(String(255))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditLog(Base):
    """Who did what, and when. Written for sign-ins, account changes, settings and remote-access steps."""

    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    actor_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    actor_name: Mapped[str] = mapped_column(String(120), default="")
    action: Mapped[str] = mapped_column(String(60), index=True)
    detail: Mapped[str] = mapped_column(String(300), default="")
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)


class ServiceLog(Base):
    """What the BACKEND ITSELF did in the background - not a person's action (that is the Audit log). Starting up
    and shutting down, mail read from a mailbox, accounts auto-approved, old notifications and email cleaned up.
    Routine runs that did nothing are not written here, only ones that did something or went wrong."""

    __tablename__ = "service_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    level: Mapped[str] = mapped_column(String(10), default="info", index=True)  # info | warn | error
    source: Mapped[str] = mapped_column(String(40), index=True)  # "Backend", "Email inbox", "Accounts", "Notifications"
    message: Mapped[str] = mapped_column(String(300), default="")
    detail: Mapped[str] = mapped_column(String(500), default="")


class Mailbox(Base):
    """A helpdesk mailbox the portal reads (IMAP) to turn emails into tickets. Added by an admin."""

    __tablename__ = "mailboxes"

    id: Mapped[int] = mapped_column(primary_key=True)
    label: Mapped[str] = mapped_column(String(60))
    address: Mapped[str] = mapped_column(String(200), unique=True)
    host: Mapped[str] = mapped_column(String(100), default="imap.gmail.com")
    password_enc: Mapped[str | None] = mapped_column(String(600), nullable=True)  # encrypted app password, see secrets_box.py
    default_category: Mapped[str | None] = mapped_column(String(40), nullable=True)
    verify_sender: Mapped[bool] = mapped_column(Boolean, default=True)  # require SPF/DKIM/DMARC pass for auto tickets
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_error: Mapped[str | None] = mapped_column(String(200), nullable=True)  # why it was paused, if it was
    created_by: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class InboundEmail(Base):
    """An email read from the helpdesk mailbox, and what the portal decided to do with it."""

    __tablename__ = "inbound_emails"

    id: Mapped[int] = mapped_column(primary_key=True)
    message_id: Mapped[str] = mapped_column(String(255), unique=True)  # stops the same mail being handled twice
    sender: Mapped[str] = mapped_column(String(200), index=True)
    sender_name: Mapped[str] = mapped_column(String(160), default="")
    subject: Mapped[str] = mapped_column(String(300), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    # ticket = a ticket was created, comment = added to an existing ticket, review = waits for an admin, ignored
    status: Mapped[str] = mapped_column(String(12), index=True)
    reason: Mapped[str] = mapped_column(String(200), default="")
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    suggested_category: Mapped[str | None] = mapped_column(String(40), nullable=True)
    matched_user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    ticket_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mailbox: Mapped[str | None] = mapped_column(String(200), nullable=True)  # which mailbox it arrived in
    files_json: Mapped[str | None] = mapped_column(Text, nullable=True)  # pictures / PDFs from the mail, already in storage
    judge: Mapped[str | None] = mapped_column(String(60), nullable=True)  # the judge's opinion: "New IT problem", "Follow-up"…
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class AppSetting(Base):
    """Admin switches kept in the database (key -> value), e.g. hall_management = "on" / "off"."""

    __tablename__ = "app_settings"

    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(60), unique=True)
    value: Mapped[str] = mapped_column(String(200), default="")


class Department(Base):
    """A department people choose at sign-up. Managed by the admin."""

    __tablename__ = "departments"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Notification(Base):
    """In-app notification (the bell). Deleted automatically some time after the person has seen it."""

    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(160))
    message: Mapped[str | None] = mapped_column(String(400), nullable=True)
    link: Mapped[str | None] = mapped_column(String(120), nullable=True)  # page to open when clicked
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PushSubscription(Base):
    """A browser's Web Push endpoint. Lets us deliver notifications while the browser is closed."""

    __tablename__ = "push_subscriptions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    endpoint: Mapped[str] = mapped_column(String(500), unique=True)
    p256dh: Mapped[str] = mapped_column(String(200))   # client public key
    auth: Mapped[str] = mapped_column(String(100))     # client auth secret
    user_agent: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class TicketStatusHistory(Base):
    __tablename__ = "ticket_status_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(20))
    changed_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    changed_by_name: Mapped[str] = mapped_column(String(120))
    note: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    is_hod_action: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")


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
    note: Mapped[str | None] = mapped_column(String(200), nullable=True)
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
    ended_by_name: Mapped[str | None] = mapped_column(String(120), nullable=True)  # who ended it (shown to the other side)
    share_code: Mapped[str | None] = mapped_column(String(16), nullable=True)  # Quick Assist security code from support; wiped at the end
    # Connection details supplied by the user at consent time
    remote_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    one_time_password: Mapped[str | None] = mapped_column(String(64), nullable=True)  # old plain column, no longer written
    one_time_password_enc: Mapped[str | None] = mapped_column(String(400), nullable=True)  # encrypted, wiped when session ends


# ---------------------------------------------------------------- AMC / IT Assets (standalone: no link to tickets)
class Vendor(TimestampMixin, Base):
    """A supplier and/or AMC service provider. Managed by the admin."""

    __tablename__ = "vendors"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    sap_code: Mapped[str | None] = mapped_column(String(60), nullable=True, index=True)
    vendor_type: Mapped[str] = mapped_column(String(20), default="supplier")
    services: Mapped[str] = mapped_column(String(300), default="")  # comma-joined tags, e.g. "AC,Printer,Network"
    contact_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(30), nullable=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    alt_contact_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    alt_phone: Mapped[str | None] = mapped_column(String(30), nullable=True)
    address: Mapped[str | None] = mapped_column(String(300), nullable=True)
    gstin: Mapped[str | None] = mapped_column(String(20), nullable=True)
    pan: Mapped[str | None] = mapped_column(String(15), nullable=True)
    payment_terms: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="active")
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    history: Mapped[list["VendorHistory"]] = relationship(
        cascade="all, delete-orphan", order_by="VendorHistory.created_at", lazy="selectin"
    )

    @property
    def code(self) -> str:
        from app.brand import vendor_code

        return vendor_code(self.id)


class VendorHistory(Base):
    """One line per change on a vendor - created, details edited, status changed."""

    __tablename__ = "vendor_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    vendor_id: Mapped[int] = mapped_column(ForeignKey("vendors.id", ondelete="CASCADE"), index=True)
    event: Mapped[str] = mapped_column(String(200))
    by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    by_user_name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# Many-to-many: one AMC contract can cover several assets (e.g. 12 ACs under one AMC), and in principle
# the same asset could be listed under more than one contract over its life (history stays on each row).
amc_contract_assets = Table(
    "amc_contract_assets",
    Base.metadata,
    Column("contract_id", ForeignKey("amc_contracts.id", ondelete="CASCADE"), primary_key=True),
    Column("asset_id", ForeignKey("assets.id", ondelete="CASCADE"), primary_key=True),
)


amc_contract_categories = Table(
    "amc_contract_categories",
    Base.metadata,
    Column("contract_id", ForeignKey("amc_contracts.id", ondelete="CASCADE"), primary_key=True),
    Column("category_id", ForeignKey("amc_categories.id", ondelete="CASCADE"), primary_key=True),
)


class AssetCategory(Base):
    """A hierarchical IT asset group/subgroup - the asset-side counterpart of AMCCategory."""

    __tablename__ = "asset_categories"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("asset_categories.id", ondelete="SET NULL"), nullable=True, index=True
    )

    parent: Mapped["AssetCategory | None"] = relationship(
        remote_side="AssetCategory.id", back_populates="children"
    )
    children: Mapped[list["AssetCategory"]] = relationship(back_populates="parent")


class AssetBrandOption(Base):
    """Brand pick-list for the asset form, grouped by IT / Non-IT category."""

    __tablename__ = "asset_brand_options"
    __table_args__ = (UniqueConstraint("asset_category", "value", name="uq_asset_brand_option"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    asset_category: Mapped[str] = mapped_column(String(20), index=True)  # "it" | "non_it" | "all"
    value: Mapped[str] = mapped_column(String(120))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AssetSpecOption(Base):
    """One entry in a master pick-list for the asset Specifications form (Operating System,
    Processor, RAM Type, Storage, Graphics) - keeps spec values consistent across assets instead
    of free text drifting ('Win 11', 'Windows11', 'windows 11 pro', ...)."""

    __tablename__ = "asset_spec_options"
    __table_args__ = (UniqueConstraint("kind", "value", name="uq_asset_spec_option"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(20), index=True)  # os | processor | ram_type | storage | graphics
    value: Mapped[str] = mapped_column(String(120))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


asset_categories_map = Table(
    "asset_categories_map",
    Base.metadata,
    Column("asset_id", ForeignKey("assets.id", ondelete="CASCADE"), primary_key=True),
    Column("category_id", ForeignKey("asset_categories.id", ondelete="CASCADE"), primary_key=True),
)


class Asset(TimestampMixin, Base):
    """One physical/logical IT asset. Standalone from tickets on purpose."""

    __tablename__ = "assets"

    id: Mapped[int] = mapped_column(primary_key=True)
    type: Mapped[str] = mapped_column(String(60), index=True)  # Laptop, Desktop, Printer, AC, Software license, ...
    category: Mapped[str | None] = mapped_column(String(20), nullable=True, index=True)   # "it" | "non_it"
    asset_class: Mapped[str | None] = mapped_column(String(20), nullable=True, index=True) # "major" | "minor"
    asset_group: Mapped[str | None] = mapped_column(String(30), nullable=True, index=True) # it_major|it_minor|office_equipment|non_it_machine
    brand: Mapped[str | None] = mapped_column(String(80), nullable=True)
    model: Mapped[str | None] = mapped_column(String(80), nullable=True)
    serial_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sap_product_code: Mapped[str | None] = mapped_column(String(60), nullable=True)
    purchase_date: Mapped[_DateType | None] = mapped_column(Date, nullable=True)
    purchase_cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    invoice_no: Mapped[str | None] = mapped_column(String(80), nullable=True)
    vendor_id: Mapped[int | None] = mapped_column(ForeignKey("vendors.id"), nullable=True)
    warranty_start: Mapped[_DateType | None] = mapped_column(Date, nullable=True)
    warranty_end: Mapped[_DateType | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="in_store", index=True)
    assigned_to_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    department: Mapped[str | None] = mapped_column(String(120), nullable=True)  # where it currently sits
    # The department that owns this asset, set once at creation and left alone by ordinary reassignment -
    # `department` moves when the asset is transferred elsewhere, `owner_department` does not. NULL on
    # assets created before this column existed; treat NULL as "owner == current department" (see
    # app/routers/assets.py's `_owner_department()`) rather than backfilling every old row.
    owner_department: Mapped[str | None] = mapped_column(String(120), nullable=True)
    location: Mapped[str | None] = mapped_column(String(160), nullable=True)
    assigned_date: Mapped[_DateType | None] = mapped_column(Date, nullable=True)
    specs: Mapped[str | None] = mapped_column(Text, nullable=True)
    os_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    license_key: Mapped[str | None] = mapped_column(String(160), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)

    vendor: Mapped["Vendor | None"] = relationship(lazy="joined")
    assigned_to: Mapped["User | None"] = relationship(lazy="joined")
    history: Mapped[list["AssetHistory"]] = relationship(
        cascade="all, delete-orphan", order_by="AssetHistory.created_at", lazy="selectin"
    )
    amc_contracts: Mapped[list["AMCContract"]] = relationship(
        secondary=amc_contract_assets, viewonly=True, lazy="selectin"
    )
    categories: Mapped[list["AssetCategory"]] = relationship(secondary=asset_categories_map, lazy="selectin")
    attachments: Mapped[list["AssetAttachment"]] = relationship(
        cascade="all, delete-orphan", order_by="AssetAttachment.created_at", lazy="selectin"
    )
    repairs: Mapped[list["AssetRepair"]] = relationship(
        cascade="all, delete-orphan", order_by="AssetRepair.date.desc()", lazy="selectin",
        back_populates="asset",
    )
    # Warranty expiry reminders — same pattern as AMCContract.reminder_days / reminder_sent_days.
    # reminder_days: comma-separated days before warranty_end to notify (e.g. "60,30,7").
    # reminder_sent_days: which thresholds have already been emailed (so the hourly sweep never resends).
    warranty_reminder_days: Mapped[str | None] = mapped_column(String(100), nullable=True)
    warranty_reminder_emails: Mapped[str | None] = mapped_column(String(500), nullable=True)  # extra recipients (comma-separated)
    warranty_reminder_sent_days: Mapped[str | None] = mapped_column(String(100), nullable=True)

    @property
    def tag(self) -> str:
        from app.brand import asset_tag

        return asset_tag(self.id)


class AssetRepair(Base):
    """Repair and maintenance log for an asset."""

    __tablename__ = "asset_repairs"

    id: Mapped[int] = mapped_column(primary_key=True)
    asset_id: Mapped[int] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    repair_type: Mapped[str] = mapped_column(String(20), default="repair")  # "repair" | "maintenance"
    date: Mapped[_DateType] = mapped_column(Date, index=True)
    description: Mapped[str] = mapped_column(String(500))
    done_by: Mapped[str | None] = mapped_column(String(120), nullable=True)   # vendor / technician name
    cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="completed")      # planned / in_progress / completed
    next_due: Mapped[_DateType | None] = mapped_column(Date, nullable=True)   # next scheduled service
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_by_name: Mapped[str] = mapped_column(String(120))

    asset: Mapped["Asset"] = relationship(foreign_keys=[asset_id], back_populates="repairs")


class AssetHistory(Base):
    """One line per assignment / transfer / status change on an asset - like TicketStatusHistory."""

    __tablename__ = "asset_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    asset_id: Mapped[int] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    event: Mapped[str] = mapped_column(String(200))
    by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    by_user_name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AssetAttachment(Base):
    """An invoice / warranty card attached to an asset - stored the same way AMC bills are."""

    __tablename__ = "asset_attachments"

    id: Mapped[int] = mapped_column(primary_key=True)
    asset_id: Mapped[int] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    uploaded_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    uploaded_by_name: Mapped[str] = mapped_column(String(120))
    filename: Mapped[str] = mapped_column(String(120))
    content_type: Mapped[str] = mapped_column(String(40))
    size: Mapped[int] = mapped_column(default=0)
    storage_ref: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AMCCategory(Base):
    """A hierarchical AMC service category/group or subgroup."""

    __tablename__ = "amc_categories"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("amc_categories.id", ondelete="SET NULL"), nullable=True, index=True
    )

    parent: Mapped["AMCCategory | None"] = relationship(
        remote_side="AMCCategory.id", back_populates="children"
    )
    children: Mapped[list["AMCCategory"]] = relationship(back_populates="parent")


class AMCContract(TimestampMixin, Base):
    """An Annual Maintenance Contract with a vendor."""

    __tablename__ = "amc_contracts"

    id: Mapped[int] = mapped_column(primary_key=True)
    vendor_id: Mapped[int] = mapped_column(ForeignKey("vendors.id"))
    title: Mapped[str] = mapped_column(String(160))  # e.g. "AC Maintenance - Head Office"
    contract_no: Mapped[str | None] = mapped_column(String(80), nullable=True)  # the vendor's own contract/PO number
    sap_code: Mapped[str | None] = mapped_column(String(60), nullable=True, index=True)  # SAP reference for this contract
    contract_type: Mapped[str | None] = mapped_column(String(60), nullable=True)  # e.g. "Comprehensive"
    start_date: Mapped[_DateType] = mapped_column(Date)
    end_date: Mapped[_DateType] = mapped_column(Date)
    renewal_date: Mapped[_DateType | None] = mapped_column(Date, nullable=True)  # when renewal talks should start
    annual_cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    payment_terms: Mapped[str | None] = mapped_column(String(80), nullable=True)
    visits_included: Mapped[int | None] = mapped_column(Integer, nullable=True)
    reminder_days: Mapped[str | None] = mapped_column(String(100), nullable=True)  # comma-separated days before expiry
    # Required at the schema/form level (every contract must have somewhere to send expiry reminders), but
    # nullable here: add_missing_columns() can only add nullable columns to an existing database on upgrade.
    reminder_emails: Mapped[str | None] = mapped_column(String(500), nullable=True)  # comma-separated email addresses
    # Which of reminder_days' thresholds have already been emailed out (comma-separated, e.g. "30,15") - so the
    # daily sweep in app/services/amc_reminders.py never sends the same threshold twice for one contract.
    reminder_sent_days: Mapped[str | None] = mapped_column(String(100), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="active", index=True)
    renewed_from_id: Mapped[int | None] = mapped_column(ForeignKey("amc_contracts.id"), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    vendor: Mapped["Vendor"] = relationship(lazy="joined")
    assets: Mapped[list["Asset"]] = relationship(secondary=amc_contract_assets, lazy="selectin")
    categories: Mapped[list["AMCCategory"]] = relationship(
        secondary=amc_contract_categories, lazy="selectin"
    )
    visits: Mapped[list["AMCServiceVisit"]] = relationship(
        cascade="all, delete-orphan", order_by="AMCServiceVisit.visit_date.desc()", lazy="selectin"
    )
    attachments: Mapped[list["AMCContractAttachment"]] = relationship(
        cascade="all, delete-orphan", order_by="AMCContractAttachment.created_at", lazy="selectin"
    )
    history: Mapped[list["AMCContractHistory"]] = relationship(
        cascade="all, delete-orphan", order_by="AMCContractHistory.created_at", lazy="selectin"
    )

    @property
    def code(self) -> str:
        from app.brand import amc_code

        return amc_code(self.id)


class AMCServiceVisit(Base):
    """One vendor visit logged against an AMC contract."""

    __tablename__ = "amc_service_visits"

    id: Mapped[int] = mapped_column(primary_key=True)
    contract_id: Mapped[int] = mapped_column(ForeignKey("amc_contracts.id", ondelete="CASCADE"), index=True)
    visit_date: Mapped[_DateType] = mapped_column(Date)
    technician: Mapped[str | None] = mapped_column(String(120), nullable=True)
    work_done: Mapped[str] = mapped_column(Text)
    logged_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    logged_by_name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AMCContractAttachment(Base):
    """A bill / invoice attached to an AMC contract - stored the same way ticket attachments are (local or Drive)."""

    __tablename__ = "amc_contract_attachments"

    id: Mapped[int] = mapped_column(primary_key=True)
    contract_id: Mapped[int] = mapped_column(ForeignKey("amc_contracts.id", ondelete="CASCADE"), index=True)
    uploaded_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    uploaded_by_name: Mapped[str] = mapped_column(String(120))
    filename: Mapped[str] = mapped_column(String(120))
    content_type: Mapped[str] = mapped_column(String(40))
    size: Mapped[int] = mapped_column(default=0)
    storage_ref: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

 
class AMCContractHistory(Base):
    """One line per change on an AMC contract - created, edited, renewed, visit logged, bill attached."""

    __tablename__ = "amc_contract_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    contract_id: Mapped[int] = mapped_column(ForeignKey("amc_contracts.id", ondelete="CASCADE"), index=True)
    event: Mapped[str] = mapped_column(String(200))
    by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    by_user_name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# ---------------------------------------------------------------- Software License Pools
class License(TimestampMixin, Base):
    """A pool of N seats for one software product (e.g. 50 Microsoft 365 seats, 5 SAP named-user licenses)."""

    __tablename__ = "licenses"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), index=True)        # "Windows 11 Pro", "Microsoft 365 E3"
    publisher: Mapped[str] = mapped_column(String(80), index=True)    # "Microsoft", "SAP", "Anthropic"
    license_type: Mapped[str] = mapped_column(String(20), default="perpetual")   # perpetual/subscription/volume
    scope: Mapped[str] = mapped_column(String(20), default="per_user")           # per_user/per_device/concurrent
    version: Mapped[str | None] = mapped_column(String(40), nullable=True)
    total_seats: Mapped[int] = mapped_column(Integer)
    # Optional link to your Vendor list (the reseller/publisher you buy from)
    vendor_id: Mapped[int | None] = mapped_column(ForeignKey("vendors.id"), nullable=True)
    cost_per_seat: Mapped[float | None] = mapped_column(Float, nullable=True)
    total_cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    purchase_date: Mapped[_DateType | None] = mapped_column(Date, nullable=True)
    start_date: Mapped[_DateType | None] = mapped_column(Date, nullable=True)
    expiry_date: Mapped[_DateType | None] = mapped_column(Date, nullable=True)  # NULL for perpetual
    auto_renew: Mapped[bool | None] = mapped_column(Boolean, default=False, nullable=True)
    invoice_no: Mapped[str | None] = mapped_column(String(80), nullable=True)
    sap_code: Mapped[str | None] = mapped_column(String(60), nullable=True, index=True)
    department: Mapped[str | None] = mapped_column(String(120), nullable=True)  # cost center / budget owner
    # Master/pool license key - encrypted at rest (see secrets_box.py); NULL if not stored
    license_key_enc: Mapped[str | None] = mapped_column(String(600), nullable=True)
    reminder_days: Mapped[str | None] = mapped_column(String(100), nullable=True)   # e.g. "60,30,15,7"
    reminder_emails: Mapped[str | None] = mapped_column(String(500), nullable=True)
    reminder_sent_days: Mapped[str | None] = mapped_column(String(100), nullable=True)  # already-sent thresholds
    status: Mapped[str] = mapped_column(String(20), default="active", index=True)
    description: Mapped[str | None] = mapped_column(String(300), nullable=True)  # short summary of what this license covers
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    vendor: Mapped["Vendor | None"] = relationship(lazy="joined")
    all_assignments: Mapped[list["LicenseAssignment"]] = relationship(
        cascade="all, delete-orphan", order_by="LicenseAssignment.assigned_at", lazy="selectin"
    )
    key_pool: Mapped[list["LicenseKey"]] = relationship(
        cascade="all, delete-orphan", order_by="LicenseKey.created_at", lazy="selectin"
    )
    history: Mapped[list["LicenseHistory"]] = relationship(
        cascade="all, delete-orphan", order_by="LicenseHistory.created_at", lazy="selectin"
    )

    @property
    def code(self) -> str:
        from app.brand import license_code
        return license_code(self.id)

    @property
    def active_assignments(self) -> list["LicenseAssignment"]:
        return [a for a in self.all_assignments if a.revoked_at is None]

    @property
    def assigned_seats(self) -> int:
        return len(self.active_assignments)

    @property
    def available_seats(self) -> int:
        return max(0, self.total_seats - self.assigned_seats)


class LicenseAssignment(Base):
    """One seat from a license pool handed to a person or a device.
    Revoked seats stay as history (revoked_at is set) so we have a full audit trail."""

    __tablename__ = "license_assignments"

    id: Mapped[int] = mapped_column(primary_key=True)
    license_id: Mapped[int] = mapped_column(ForeignKey("licenses.id", ondelete="CASCADE"), index=True)
    # Exactly one of user_id / asset_id is set, depending on License.scope
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    asset_id: Mapped[int | None] = mapped_column(ForeignKey("assets.id"), nullable=True, index=True)
    seat_key_enc: Mapped[str | None] = mapped_column(String(600), nullable=True)  # per-seat key, encrypted
    notes: Mapped[str | None] = mapped_column(String(300), nullable=True)
    also_used_by: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON: [{id, name}]
    also_on_devices: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON: [{id, tag, type}]
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    assigned_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    assigned_by_name: Mapped[str] = mapped_column(String(120))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    revoked_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    revoked_by_name: Mapped[str | None] = mapped_column(String(120), nullable=True)

    user: Mapped["User | None"] = relationship(foreign_keys=[user_id], lazy="joined")
    asset: Mapped["Asset | None"] = relationship(foreign_keys=[asset_id], lazy="joined")


class LicenseHistory(Base):
    """One line per change on a license pool - created, edited, seat assigned/revoked, status changed."""

    __tablename__ = "license_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    license_id: Mapped[int] = mapped_column(ForeignKey("licenses.id", ondelete="CASCADE"), index=True)
    event: Mapped[str] = mapped_column(String(200))
    by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    by_user_name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class GlobalNotice(Base):
    """A broadcast notice posted by support/admin, shown on all user dashboards."""

    __tablename__ = "global_notices"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    message: Mapped[str] = mapped_column(Text)
    eta: Mapped[str | None] = mapped_column(String(200), nullable=True)
    severity: Mapped[str] = mapped_column(String(20), default="warning")  # warning | critical | info | success
    start_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    end_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    created_by: Mapped["User | None"] = relationship("User", foreign_keys=[created_by_id])
    resolved_by: Mapped["User | None"] = relationship("User", foreign_keys=[resolved_by_id])


class LicenseKey(Base):
    """One key from a license's key pool.
    Linked to a LicenseAssignment when the seat is assigned; NULL assignment_id = still available."""

    __tablename__ = "license_keys"

    id: Mapped[int] = mapped_column(primary_key=True)
    license_id: Mapped[int] = mapped_column(ForeignKey("licenses.id", ondelete="CASCADE"), index=True)
    label: Mapped[str | None] = mapped_column(String(120), nullable=True)    # "PC-01", "Seat 1", "MAK"
    key_type: Mapped[str | None] = mapped_column(String(60), nullable=True)  # MAK / KMS / OEM / Retail / …
    key_enc: Mapped[str] = mapped_column(Text)                               # encrypted at rest
    # Set when this key is consumed by an assignment; NULL = available
    assignment_id: Mapped[int | None] = mapped_column(
        ForeignKey("license_assignments.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_by_name: Mapped[str] = mapped_column(String(120))
