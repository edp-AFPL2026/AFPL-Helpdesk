from datetime import date, datetime, time

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.enums import (
    AccountStatus,
    AMCContractStatus,
    AssetStatus,
    Availability,
    BookingStatus,
    HallStatus,
    LicenseScope,
    LicenseStatus,
    LicenseType,
    Priority,
    Recurrence,
    RemoteStatus,
    Role,
    TicketStatus,
    VendorStatus,
    VendorType,
)


class UserPermissionsIn(BaseModel):
    """Narrow IT-asset permission flags assigned to a user by an administrator (matches the request body the
    Permissions modal actually sends - flat fields, not a nested dict)."""
    is_hall_manager: bool = False
    is_asset_manager: bool = False
    can_view_asset_details: bool = False
    can_create_assets: bool = False
    can_create_amc: bool = False
    amc_category: list[str] = []
    can_create_license: bool = False
    can_create_vendor: bool = False
    can_view_asset_history: bool = False
    can_view_asset_repairs: bool = False
    create_asset_groups: list[str] = []
    can_view_all_tickets: bool = False
    can_view_amc_dashboard: bool = False
    can_view_license_dashboard: bool = False
    can_view_my_assets: bool = False
    can_assign_assets: bool = False
    can_revoke_assets: bool = False


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------- Users / auth
import re as _re

from pydantic import field_validator as _fv


def _strong(v: str | None) -> str | None:
    """At least 8 characters with a letter and a digit, and no space at either end."""
    if v is None:
        return v
    if v != v.strip() or not _re.search(r"[A-Za-z]", v) or not _re.search(r"\d", v):
        raise ValueError("Use at least 8 characters with a letter and a number, and no space at the start or end")
    return v


def _remote_id(v: str | None) -> str | None:
    if v and not _re.fullmatch(r"[A-Za-z0-9 ._:-]{3,64}", v):
        raise ValueError("The remote ID may only contain letters, numbers, spaces and . _ : -")
    return v


def _remote_pw(v: str | None) -> str | None:
    if v and not _re.fullmatch(r"[\x21-\x7e]{1,64}", v):
        raise ValueError("The remote password may not contain spaces or special control characters")
    return v


class UserCreate(BaseModel):
    """Admin creates an employee account (there is no public sign-up)."""
    name: str = Field(min_length=2, max_length=120)
    username: str | None = Field(default=None, max_length=40, description="Login name; made from the name when left out")
    email: EmailStr
    department: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=72)
    # Role flags
    is_hall_manager: bool = False
    is_asset_manager: bool = False
    # Narrow asset permissions
    can_view_asset_details: bool = False
    can_create_assets: bool = False
    can_create_amc: bool = False
    amc_category: list[str] = []
    can_create_license: bool = False
    can_create_vendor: bool = False
    can_view_asset_history: bool = False
    can_view_asset_repairs: bool = False
    create_asset_groups: list[str] = []
    can_view_all_tickets: bool = False
    can_view_amc_dashboard: bool = False
    can_view_license_dashboard: bool = False
    can_view_my_assets: bool = False
    can_assign_assets: bool = False
    can_revoke_assets: bool = False

    @_fv("password")
    @classmethod
    def _check_password(cls, v):
        return _strong(v)


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    email: EmailStr | None = None
    department: str | None = Field(default=None, min_length=2, max_length=120)
    remote_id: str | None = Field(default=None, max_length=64)
    remote_password: str | None = Field(default=None, max_length=64)  # "" removes the saved one
    current_password: str | None = None
    new_password: str | None = Field(default=None, min_length=8, max_length=72)

    @_fv("new_password")
    @classmethod
    def _check_new_password(cls, v):
        return _strong(v)

    @_fv("remote_id")
    @classmethod
    def _check_remote_id(cls, v):
        return _remote_id(v)

    @_fv("remote_password")
    @classmethod
    def _check_remote_password(cls, v):
        return _remote_pw(v)


class ProfileResult(BaseModel):
    user: "UserOut"
    access_token: str | None = None
    message: str


class UserEdit(BaseModel):
    """Admin edits a person's details directly (takes effect immediately)."""

    name: str | None = Field(default=None, min_length=2, max_length=120)
    username: str | None = Field(default=None, max_length=40)
    email: EmailStr | None = None
    department: str | None = Field(default=None, min_length=2, max_length=120)


class UserBrief(ORM):
    id: int
    name: str
    email: str


