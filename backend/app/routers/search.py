import re

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, aliased

from app.brand import AMC_NUMBER_START, ASSET_NUMBER_START, TICKET_NUMBER_START, amc_code, asset_tag, vendor_code
from app.database import get_db
from app.deps import get_current_user, is_asset_staff, is_support_staff
from app.models import AMCContract, Asset, Ticket, User, Vendor

router = APIRouter(prefix="/api/search", tags=["Search"])


class TicketHit(BaseModel):
    id: int
    code: str
    title: str
    category: str
    priority: str
    status: str
    raised_by_name: str
    department: str
    assigned_to_name: str | None = None


class UserHit(BaseModel):
    id: int
    name: str
    username: str
    department: str
    role: str


class AssetHit(BaseModel):
    id: int
    tag: str
    type: str
    brand: str | None = None
    model: str | None = None
    status: str


class AmcHit(BaseModel):
    id: int
    code: str
    title: str
    vendor_name: str
    status: str
    end_date: str


class VendorHit(BaseModel):
    id: int
    code: str
    name: str
    sap_code: str | None = None


class SearchOut(BaseModel):
    tickets: list[TicketHit]
    users: list[UserHit]
    assets: list[AssetHit] = []
    amc: list[AmcHit] = []
    vendors: list[VendorHit] = []


def _digits_after(prefix: str, q: str) -> str:
    """Strips a leading tag-style prefix (case-insensitive, optional space/dash) so "AST-1002" or
    "ast 1002" both reduce to "1002" - mirrors how the ticket-number search below reads "AF-1001"."""
    return re.sub(rf"^(?:af[\s-]*)?{prefix}[\s-]*", "", q.strip(), flags=re.I)


