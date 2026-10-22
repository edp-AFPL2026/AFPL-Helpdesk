from datetime import date, datetime, time

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.enums import (
    AccountStatus,
    Availability,
    BookingStatus,
    Category,
    HallStatus,
    Priority,
    Recurrence,
    RemoteStatus,
    Role,
    SubType,
    TicketStatus,
)


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------- Users / auth
class SignupIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    department: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=72)


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    email: EmailStr | None = None
    department: str | None = Field(default=None, min_length=2, max_length=120)
    remote_id: str | None = Field(default=None, max_length=64)
    current_password: str | None = None
    new_password: str | None = Field(default=None, min_length=8, max_length=72)


class ProfileRequestOut(BaseModel):
    id: int
    user_id: int
    user_name: str  # current name
    user_email: str  # current email
    old_name: str
    old_email: str
    old_department: str
    name: str | None = None
    email: str | None = None
    department: str | None = None
    status: str
    admin_remarks: str | None = None
    created_at: datetime
    decided_at: datetime | None = None


class ProfileResult(BaseModel):
    user: "UserOut"
    request: ProfileRequestOut | None = None  # set when name / email / department changes await approval
    message: str


class UserEdit(BaseModel):
    """Admin edits a person's details directly (takes effect immediately)."""

    name: str | None = Field(default=None, min_length=2, max_length=120)
    email: EmailStr | None = None
    department: str | None = Field(default=None, min_length=2, max_length=120)


class UserBrief(ORM):
    id: int
    name: str
    email: str


class UserOut(ORM):
    id: int
    name: str
    email: str
    department: str
    role: Role
    account_status: AccountStatus
    availability: Availability
    sub_types: list[SubType]
    remote_id: str | None = None
    created_at: datetime


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class MessageOut(BaseModel):
    message: str


# ---------------------------------------------------------------- Admin: support accounts
class SupportCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    department: str = Field(default="IT", min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=72)
    sub_types: list[SubType] = Field(min_length=1)


class SupportUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")  # roles are changed only through /users/{id}/role

    sub_types: list[SubType] | None = None
    availability: Availability | None = None


class RoleChange(BaseModel):
    """Admin changes a person between User and Support. Support needs at least one category (sub-type)."""

    role: Role
    sub_types: list[SubType] = []

    @model_validator(mode="after")
    def check(self):
        if self.role == Role.admin:
            raise ValueError("Admin accounts cannot be created or assigned through the app")
        if self.role == Role.support and not self.sub_types:
            raise ValueError("Choose at least one category for the support member")
        return self


class RoleChangeResult(BaseModel):
    user: UserOut
    reassigned: int = 0  # open tickets moved to someone else when a support member became a user
    unassigned: int = 0  # open tickets left without an assignee because nobody else could take them


class SupportWorkload(BaseModel):
    id: int
    name: str
    email: str
    sub_types: list[SubType]
    availability: Availability
    open_tickets: int


# ---------------------------------------------------------------- Tickets
class CommentIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class CommentOut(ORM):
    id: int
    author_id: int
    author_name: str
    text: str
    created_at: datetime


class HistoryOut(ORM):
    status: str
    changed_by_name: str
    created_at: datetime


class ReassignmentOut(ORM):
    from_user_name: str | None
    to_user_name: str
    by_user_name: str
    created_at: datetime


class StatusUpdate(BaseModel):
    status: TicketStatus


class ReassignIn(BaseModel):
    to_user_id: int


class TicketListItem(ORM):
    id: int
    code: str
    title: str
    category: str
    priority: str
    status: str
    raised_by_name: str
    department: str
    assigned_to: UserBrief | None = None
    is_archived: bool
    created_at: datetime
    closed_at: datetime | None = None


class TicketOut(TicketListItem):
    description: str
    raised_by: UserBrief
    image_url: str | None = None
    comments: list[CommentOut] = []
    history: list[HistoryOut] = []
    reassignments: list[ReassignmentOut] = []
    updated_at: datetime


class TicketPage(BaseModel):
    total: int
    items: list[TicketListItem]


# ---------------------------------------------------------------- Dashboard
class Counters(BaseModel):
    open: int
    in_progress: int
    closed: int
    total: int


class AssignmentTicket(BaseModel):
    id: int
    code: str
    title: str
    priority: str
    status: str


class AssignmentRow(BaseModel):
    support_id: int
    support_name: str
    sub_types: list[SubType]
    availability: Availability
    open_tickets: int
    tickets: list[AssignmentTicket]


class TimelinePoint(BaseModel):
    period: date
    opened: int
    closed: int


# ---------------------------------------------------------------- Halls & bookings
class HallIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    location: str | None = Field(default=None, max_length=200)
    capacity: int = Field(ge=1, le=100000)
    facilities: list[str] = []
    status: HallStatus = HallStatus.active


class HallUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    location: str | None = Field(default=None, max_length=200)
    capacity: int | None = Field(default=None, ge=1, le=100000)
    facilities: list[str] | None = None
    status: HallStatus | None = None


class HallOut(BaseModel):
    id: int
    name: str
    location: str | None
    capacity: int
    facilities: list[str]
    status: HallStatus


class BookingIn(BaseModel):
    hall_id: int
    date: date
    start_time: time
    end_time: time
    purpose: str = Field(min_length=3, max_length=300)
    attendees: int = Field(ge=1)
    recurrence: Recurrence = Recurrence.none
    repeat_until: date | None = None  # last date a repeating booking may fall on

    @model_validator(mode="after")
    def check_times(self):
        if self.end_time <= self.start_time:
            raise ValueError("end_time must be after start_time")
        if self.recurrence != Recurrence.none:
            if self.repeat_until is None:
                raise ValueError("Choose the date the repeat should run until")
            if self.repeat_until < self.date:
                raise ValueError("The repeat end date cannot be before the booking date")
        return self


class BookingDecision(BaseModel):
    remarks: str | None = Field(default=None, max_length=300)


class BookingOut(ORM):
    id: int
    hall_id: int
    hall_name: str
    requested_by_id: int
    requested_by_name: str
    date: date
    start_time: time
    end_time: time
    purpose: str
    attendees: int
    status: BookingStatus
    admin_remarks: str | None = None
    created_at: datetime
    requested_by_department: str | None = None
    series_id: str | None = None
    recurrence: str | None = None
    repeat_until: date | None = None
    series_count: int = 1  # how many dates this row stands for (repeating bookings are shown as one row)


class ScheduleEntry(BaseModel):
    """Who has which hall when. Shown to every signed-in user."""

    booking_id: int
    hall_id: int
    hall_name: str
    date: date
    start_time: time
    end_time: time
    purpose: str
    requested_by_name: str
    department: str
    status: BookingStatus
    recurrence: str | None = None


class CalendarEntry(BaseModel):
    booking_id: int
    date: date
    start_time: time
    end_time: time
    purpose: str
    requested_by_name: str
    status: BookingStatus


# ---------------------------------------------------------------- Remote access
class ConsentIn(BaseModel):
    remote_id: str = Field(min_length=3, max_length=64, description="User's RustDesk/AnyDesk ID")
    one_time_password: str | None = Field(default=None, max_length=64)


class RemoteSessionOut(ORM):
    id: int
    ticket_id: int
    support_id: int
    support_name: str
    end_user_id: int
    end_user_name: str
    tool: str
    status: RemoteStatus
    requested_at: datetime
    consent_at: datetime | None
    ended_at: datetime | None


class RemoteConnectionOut(RemoteSessionOut):
    """Returned to support only after the user has consented."""

    remote_id: str | None = None
    one_time_password: str | None = None


ProfileResult.model_rebuild()