class UserOut(ORM):
    id: int
    name: str
    username: str | None = None
    email: str
    department: str
    role: Role
    account_status: AccountStatus
    availability: Availability
    sub_types: list[str]
    remote_id: str | None = None
    has_remote_password: bool = False  # the password itself is never sent back
    is_hall_manager: bool = False
    is_asset_manager: bool = False
    is_support: bool = False  # a HOD who is also a support member (plain "support" users don't need this)
    can_post_notices: bool = False  # support member (plain, or Department-Support-HOD) allowed to post system notices
    can_view_asset_details: bool = False
    can_create_assets: bool = False
    can_create_amc: bool = False
    amc_category: list[str] = []
    can_create_license: bool = False
    can_create_vendor: bool = False
    can_view_asset_history: bool = False
    can_view_asset_repairs: bool = False
    create_asset_groups: list[str] = []
    can_view_all_tickets: bool = False
    can_view_amc_dashboard: bool = False
    can_view_license_dashboard: bool = False
    can_view_my_assets: bool = False
    can_assign_assets: bool = False
    can_revoke_assets: bool = False
    created_at: datetime

    @field_validator("create_asset_groups", mode="before")
    @classmethod
    def _parse_groups(cls, v):
        if v is None or v == "":
            return []
        if isinstance(v, list):
            return v
        try:
            import json as _json
            return _json.loads(v)
        except Exception:
            return []

    @field_validator("amc_category", mode="before")
    @classmethod
    def _parse_amc_category(cls, v):
        if v is None or v == "":
            return []
        if isinstance(v, list):
            return v
        try:
            import json as _json
            return _json.loads(v)
        except Exception:
            return []

    @field_validator(
        "is_hall_manager", "is_asset_manager", "is_support", "can_post_notices", "can_view_asset_details", "can_create_assets",
        "can_create_amc", "can_create_license", "can_create_vendor", "can_view_asset_history", "can_view_asset_repairs",
        "can_view_all_tickets", "can_view_amc_dashboard", "can_view_license_dashboard", "can_view_my_assets", "can_assign_assets", "can_revoke_assets",
        mode="before",
    )
    @classmethod
    def _none_is_false(cls, v):
        return bool(v)


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class RefreshOut(BaseModel):
    access_token: str
    token_type: str = "bearer"


class MessageOut(BaseModel):
    message: str


# ---------------------------------------------------------------- Admin: support accounts
class SupportCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    username: str | None = Field(default=None, max_length=40)
    email: EmailStr
    department: str = Field(default="IT", min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=72)
    sub_types: list[str] = Field(min_length=1)
    can_post_notices: bool = False

    @_fv("password")
    @classmethod
    def _check_password(cls, v):
        return _strong(v)


class SupportUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")  # roles are changed only through /users/{id}/role

    sub_types: list[str] | None = None
    availability: Availability | None = None
    can_post_notices: bool | None = None


class PasswordReset(BaseModel):
    new_password: str = Field(min_length=8, max_length=72)

    @_fv("new_password")
    @classmethod
    def _check_new_password(cls, v):
        return _strong(v)


class HallManagerIn(BaseModel):
    enabled: bool


class HodSupportIn(BaseModel):
    """Makes a HOD also a support member (or removes it). sub_types is required when enabling."""

    enabled: bool
    sub_types: list[str] = []
    can_post_notices: bool = False

    @model_validator(mode="after")
    def check(self):
        if self.enabled and not self.sub_types:
            raise ValueError("Choose at least one category for the support member")
        return self


class AssetManagerIn(BaseModel):
    enabled: bool


class RoleChange(BaseModel):
    """Admin changes a person between User and Support. Support needs at least one category (sub-type)."""

    role: Role
    sub_types: list[str] = []
    can_post_notices: bool = False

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
    username: str | None = None
    email: str
    department: str
    sub_types: list[str]
    availability: Availability
    open_tickets: int
    can_post_notices: bool = False


# ---------------------------------------------------------------- Tickets
class CommentIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class TicketEmailIn(BaseModel):
    message: str = Field(min_length=1, max_length=4000)


class CommentOut(ORM):
    id: int
    author_id: int
    author_name: str
    text: str
    created_at: datetime


class AttachmentOut(ORM):
    id: int
    filename: str
    content_type: str
    size: int
    note: str | None = None
    uploaded_by_id: int
    uploaded_by_name: str
    created_at: datetime


class HistoryOut(ORM):
    id: int
    status: str
    changed_by_name: str
    note: str | None = None
    created_at: datetime
    is_hod_action: bool = False


class ReassignmentOut(ORM):
    from_user_name: str | None
    to_user_name: str
    by_user_name: str
    created_at: datetime


class StatusUpdate(BaseModel):
    status: TicketStatus
    # How it was solved - captured when closing, and reused as a suggestion for similar future tickets
    resolution: str | None = Field(default=None, max_length=4000)


class SuggestIn(BaseModel):
    """What the raise-a-ticket form sends while the person is still typing."""
    title: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=10000)
    category: str | None = Field(default=None, max_length=40)


class SimilarSolutionOut(BaseModel):
    """A solved ticket offered as a suggestion. Deliberately carries NO requester name, department,
    device or description - only the issue's title and the written solution - so one person's ticket
    never exposes who they are to the next person who hits the same problem."""
    ticket_id: int
    code: str
    title: str
    category: str
    solution: str
    source: str                     # 'resolution' (written on purpose) | 'comment' (taken from the thread)
    resolved_by_name: str | None = None
    closed_at: datetime | None = None
    resolution_days: int | None = None
    score: float                    # 0..1 similarity
    matched_terms: list[str] = []   # why it matched - builds trust in the suggestion
    attachments: list[AttachmentOut] = []  # files attached by support when closing


class PriorityUpdate(BaseModel):
    priority: Priority


class TargetDateUpdate(BaseModel):
    target_date: date | None = None


class ReassignIn(BaseModel):
    to_user_id: int


