"""
Fixed choice lists live here. Ticket categories / support sub-types are NOT fixed: the admin manages them
in the app (see routers/categories.py).
"""
from enum import Enum


class Role(str, Enum):
    user = "user"
    support = "support"
    hod = "hod"  # Head of Department: read-only view of every complaint raised in their own department
    admin = "admin"


class Priority(str, Enum):
    Low = "Low"
    Medium = "Medium"
    High = "High"
    Critical = "Critical"


class TicketStatus(str, Enum):
    Open = "Open"
    In_Progress = "In Progress"
    Pending_Approval = "Pending Approval"
    Rejected = "Rejected"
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


# ---------------------------------------------------------------- AMC / IT Assets (standalone module, not linked to tickets)
class VendorType(str, Enum):
    supplier = "supplier"          # sells/supplies assets
    amc_provider = "amc_provider"  # services AMC contracts
    both = "both"


class VendorStatus(str, Enum):
    active = "active"
    inactive = "inactive"
    blacklisted = "blacklisted"


class AssetStatus(str, Enum):
    in_use = "in_use"
    upcoming = "upcoming"        # ordered / incoming, not received yet
    in_store = "in_store"        # spare, not yet assigned
    under_repair = "under_repair"
    expired = "expired"          # end of life (was "retired")
    lost = "lost"


class AMCContractStatus(str, Enum):
    active = "active"
    cancelled = "cancelled"
    renewed = "renewed"  # superseded by a newer contract (see renewed_from_id)


# ---------------------------------------------------------------- Software Licenses
class LicenseType(str, Enum):
    perpetual = "perpetual"        # one-time purchase, never expires
    subscription = "subscription"  # recurring, has an expiry date
    volume = "volume"              # open/volume license agreement
    oem = "oem"                    # hardware-bound, non-transferable (Windows OEM)
    enterprise = "enterprise"      # enterprise agreement / multi-year EA
    trial = "trial"                # evaluation / trial period


class LicenseScope(str, Enum):
    per_user = "per_user"      # tied to a named person (M365, Claude seat)
    per_device = "per_device"  # tied to a machine (Windows OEM)


class LicenseStatus(str, Enum):
    active = "active"
    expired = "expired"
    cancelled = "cancelled"


# ---------------------------------------------------------------- Asset Groups (category / class segregation)
# Maps every asset type to its group, category ("it"/"non_it"), and asset_class ("major"/"minor").
# `full_tracking` = False means the group is an accessory — SAP code, vendor, warranty, cost are optional.
ASSET_GROUPS: dict[str, dict] = {
    "it_major": {
        "label": "IT Asset",
        "category": "it",
        "asset_class": "major",
        "types": ["Desktop", "CPU", "Laptop", "Server", "Monitor", "Printer", "Scanner",
                  "Router", "Switch", "Projector", "Phone", "Tablet", "Other"],
        "full_tracking": True,
    },
    "it_minor": {
        "label": "IT Accessory",
        "category": "it",
        "asset_class": "minor",
        "types": ["Keyboard", "Mouse", "WiFi Dongle", "Webcam", "Other"],
        "full_tracking": False,
    },
    "office_equipment": {
        "label": "Office Equipment",
        "category": "non_it",
        "asset_class": "major",
        "types": ["AC", "UPS", "Other"],
        "full_tracking": True,
    },
    "non_it_machine": {
        "label": "Foundry Machines",
        "category": "non_it",
        "asset_class": "major",
        "types": ["HDPC Machine", "LPDC Machine", "GDC", "VMC", "HMC", "Other"],
        "full_tracking": True,
    },
}

# Reverse lookup: type string → (group_key, category, asset_class)
# When a type appears in multiple groups (e.g. "Other"), the first match wins.
_TYPE_TO_GROUP: dict[str, tuple[str, str, str]] = {}
for _gk, _gv in ASSET_GROUPS.items():
    for _t in _gv["types"]:
        if _t not in _TYPE_TO_GROUP:
            _TYPE_TO_GROUP[_t] = (_gk, _gv["category"], _gv["asset_class"])


def asset_group_for_type(asset_type: str) -> tuple[str | None, str | None, str | None]:
    """Return (group_key, category, asset_class) for a given asset type, or (None, None, None) if unknown."""
    hit = _TYPE_TO_GROUP.get(asset_type)
    return hit if hit else (None, None, None)