@router.get("", response_model=SearchOut)
def global_search(q: str = Query("", max_length=100), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """
    One search box for everyone. Finds tickets by number (1001 / AF-1001), title, category, priority, status,
    who raised it, its department or who it is assigned to. People only ever get tickets they may open:
    users their own, support their own and assigned ones, HOD their own department's, admins all. Admins also
    get matching people.
    """
    q = q.strip()
    if not q:
        return SearchOut(tickets=[], users=[])
    assignee = aliased(User)
    stmt = select(Ticket).outerjoin(assignee, assignee.id == Ticket.assigned_to_id).where(Ticket.is_archived.is_(False))
    if user.role == "user":
        stmt = stmt.where(Ticket.raised_by_id == user.id)
    elif user.role == "support":
        stmt = stmt.where(or_(Ticket.raised_by_id == user.id, Ticket.assigned_to_id == user.id))
    elif user.role == "hod":
        dept_match = func.lower(Ticket.department) == (user.department or "").strip().lower()
        # a HOD who is also a support member can additionally find tickets assigned to them elsewhere
        stmt = stmt.where(or_(dept_match, Ticket.assigned_to_id == user.id) if is_support_staff(user) else dept_match)

    like = f"%{q}%"
    conds = [
        Ticket.title.ilike(like), Ticket.category.ilike(like), Ticket.priority.ilike(like), Ticket.status.ilike(like),
        Ticket.raised_by_name.ilike(like), Ticket.department.ilike(like), assignee.name.ilike(like),
    ]
    digits = re.sub(r"^(?:af)?[\s-]*", "", q, flags=re.I)
    if digits.isdigit():
        conds.append(Ticket.id == int(digits) - TICKET_NUMBER_START)
    rows = db.scalars(stmt.where(or_(*conds)).order_by(Ticket.id.desc()).limit(8)).unique().all()
    tickets = [
        TicketHit(
            id=t.id, code=t.code, title=t.title, category=t.category, priority=t.priority, status=t.status,
            raised_by_name=t.raised_by_name, department=t.department,
            assigned_to_name=t.assigned_to.name if t.assigned_to else None,
        )
        for t in rows
    ]
    users: list[UserHit] = []
    if user.role == "admin":
        found = db.scalars(
            select(User).where(or_(User.name.ilike(like), User.username.ilike(like), User.email.ilike(like), User.department.ilike(like)))
            .order_by(User.name).limit(5)
        ).unique().all()
        users = [UserHit(id=u.id, name=u.name, username=u.username, department=u.department, role=u.role) for u in found]

    # Assets / AMC / Vendors: someone with inventory access (admin, asset manager, or granted
    # create-assets/create-AMC) searches the whole catalog; everyone else only ever sees their own
    # assigned assets and the AMC contracts covering them - never other people's assets or vendors.
    has_asset_access = is_asset_staff(user) or user.can_create_assets or user.can_create_amc
    assets: list[AssetHit] = []
    amc: list[AmcHit] = []
    vendors: list[VendorHit] = []

    if has_asset_access:
        asset_conds = [
            Asset.type.ilike(like), Asset.brand.ilike(like), Asset.model.ilike(like),
            Asset.serial_number.ilike(like), Asset.sap_product_code.ilike(like),
            Asset.department.ilike(like), Asset.location.ilike(like),
        ]
        tag_digits = _digits_after("ast", q)
        if tag_digits.isdigit():
            asset_conds.append(Asset.id == int(tag_digits) - ASSET_NUMBER_START)
        a_rows = db.scalars(
            select(Asset).where(Asset.is_archived.is_(False)).where(or_(*asset_conds))
            .order_by(Asset.id.desc()).limit(6)
        ).unique().all()
        assets = [AssetHit(id=a.id, tag=asset_tag(a.id), type=a.type, brand=a.brand, model=a.model, status=a.status) for a in a_rows]

        amc_vendor = aliased(Vendor)
        amc_conds = [
            AMCContract.title.ilike(like), AMCContract.sap_code.ilike(like), AMCContract.contract_type.ilike(like),
            amc_vendor.name.ilike(like),
        ]
        amc_digits = _digits_after("amc", q)
        if amc_digits.isdigit():
            amc_conds.append(AMCContract.id == int(amc_digits) - AMC_NUMBER_START)
        c_rows = db.scalars(
            select(AMCContract).join(amc_vendor, amc_vendor.id == AMCContract.vendor_id).where(or_(*amc_conds))
            .order_by(AMCContract.id.desc()).limit(6)
        ).unique().all()
        amc = [
            AmcHit(id=c.id, code=amc_code(c.id), title=c.title, vendor_name=c.vendor.name, status=c.status, end_date=c.end_date.isoformat())
            for c in c_rows
        ]

        vendor_conds = [
            Vendor.name.ilike(like), Vendor.sap_code.ilike(like), Vendor.contact_name.ilike(like),
            Vendor.email.ilike(like), Vendor.phone.ilike(like),
        ]
        vendor_digits = _digits_after("vd0*", q)
        if vendor_digits.isdigit():
            vendor_conds.append(Vendor.id == int(vendor_digits))
        v_rows = db.scalars(
            select(Vendor).where(or_(*vendor_conds)).order_by(Vendor.id.desc()).limit(6)
        ).unique().all()
        vendors = [VendorHit(id=v.id, code=vendor_code(v.id), name=v.name, sap_code=v.sap_code) for v in v_rows]
    else:
        my_assets = db.scalars(
            select(Asset).where(Asset.assigned_to_id == user.id, Asset.is_archived.is_(False))
        ).unique().all()
        text = q.lower()

        def asset_matches(a: Asset) -> bool:
            if text in asset_tag(a.id).lower():
                return True
            fields = [a.type, a.brand, a.model, a.serial_number, a.sap_product_code, a.location]
            return any(f and text in f.lower() for f in fields)

        matched = [a for a in my_assets if asset_matches(a)][:6]
        assets = [AssetHit(id=a.id, tag=asset_tag(a.id), type=a.type, brand=a.brand, model=a.model, status=a.status) for a in matched]

        def amc_matches(c: AMCContract) -> bool:
            if text in amc_code(c.id).lower() or text in c.title.lower():
                return True
            return bool(c.vendor and text in c.vendor.name.lower())

        seen_amc: set[int] = set()
        for a in my_assets:
            for c in a.amc_contracts:
                if c.id in seen_amc or not amc_matches(c):
                    continue
                seen_amc.add(c.id)
                amc.append(AmcHit(id=c.id, code=amc_code(c.id), title=c.title, vendor_name=c.vendor.name, status=c.status, end_date=c.end_date.isoformat()))
        amc = amc[:6]

    return SearchOut(tickets=tickets, users=users, assets=assets, amc=amc, vendors=vendors)