class UserLookup(ORM):
    """Minimal person info for pickers (e.g. "raise this ticket for someone else")."""

    id: int
    name: str
    username: str | None = None
    department: str
    role: Role


class TicketListItem(ORM):
    id: int
    code: str
    title: str
    category: str
    priority: str
    status: str
    raised_by_id: int
    raised_by_name: str
    department: str
    created_by_name: str | None = None  # set when support/admin raised it for someone else
    target_date: date | None = None
    assigned_to: UserBrief | None = None
    is_archived: bool
    created_at: datetime
    closed_at: datetime | None = None


class TicketOut(TicketListItem):
    description: str
    device_type: str | None = None
    client_ip: str | None = None
    computer_name: str | None = None
    os_username: str | None = None
    raised_by: UserBrief
    image_url: str | None = None
    resolution: str | None = None
    resolved_by_name: str | None = None
    approval_note: str | None = None
    comments: list[CommentOut] = []
    attachments: list[AttachmentOut] = []
    history: list[HistoryOut] = []
    reassignments: list[ReassignmentOut] = []
    updated_at: datetime


class TicketPage(BaseModel):
    total: int
    items: list[TicketListItem]


# ---------------------------------------------------------------- Dashboard
class CategoryStat(BaseModel):
    category: str
    open: int
    in_progress: int
    closed: int
    total: int


class PersonBrief(BaseModel):
    id: int
    name: str
    role: str
    department: str


class PersonStats(BaseModel):
    """One person's tickets: the ones they raised and (for support) the ones assigned to them."""

    person: PersonBrief
    raised: "Counters"
    assigned: "Counters"


class DepartmentPeople(BaseModel):
    """For a HOD's 'Tickets by person' panel: their department's support team (if any), and everyone else
    in the department."""

    team: list[PersonBrief]
    members: list[PersonBrief]


class MyDashboard(BaseModel):
    counters: "Counters"
    by_category: list[CategoryStat]


class Counters(BaseModel):
    open: int
    in_progress: int
    closed: int
    pending_approval: int = 0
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
    sub_types: list[str]
    availability: Availability
    open_tickets: int
    tickets: list[AssignmentTicket]


class TimelinePoint(BaseModel):
    period: date
    opened: int
    closed: int


class OverduePoint(BaseModel):
    """How many tickets were overdue (target date passed, still not closed) as of the end of this period,
    split by priority. Reconstructed from each ticket's status history, not a stored daily snapshot."""

    period: date
    critical: int
    high: int
    medium: int
    low: int
    total: int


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
    remote_id: str | None = Field(default=None, min_length=3, max_length=64, description="User's tool ID (not needed for Quick Assist)")
    one_time_password: str | None = Field(default=None, max_length=64)
    use_saved_password: bool = False  # use the password saved in the profile
    save_to_profile: bool = False  # also keep this ID + password in the profile for next time

    @_fv("remote_id")
    @classmethod
    def _check_remote_id(cls, v):
        return _remote_id(v)

    @_fv("one_time_password")
    @classmethod
    def _check_one_time_password(cls, v):
        return _remote_pw(v)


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
    ended_by_name: str | None = None
    has_share_code: bool = False  # Quick Assist: support has entered the security code


class RemoteStartIn(BaseModel):
    tool: str | None = None  # rustdesk | quickassist; empty = the admin's default


class ShareCodeIn(BaseModel):
    code: str = Field(min_length=4, max_length=16)

    @_fv("code")
    @classmethod
    def _check_code(cls, v):
        import re as _re

        v = "".join(v.split()).upper()
        if not _re.fullmatch(r"[A-Z0-9]{4,12}", v):
            raise ValueError("The Quick Assist code is letters and digits only (usually 6)")
        return v


class RemoteConnectionOut(RemoteSessionOut):
    """Returned to support only after the user has consented."""
    share_code: str | None = None  # Quick Assist: shown to the user after consent, and to support

    remote_id: str | None = None
    one_time_password: str | None = None


class RemoteSessionAdminOut(RemoteSessionOut):
    """One row of the admin-wide 'Active remote sessions' list - adds which ticket it's on, so a session
    that was started and never ended can be found without opening every ticket one by one. Never carries
    connection secrets (remote_id/password) - those still require the per-ticket consent flow."""

    ticket_code: str
    ticket_title: str


ProfileResult.model_rebuild()  # resolves forward ref to UserOut


# ---------------------------------------------------------------- Categories
class CategoryIn(BaseModel):
    name: str = Field(min_length=2, max_length=40)
    department: str = Field(min_length=1, max_length=120)  # which team's queue this category routes to
    default_resolution_days: int | None = Field(default=None, ge=1, le=365)


class CategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=40)
    department: str | None = Field(default=None, min_length=1, max_length=120)
    is_active: bool | None = None
    requires_approval: bool | None = None
    default_resolution_days: int | None = Field(default=None, ge=1, le=365)


class CategoryOut(BaseModel):
    id: int
    name: str
    department: str = "IT"
    is_active: bool
    requires_approval: bool = False
    default_resolution_days: int | None = None
    open_ticket_count: int = 0  # tickets not archived (admin view only)
    support_count: int = 0  # support members handling it (admin view only)


