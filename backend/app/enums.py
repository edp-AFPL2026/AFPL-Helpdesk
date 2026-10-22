"""
All fixed choice lists live here.

To add a new support sub-type / ticket category (e.g. "Printer"), add it to BOTH
`SubType` and `Category` (same value). No other code changes are needed.
"""
from enum import Enum


class Role(str, Enum):
    user = "user"
    support = "support"
    admin = "admin"


class SubType(str, Enum):
    Software = "Software"
    Network = "Network"
    Hardware = "Hardware"
    Access = "Access"  # Access / Accounts
    Travel_Booking = "Travel Booking"


class Category(str, Enum):
    Software = "Software"
    Network = "Network"
    Hardware = "Hardware"
    Access = "Access"
    Travel_Booking = "Travel Booking"


class Priority(str, Enum):
    Low = "Low"
    Medium = "Medium"
    High = "High"
    Critical = "Critical"


class TicketStatus(str, Enum):
    Open = "Open"
    In_Progress = "In Progress"
    Closed = "Closed"


class AccountStatus(str, Enum):
    pending = "pending"
    approved = "approved"
    rejected = "rejected"
    deactivated = "deactivated"


class Availability(str, Enum):
    available = "available"
    on_leave = "on_leave"


class BookingStatus(str, Enum):
    pending = "pending"
    approved = "approved"
    rejected = "rejected"
    cancelled = "cancelled"


class Recurrence(str, Enum):
    none = "none"
    daily = "daily"
    weekdays = "weekdays"  # Monday to Friday
    weekly = "weekly"
    monthly = "monthly"


class HallStatus(str, Enum):
    active = "active"
    inactive = "inactive"


class RemoteStatus(str, Enum):
    requested = "requested"
    consented = "consented"
    declined = "declined"
    ended = "ended"


class Granularity(str, Enum):
    day = "day"
    week = "week"
    month = "month"