ASSET_SPEC_KINDS = (
    "os", "processor", "ram_type", "storage", "graphics",
    "motherboard", "panel_type",
)


ASSET_BRAND_CATEGORIES = ("it", "non_it", "all")


class AssetBrandOptionIn(BaseModel):
    asset_category: str
    value: str = Field(min_length=1, max_length=120)

    @field_validator("asset_category")
    @classmethod
    def _validate_cat(cls, v: str) -> str:
        if v not in ASSET_BRAND_CATEGORIES:
            raise ValueError(f"asset_category must be one of {', '.join(ASSET_BRAND_CATEGORIES)}")
        return v


class AssetBrandOptionUpdate(BaseModel):
    value: str | None = Field(default=None, min_length=1, max_length=120)
    is_active: bool | None = None


class AssetBrandOptionOut(BaseModel):
    id: int
    asset_category: str
    value: str
    is_active: bool

    model_config = ConfigDict(from_attributes=True)


class AssetSpecOptionIn(BaseModel):
    kind: str
    value: str = Field(min_length=1, max_length=120)

    @field_validator("kind")
    @classmethod
    def _valid_kind(cls, v: str) -> str:
        if v not in ASSET_SPEC_KINDS:
            raise ValueError(f"kind must be one of {', '.join(ASSET_SPEC_KINDS)}")
        return v


class AssetSpecOptionUpdate(BaseModel):
    value: str | None = Field(default=None, min_length=1, max_length=120)
    is_active: bool | None = None


class AssetSpecOptionOut(BaseModel):
    id: int
    kind: str
    value: str
    is_active: bool


class ApprovalAction(BaseModel):
    note: str | None = Field(default=None, max_length=500)


# ---------------------------------------------------------------- Departments
class DepartmentIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)


class DepartmentUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    is_active: bool | None = None


class DepartmentOut(BaseModel):
    id: int
    name: str
    is_active: bool
    user_count: int = 0  # people in it (admin view only)


PersonStats.model_rebuild()
MyDashboard.model_rebuild()


# ---------------------------------------------------------------- AMC / IT Assets (standalone module)
class VendorIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    sap_code: str = Field(min_length=1, max_length=60)
    vendor_type: VendorType = VendorType.supplier
    services: list[str] = []  # tags, e.g. ["AC", "Printer"]
    contact_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=30)
    email: EmailStr | None = None
    alt_contact_name: str | None = Field(default=None, max_length=120)
    alt_phone: str | None = Field(default=None, max_length=30)
    address: str | None = Field(default=None, max_length=300)
    gstin: str | None = Field(default=None, max_length=20)
    pan: str | None = Field(default=None, max_length=15)
    payment_terms: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=2000)
    status: VendorStatus | None = None

    @field_validator("sap_code")
    @classmethod
    def _sap_code_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("SAP code is required")
        return v.strip()


class VendorUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    sap_code: str | None = Field(default=None, max_length=60)
    vendor_type: VendorType | None = None
    services: list[str] | None = None
    contact_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=30)
    email: EmailStr | None = None
    alt_contact_name: str | None = Field(default=None, max_length=120)
    alt_phone: str | None = Field(default=None, max_length=30)
    address: str | None = Field(default=None, max_length=300)
    gstin: str | None = Field(default=None, max_length=20)
    pan: str | None = Field(default=None, max_length=15)
    payment_terms: str | None = Field(default=None, max_length=80)
    status: VendorStatus | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("sap_code")
    @classmethod
    def _sap_code_not_blank(cls, v: str | None) -> str | None:
        if v is not None and not v.strip():
            raise ValueError("SAP code is required")
        return v.strip() if v is not None else v


class VendorBrief(BaseModel):
    id: int
    code: str
    name: str
    sap_code: str | None = None


class VendorOut(BaseModel):
    id: int
    code: str
    name: str
    sap_code: str | None = None
    vendor_type: str
    services: list[str]
    contact_name: str | None = None
    phone: str | None = None
    email: str | None = None
    alt_contact_name: str | None = None
    alt_phone: str | None = None
    address: str | None = None
    gstin: str | None = None
    pan: str | None = None
    payment_terms: str | None = None
    status: str
    notes: str | None = None
    created_at: datetime
    linked_asset_count: int = 0
    active_amc_count: int = 0


class VendorHistoryOut(BaseModel):
    id: int
    event: str
    by_user_name: str
    created_at: datetime


class VendorDetail(VendorOut):
    history: list[VendorHistoryOut] = []


class AssetIn(BaseModel):
    type: str = Field(min_length=2, max_length=60)
    brand: str | None = Field(default=None, max_length=80)
    model: str | None = Field(default=None, max_length=80)
    serial_number: str | None = Field(default=None, max_length=120)
    sap_product_code: str = Field(min_length=1, max_length=60)
    purchase_date: date | None = None
    purchase_cost: float | None = Field(default=None, ge=0)
    invoice_no: str | None = Field(default=None, max_length=80)
    vendor_id: int | None = None
    warranty_start: date | None = None
    warranty_end: date | None = None
    warranty_reminder_days: str | None = Field(default=None, max_length=100)
    warranty_reminder_emails: str | None = Field(default=None, max_length=500)
    status: AssetStatus = AssetStatus.in_store
    assigned_to_id: int | None = None
    department: str | None = Field(default=None, max_length=120)
    location: str | None = Field(default=None, max_length=160)
    specs: str | None = Field(default=None, max_length=2000)
    os_name: str | None = Field(default=None, max_length=80)
    license_key: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("sap_product_code")
    @classmethod
    def _sap_code_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("SAP product code is required")
        return v.strip()


class WarrantyReminderUpdate(BaseModel):
    """PATCH /assets/{id}/warranty-reminder — set the reminder schedule for a single asset."""
    reminder_days: str | None = Field(default=None, max_length=100,
        description="Comma-separated days before warranty_end, e.g. '60,30,7'. Null/empty to disable.")
    reminder_emails: str | None = Field(default=None, max_length=500,
        description="Comma-separated extra email addresses. Null/empty to clear.")

    @field_validator("reminder_days")
    @classmethod
    def _validate_days(cls, v: str | None) -> str | None:
        if not v:
            return None
        parts = [p.strip() for p in v.split(",") if p.strip()]
        for p in parts:
            if not p.lstrip("-").isdigit():
                raise ValueError(f"'{p}' is not a valid integer")
        return ",".join(parts)

    @field_validator("reminder_emails")
    @classmethod
    def _validate_emails(cls, v: str | None) -> str | None:
        if not v:
            return None
        return ",".join(e.strip() for e in v.split(",") if e.strip())


class AssetUpdate(BaseModel):
    type: str | None = Field(default=None, min_length=2, max_length=60)
    brand: str | None = Field(default=None, max_length=80)
    model: str | None = Field(default=None, max_length=80)
    serial_number: str | None = Field(default=None, max_length=120)
    sap_product_code: str | None = Field(default=None, max_length=60)
    purchase_date: date | None = None
    purchase_cost: float | None = Field(default=None, ge=0)
    invoice_no: str | None = Field(default=None, max_length=80)
    vendor_id: int | None = None
    warranty_start: date | None = None
    warranty_end: date | None = None
    department: str | None = Field(default=None, max_length=120)
    location: str | None = Field(default=None, max_length=160)
    specs: str | None = Field(default=None, max_length=2000)
    os_name: str | None = Field(default=None, max_length=80)
    license_key: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("sap_product_code")
    @classmethod
    def _sap_code_not_blank(cls, v: str | None) -> str | None:
        if v is not None and not v.strip():
            raise ValueError("SAP product code is required")
        return v.strip() if v is not None else v


class AssetAssign(BaseModel):
    assigned_to_id: int | None = None  # null to unassign (back to the pool)
    department: str | None = Field(default=None, max_length=120)
    location: str | None = Field(default=None, max_length=160)


class AssetStatusUpdate(BaseModel):
    status: AssetStatus


class AssetHistoryOut(BaseModel):
    id: int
    event: str
    by_user_name: str
    created_at: datetime


class AssetRepairOut(ORM):
    id: int
    asset_id: int
    repair_type: str
    date: date
    description: str
    done_by: str | None = None
    cost: float | None = None
    status: str
    next_due: date | None = None
    notes: str | None = None
    created_at: datetime
    created_by_id: int
    created_by_name: str


class AssetRepairIn(BaseModel):
    repair_type: str = "repair"
    date: date
    description: str = Field(min_length=2, max_length=500)
    done_by: str | None = Field(default=None, max_length=120)
    cost: float | None = None
    status: str = "completed"
    next_due: date | None = None
    notes: str | None = Field(default=None, max_length=1000)


class AssetBrief(BaseModel):
    """Light reference to an asset - used where a full AssetOut would be overkill (AMC contract's asset picker)."""

    id: int
    tag: str
    type: str
    brand: str | None = None
    model: str | None = None
    sap_product_code: str | None = None


class AMCContractBrief(BaseModel):
    """Light reference to an AMC contract - shown wherever an asset needs to show what covers it
    (its own detail page, and the Assets list/delete-confirm, which need it without a separate fetch)."""

    id: int
    code: str
    title: str
    contract_type: str | None = None
    end_date: date
    status: str
    is_expired: bool
    is_expiring_soon: bool


class AssetOut(BaseModel):
    id: int
    tag: str
    type: str
    category: str | None = None    # "it" | "non_it"
    asset_class: str | None = None # "major" | "minor"
    asset_group: str | None = None # "it_major" | "it_minor" | "office_equipment" | "non_it_machine"
    brand: str | None = None
    model: str | None = None
    serial_number: str | None = None
    sap_product_code: str | None = None
    purchase_date: date | None = None
    purchase_cost: float | None = None
    invoice_no: str | None = None
    vendor: VendorBrief | None = None
    warranty_start: date | None = None
    warranty_end: date | None = None
    status: str
    assigned_to: UserBrief | None = None
    assigned_to_department: str | None = None  # the assignee's OWN department - who is actually using it,
    # which can differ from `department` below on data that predates the department-follows-assignee sync
    department: str | None = None  # where it currently sits
    owner_department: str | None = None  # where it belongs; None on assets predating this field - treat as == department
    location: str | None = None
    assigned_date: date | None = None
    specs: str | None = None
    os_name: str | None = None
    license_key: str | None = None
    notes: str | None = None
    is_archived: bool
    created_at: datetime
    amc_contracts: list[AMCContractBrief] = []
    warranty_reminder_days: str | None = None
    warranty_reminder_emails: str | None = None
    warranty_reminder_sent_days: str | None = None


class MyAssetAmcOut(BaseModel):
    """One row of 'what covers my own asset' - used on the regular user / support dashboard's Assets tab,
    so a person can see at a glance when the AMC on something assigned to them runs out."""

    asset_id: int
    asset_tag: str
    asset_type: str
    amc_id: int
    amc_code: str
    title: str
    sap_code: str | None = None
    end_date: date
    status: str
    is_expired: bool
    is_expiring_soon: bool


class AssetAttachmentOut(BaseModel):
    id: int
    filename: str
    content_type: str
    size: int
    uploaded_by_name: str
    created_at: datetime


class AssetLicenseOut(BaseModel):
    """A license currently assigned to this asset — shown on the asset detail page."""
    license_id: int
    license_code: str
    license_name: str
    publisher: str | None = None
    license_type: str
    scope: str
    assigned_at: datetime
    assigned_by_name: str


class AssetDetail(AssetOut):
    history: list[AssetHistoryOut] = []
    attachments: list[AssetAttachmentOut] = []
    licenses: list[AssetLicenseOut] = []
    repairs: list[AssetRepairOut] = []


class AssetPage(BaseModel):
    total: int
    items: list[AssetOut]


class AssetStatusCount(BaseModel):
    status: str
    count: int


class AssetTypeCount(BaseModel):
    type: str
    count: int


class VendorTypeCount(BaseModel):
    type: str
    count: int


class AMCRenewalMonthPoint(BaseModel):
    """One point on the "AMC renewals due" bar chart: how many active, not-yet-expired contracts end
    in that calendar month (YYYY-MM)."""

    period: str
    count: int


class AMCServiceVisitIn(BaseModel):
    visit_date: date
    technician: str | None = Field(default=None, max_length=120)
    work_done: str = Field(min_length=2, max_length=4000)


class AMCServiceVisitOut(BaseModel):
    id: int
    visit_date: date
    technician: str | None = None
    work_done: str
    logged_by_name: str
    created_at: datetime


class AMCContractAttachmentOut(BaseModel):
    id: int
    filename: str
    content_type: str
    size: int
    uploaded_by_name: str
    created_at: datetime


class AMCContractHistoryOut(BaseModel):
    id: int
    event: str
    by_user_name: str
    created_at: datetime


class AMCContractIn(BaseModel):
    vendor_id: int
    title: str | None = Field(default=None, min_length=2, max_length=160)
    contract_no: str | None = Field(default=None, max_length=80)
    sap_code: str | None = Field(default=None, max_length=60)
    asset_ids: list[int] = []  # which assets this contract covers
    contract_type: str | None = Field(default=None, max_length=60)
    start_date: date
    end_date: date
    renewal_date: date | None = None
    annual_cost: float | None = Field(default=None, ge=0)
    payment_terms: str | None = Field(default=None, max_length=80)
    visits_included: int | None = Field(default=None, ge=0)
    reminder_days: str | None = Field(default=None, max_length=100)
    reminder_emails: str = Field(..., min_length=3, max_length=500)  # comma-separated; required so reminders always have somewhere to go
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("reminder_emails")
    @classmethod
    def _valid_reminder_emails(cls, v: str) -> str:
        parts = [p.strip() for p in v.split(",") if p.strip()]
        if not parts:
            raise ValueError("At least one reminder email is required")
        bad = [p for p in parts if not _re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", p)]
        if bad:
            raise ValueError(f"Not a valid email address: {', '.join(bad)}")
        return ", ".join(parts)

    @model_validator(mode="after")
    def _dates(self):
        if self.end_date <= self.start_date:
            raise ValueError("End date must be after the start date")
        return self

    @field_validator("sap_code")
    @classmethod
    def _sap_code_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("SAP code is required")
        return v.strip()


class AMCContractUpdate(BaseModel):
    vendor_id: int | None = None
    title: str | None = Field(default=None, min_length=2, max_length=160)
    contract_no: str | None = Field(default=None, max_length=80)
    sap_code: str | None = Field(default=None, max_length=60)
    asset_ids: list[int] | None = None
    contract_type: str | None = Field(default=None, max_length=60)
    start_date: date | None = None
    end_date: date | None = None
    renewal_date: date | None = None
    annual_cost: float | None = Field(default=None, ge=0)
    payment_terms: str | None = Field(default=None, max_length=80)
    visits_included: int | None = Field(default=None, ge=0)
    reminder_days: str | None = Field(default=None, max_length=100)
    reminder_emails: str | None = Field(default=None, min_length=3, max_length=500)
    status: AMCContractStatus | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("reminder_emails")
    @classmethod
    def _valid_reminder_emails(cls, v: str | None) -> str | None:
        if v is None:
            return v
        parts = [p.strip() for p in v.split(",") if p.strip()]
        if not parts:
            raise ValueError("At least one reminder email is required")
        bad = [p for p in parts if not _re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", p)]
        if bad:
            raise ValueError(f"Not a valid email address: {', '.join(bad)}")
        return ", ".join(parts)

    @field_validator("sap_code")
    @classmethod
    def _sap_code_not_blank(cls, v: str | None) -> str | None:
        if v is not None and not v.strip():
            raise ValueError("SAP code is required")
        return v.strip() if v is not None else v


class AMCRenewIn(BaseModel):
    start_date: date
    end_date: date
    annual_cost: float | None = Field(default=None, ge=0)
    visits_included: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _dates(self):
        if self.end_date <= self.start_date:
            raise ValueError("End date must be after the start date")
        return self


class AMCContractOut(BaseModel):
    id: int
    code: str
    vendor: VendorBrief
    title: str
    contract_no: str | None = None
    sap_code: str | None = None
    assets: list[AssetBrief] = []
    contract_type: str | None = None
    start_date: date
    end_date: date
    renewal_date: date | None = None
    annual_cost: float | None = None
    payment_terms: str | None = None
    visits_included: int | None = None
    reminder_days: str | None = None
    reminder_emails: str | None = None
    status: str
    renewed_from_id: int | None = None
    notes: str | None = None
    created_at: datetime
    # computed, not stored - the same "work it out live" approach as a ticket's overdue days
    days_to_expiry: int
    is_expiring_soon: bool
    is_expired: bool


class AMCContractDetail(AMCContractOut):
    visits: list[AMCServiceVisitOut] = []
    attachments: list[AMCContractAttachmentOut] = []
    history: list[AMCContractHistoryOut] = []


class AMCContractPage(BaseModel):
    total: int
    items: list[AMCContractOut]


class BookingPage(BaseModel):
    total: int
    items: list[BookingOut]


class UserAssetSummary(BaseModel):
    """One row of the admin 'Users x Assets/AMC' overview table - a person plus how much IT-asset-module
    data points at them, so coverage can be audited person by person instead of filtering the separate
    Assets and AMC lists one person at a time."""

    id: int
    name: str
    email: str
    department: str
    role: str
    asset_count: int
    amc_count: int  # distinct AMC contracts covering at least one asset assigned to this person


class UserAssetOverview(BaseModel):
    """Drill-down behind one row of the table above: this person's actual assigned assets, and every AMC
    contract covering any of them."""

    id: int
    name: str
    email: str
    department: str
    role: str
    assets: list[AssetOut] = []
    amc_contracts: list[AMCContractOut] = []


class AMCActivityItem(BaseModel):
    """One row of the dashboard's "Recent AMC Activity" feed - a history entry plus which contract it's on."""

    id: int
    contract_id: int
    contract_code: str
    contract_title: str
    event: str
    by_user_name: str
    created_at: datetime


class AssetDashboardOut(BaseModel):
    """Admin-only summary: everyone's assets, not scoped to one department."""

    total_assets: int
    by_status: list[AssetStatusCount]
    by_type: list[AssetTypeCount]
    amc_expiring_count: int
    amc_expiring: list[AMCContractOut]

    # AMC dashboard tab (shown alongside the ticket dashboard under /admin)
    total_vendors: int = 0
    total_amc: int = 0
    pending_amc: int = 0
    expired_amc: int = 0
    inactive_amc: int = 0
    amc_expiring_15_count: int = 0
    amc_expiring_15: list[AMCContractOut] = []
    recent_amc_activity: list[AMCActivityItem] = []

    # Chart data for the AMC dashboard tab
    healthy_amc: int = 0  # active-status contracts more than 30 days from expiry
    expiring_soon_amc: int = 0  # active-status contracts expiring within 30 days (subset of healthy/expired split)
    vendor_by_type: list[VendorTypeCount] = []
    amc_renewals_by_month: list[AMCRenewalMonthPoint] = []


# ---------------------------------------------------------------- Software Licenses
class LicenseKeyOut(ORM):
    id: int
    license_id: int
    label: str | None = None
    key_type: str | None = None
    is_assigned: bool
    assigned_to: str | None = None   # display name: user name or asset tag
    assignment_id: int | None = None
    created_at: datetime
    created_by_name: str


class LicenseKeyBulkIn(BaseModel):
    keys: list[str] = Field(min_length=1, max_length=200)
    key_type: str | None = Field(default=None, max_length=60)
    label_prefix: str | None = Field(default=None, max_length=80)


class LicenseAssignmentOut(ORM):
    id: int
    license_id: int
    user_id: int | None = None
    user_name: str | None = None
    user_department: str | None = None
    asset_id: int | None = None
    asset_tag: str | None = None
    asset_type: str | None = None
    has_seat_key: bool = False
    notes: str | None = None
    also_used_by: list[dict] = []    # [{id, name}] – secondary users sharing this seat
    also_on_devices: list[dict] = [] # [{id, tag, type}] – additional devices sharing this seat
    assigned_at: datetime
    assigned_by_name: str
    revoked_at: datetime | None = None
    revoked_by_name: str | None = None
    pool_key_id: int | None = None   # LicenseKey.id auto-assigned from pool, if any


class LicenseHistoryOut(ORM):
    id: int
    event: str
    by_user_name: str
    created_at: datetime


class LicenseOut(ORM):
    id: int
    code: str
    name: str
    publisher: str
    license_type: str
    scope: str
    version: str | None = None
    total_seats: int
    assigned_seats: int
    available_seats: int
    vendor_id: int | None = None
    vendor_name: str | None = None
    cost_per_seat: float | None = None
    total_cost: float | None = None
    purchase_date: date | None = None
    start_date: date | None = None
    expiry_date: date | None = None
    auto_renew: bool = False
    invoice_no: str | None = None
    sap_code: str | None = None
    department: str | None = None
    has_license_key: bool = False
    reminder_days: str | None = None
    reminder_emails: str | None = None
    status: str
    description: str | None = None
    notes: str | None = None
    created_at: datetime
    days_to_expiry: int | None = None
    is_expired: bool = False
    is_expiring_soon: bool = False


class LicenseDetail(LicenseOut):
    active_assignments: list[LicenseAssignmentOut] = []
    all_assignments: list[LicenseAssignmentOut] = []
    history: list[LicenseHistoryOut] = []
    key_pool: list[LicenseKeyOut] = []
    key_pool_total: int = 0
    key_pool_available: int = 0


class LicensePage(ORM):
    total: int
    items: list[LicenseOut]


class LicenseIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    publisher: str = Field(min_length=1, max_length=80)
    license_type: LicenseType = LicenseType.perpetual
    scope: LicenseScope = LicenseScope.per_user
    version: str | None = Field(default=None, max_length=40)
    total_seats: int = Field(ge=1)
    vendor_id: int | None = None
    cost_per_seat: float | None = Field(default=None, ge=0)
    total_cost: float | None = Field(default=None, ge=0)
    purchase_date: date | None = None
    start_date: date | None = None
    expiry_date: date | None = None
    auto_renew: bool = False
    invoice_no: str | None = Field(default=None, max_length=80)
    sap_code: str | None = Field(default=None, max_length=60)
    department: str | None = Field(default=None, max_length=120)
    license_key: str | None = Field(default=None, max_length=400)  # plain text; encrypted before storage
    reminder_days: str | None = Field(default=None, max_length=100)
    reminder_emails: str | None = Field(default=None, max_length=500)
    description: str | None = Field(default=None, max_length=300)
    notes: str | None = None


class LicenseUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    publisher: str | None = Field(default=None, min_length=1, max_length=80)
    license_type: LicenseType | None = None
    scope: LicenseScope | None = None
    version: str | None = Field(default=None, max_length=40)
    total_seats: int | None = Field(default=None, ge=1)
    vendor_id: int | None = None
    cost_per_seat: float | None = Field(default=None, ge=0)
    total_cost: float | None = Field(default=None, ge=0)
    purchase_date: date | None = None
    start_date: date | None = None
    expiry_date: date | None = None
    auto_renew: bool | None = None
    invoice_no: str | None = Field(default=None, max_length=80)
    sap_code: str | None = Field(default=None, max_length=60)
    department: str | None = Field(default=None, max_length=120)
    license_key: str | None = Field(default=None, max_length=400)  # "" clears the stored key
    reminder_days: str | None = Field(default=None, max_length=100)
    reminder_emails: str | None = Field(default=None, max_length=500)
    status: LicenseStatus | None = None
    description: str | None = Field(default=None, max_length=300)
    notes: str | None = None


class LicenseAssignIn(BaseModel):
    """Assign one seat from a license pool to a user or an asset."""
    user_id: int | None = None
    asset_id: int | None = None
    seat_key: str | None = Field(default=None, max_length=400)  # per-seat key, plain; encrypted before storage
    notes: str | None = Field(default=None, max_length=300)
    also_used_by: list[int] = []     # additional user IDs sharing this seat (per_user)
    also_on_devices: list[int] = []  # additional asset IDs sharing this seat (per_device)

    @model_validator(mode="after")
    def _require_target(self):
        if not self.user_id and not self.asset_id:
            raise ValueError("Either user_id or asset_id must be provided")
        if self.user_id and self.asset_id:
            raise ValueError("Provide either user_id or asset_id, not both")
        return self


# ---------------------------------------------------------------- Global Notices
class GlobalNoticeCreate(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    message: str = Field(min_length=5, max_length=2000)
    eta: str | None = Field(default=None, max_length=200)
    severity: str = Field(default="warning", pattern="^(warning|critical|info|success)$")
    start_date: datetime | None = None
    end_date: datetime | None = None


class GlobalNoticeOut(ORM):
    id: int
    title: str
    message: str
    eta: str | None = None
    severity: str = "warning"
    start_date: datetime | None = None
    end_date: datetime | None = None
    is_active: bool
    created_at: datetime
    resolved_at: datetime | None = None
    created_by_name: str | None = None
    resolved_by_name: str | None = None

    @classmethod
    def from_model(cls, n) -> "GlobalNoticeOut":
        return cls(
            id=n.id, title=n.title, message=n.message, eta=n.eta,
            severity=n.severity or "warning",
            start_date=n.start_date, end_date=n.end_date,
            is_active=n.is_active, created_at=n.created_at, resolved_at=n.resolved_at,
            created_by_name=n.created_by.name if n.created_by else None,
            resolved_by_name=n.resolved_by.name if n.resolved_by else None,
        )

