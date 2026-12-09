"""
Software License Pool management.

Each License record is a pool of N seats for one product (e.g. 50 Microsoft 365 seats).
Seats are assigned to a User or an Asset; revoked seats stay as history so there is a
full audit trail of who held a seat and for how long.
"""
import csv
import io
import json
import re
from datetime import date, datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.brand import asset_tag, license_code
from app.database import get_db
from app.deps import get_current_user, require_asset_manager, require_license_creator
from app.models import Asset, License, LicenseAssignment, LicenseHistory, LicenseKey, User, Vendor
from app.schemas import (
    LicenseAssignIn, LicenseAssignmentOut, LicenseDetail,
    LicenseHistoryOut, LicenseIn, LicenseKeyBulkIn, LicenseKeyOut,
    LicenseOut, LicensePage, LicenseUpdate,
)
from app.services import email as mail, notifications
from app.services.license_import import build_template as build_license_template, import_licenses
from app.services.secrets_box import decrypt, encrypt

router = APIRouter(prefix="/api/licenses", tags=["Licenses"])

EXPIRY_WARNING_DAYS = 30


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _log(db: Session, lic: License, event: str, user: User) -> None:
    db.add(LicenseHistory(license_id=lic.id, event=event[:200], by_user_id=user.id, by_user_name=user.name))


def _key_out(k: LicenseKey, assigned_to: str | None = None) -> LicenseKeyOut:
    return LicenseKeyOut(
        id=k.id,
        license_id=k.license_id,
        label=k.label,
        key_type=k.key_type,
        is_assigned=k.assignment_id is not None,
        assigned_to=assigned_to,
        assignment_id=k.assignment_id,
        created_at=k.created_at,
        created_by_name=k.created_by_name,
    )


def _assignment_out(a: LicenseAssignment, pool_key_id: int | None = None) -> LicenseAssignmentOut:
    also = json.loads(a.also_used_by) if a.also_used_by else []
    also_devices = json.loads(a.also_on_devices) if a.also_on_devices else []
    return LicenseAssignmentOut(
        id=a.id,
        license_id=a.license_id,
        user_id=a.user_id,
        user_name=a.user.name if a.user else None,
        user_department=a.user.department if a.user else None,
        asset_id=a.asset_id,
        asset_tag=asset_tag(a.asset_id) if a.asset_id else None,
        asset_type=a.asset.type if a.asset else None,
        has_seat_key=bool(a.seat_key_enc),
        notes=a.notes,
        also_used_by=also,
        also_on_devices=also_devices,
        assigned_at=a.assigned_at,
        assigned_by_name=a.assigned_by_name,
        revoked_at=a.revoked_at,
        revoked_by_name=a.revoked_by_name,
        pool_key_id=pool_key_id,
    )


def _out(lic: License, today: date) -> LicenseOut:
    days = (lic.expiry_date - today).days if lic.expiry_date else None
    is_expired = days is not None and days < 0
    is_expiring_soon = (
        lic.status == "active"
        and days is not None
        and not is_expired
        and days <= EXPIRY_WARNING_DAYS
    )
    return LicenseOut(
        id=lic.id,
        code=license_code(lic.id),
        name=lic.name,
        publisher=lic.publisher,
        license_type=lic.license_type,
        scope=lic.scope,
        version=lic.version,
        total_seats=lic.total_seats,
        assigned_seats=lic.assigned_seats,
        available_seats=lic.available_seats,
        vendor_id=lic.vendor_id,
        vendor_name=lic.vendor.name if lic.vendor else None,
        cost_per_seat=lic.cost_per_seat,
        total_cost=lic.total_cost,
        purchase_date=lic.purchase_date,
        start_date=lic.start_date,
        expiry_date=lic.expiry_date,
        auto_renew=bool(lic.auto_renew),
        invoice_no=lic.invoice_no,
        sap_code=lic.sap_code,
        department=lic.department,
        has_license_key=bool(lic.license_key_enc),
        reminder_days=lic.reminder_days,
        reminder_emails=lic.reminder_emails,
        status=lic.status,
        description=lic.description,
        notes=lic.notes,
        created_at=lic.created_at,
        days_to_expiry=days,
        is_expired=is_expired,
        is_expiring_soon=is_expiring_soon,
    )


def _detail(lic: License, today: date) -> LicenseDetail:
    base = _out(lic, today).model_dump()

    # Build a map assignment_id → pool_key_id for the assignments table
    pool_key_by_assignment: dict[int, int] = {
        k.assignment_id: k.id for k in lic.key_pool if k.assignment_id is not None
    }

    # Build assigned-to labels for the key pool table
    assignment_label: dict[int, str] = {}
    for a in lic.all_assignments:
        label = a.user.name if a.user else (asset_tag(a.asset_id) if a.asset_id else f"#{a.id}")
        assignment_label[a.id] = label

    key_pool_out = [
        _key_out(k, assignment_label.get(k.assignment_id) if k.assignment_id else None)
        for k in lic.key_pool
    ]

    return LicenseDetail(
        **base,
        active_assignments=[_assignment_out(a, pool_key_by_assignment.get(a.id)) for a in lic.active_assignments],
        all_assignments=[_assignment_out(a, pool_key_by_assignment.get(a.id)) for a in lic.all_assignments],
        history=[
            LicenseHistoryOut(id=h.id, event=h.event, by_user_name=h.by_user_name, created_at=h.created_at)
            for h in lic.history
        ],
        key_pool=key_pool_out,
        key_pool_total=len(lic.key_pool),
        key_pool_available=sum(1 for k in lic.key_pool if k.assignment_id is None),
    )


def _clean_reminder_emails(v: str | None) -> str | None:
    if not v:
        return None
    parts = [p.strip() for p in v.split(",") if p.strip()]
    if not parts:
        return None
    bad = [p for p in parts if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", p)]
    if bad:
        raise HTTPException(400, f"Not a valid email address: {', '.join(bad)}")
    return ", ".join(parts)


# ---------------------------------------------------------------- List / detail
def _license_ids_for_dept(db: Session, department: str) -> set[int]:
    """All active license IDs visible to a department:
    pool tagged to dept, OR primary seat holder in dept, OR co-user (also_used_by) in dept."""
    # dept user IDs
    dept_user_ids: set[int] = set(db.scalars(
        select(User.id).where(
            User.department == department,
            User.account_status == "approved",
        )
    ).all())

    # 1. License pool tagged to this dept
    pool_ids: set[int] = set(db.scalars(
        select(License.id).where(License.department == department, License.status == "active")
    ).all())

    # 2. Active assignments where primary holder is a dept user
    primary_ids: set[int] = set()
    if dept_user_ids:
        primary_ids = set(db.scalars(
            select(LicenseAssignment.license_id).where(
                LicenseAssignment.user_id.in_(dept_user_ids),
                LicenseAssignment.revoked_at.is_(None),
            )
        ).all())

    # 3. Active assignments where a dept user appears in also_used_by JSON
    co_ids: set[int] = set()
    if dept_user_ids:
        asgns_with_co = db.scalars(
            select(LicenseAssignment).where(
                LicenseAssignment.revoked_at.is_(None),
                LicenseAssignment.also_used_by.isnot(None),
            )
        ).all()
        for asgn in asgns_with_co:
            try:
                entries = json.loads(asgn.also_used_by)
                if any(int(e.get("id", -1)) in dept_user_ids for e in entries):
                    co_ids.add(asgn.license_id)
            except (json.JSONDecodeError, TypeError, ValueError):
                pass

    return pool_ids | primary_ids | co_ids


@router.get("/department", response_model=list[LicenseOut])
def department_licenses(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Licenses visible to this HOD: pool tagged to their dept, OR any dept user holds a seat
    (as primary holder or co-user in also_used_by)."""
    if not user.department:
        return []
    today = _today()
    all_ids = _license_ids_for_dept(db, user.department)
    if not all_ids:
        return []
    lics = db.scalars(
        select(License).where(License.id.in_(all_ids), License.status == "active")
        .order_by(License.name)
    ).unique().all()
    return [_out(lic, today) for lic in lics]


@router.get("", response_model=LicensePage)
def list_licenses(
    publisher: str | None = None,
    scope: str | None = None,
    status: str | None = None,
    expiring_soon: bool = False,
    expiry_filter: str | None = Query(None, description="active | expiring_soon | expired"),
    q: str | None = Query(None),
    limit: int = Query(50, le=200),
    offset: int = 0,
    db: Session = Depends(get_db),
    _: User = Depends(require_asset_manager),
):
    today = _today()
    stmt = select(License)
    if publisher:
        stmt = stmt.where(License.publisher.ilike(f"%{publisher}%"))
    if scope:
        stmt = stmt.where(License.scope == scope)
    if status:
        stmt = stmt.where(License.status == status)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(License.name.ilike(like) | License.publisher.ilike(like) | License.sap_code.ilike(like))
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    rows = db.scalars(stmt.order_by(License.name).limit(limit).offset(offset)).unique().all()
    items = [_out(r, today) for r in rows]
    # legacy bool param kept for backwards compat
    ef = expiry_filter or ("expiring_soon" if expiring_soon else None)
    if ef == "expiring_soon":
        items = [i for i in items if i.is_expiring_soon]
    elif ef == "expired":
        items = [i for i in items if i.is_expired]
    elif ef == "active":
        items = [i for i in items if not i.is_expired and not i.is_expiring_soon]
    if ef:
        total = len(items)
    return LicensePage(total=total, items=items)


@router.get("/available", response_model=list[LicenseOut])
def available_licenses(
    scope: str | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_asset_manager),
):
    """Pools that still have free seats - used by pickers on the Asset form and elsewhere."""
    today = _today()
    stmt = select(License).where(License.status == "active")
    if scope:
        stmt = stmt.where(License.scope == scope)
    rows = db.scalars(stmt).unique().all()
    return [_out(r, today) for r in rows if r.available_seats > 0]


@router.get("/mine", response_model=list[dict])
def my_licenses(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Active license seats assigned to the signed-in user: directly, via their assets, or as a sub-user."""
    today = _today()
    # 1. Directly assigned to this user (per_user scope, primary holder)
    direct = db.scalars(
        select(LicenseAssignment).where(
            LicenseAssignment.user_id == user.id,
            LicenseAssignment.revoked_at.is_(None),
        )
    ).all()
    direct_license_ids = {a.license_id for a in direct}

    # 2. Assigned to assets that belong to this user (per_device scope)
    my_asset_ids = list(db.scalars(select(Asset.id).where(Asset.assigned_to_id == user.id)).all())
    via_asset = []
    if my_asset_ids:
        via_asset = db.scalars(
            select(LicenseAssignment).where(
                LicenseAssignment.asset_id.in_(my_asset_ids),
                LicenseAssignment.revoked_at.is_(None),
            )
        ).all()
    asset_license_ids = {a.license_id for a in via_asset}

    # 3. As a sub-user (also_used_by contains this user's id)
    all_active = db.scalars(
        select(LicenseAssignment).where(LicenseAssignment.revoked_at.is_(None))
    ).all()

    # Build lookup: license_id → assignment (for context enrichment)
    direct_by_lic = {a.license_id: a for a in direct}
    asset_by_lic  = {a.license_id: a for a in via_asset}
    # For sub-user: license_id → the assignment that lists this user in also_used_by
    sub_asgn_by_lic: dict[int, LicenseAssignment] = {}
    for a in all_active:
        if not a.also_used_by:
            continue
        try:
            entries = json.loads(a.also_used_by)
            if any(e.get("id") == user.id for e in entries):
                sub_asgn_by_lic[a.license_id] = a
        except (json.JSONDecodeError, TypeError):
            pass
    sub_user_license_ids = set(sub_asgn_by_lic.keys())

    all_ids = direct_license_ids | asset_license_ids | sub_user_license_ids
    if not all_ids:
        return []
    lics = db.scalars(select(License).where(License.id.in_(all_ids))).unique().all()
    result = []
    for lic in lics:
        row = _out(lic, today).model_dump()
        is_primary = lic.id in direct_license_ids or lic.id in asset_license_ids
        if not is_primary and lic.id in sub_user_license_ids:
            row["my_role"] = "sub_user"
            # Tell the sub-user who the primary holder is
            asgn = sub_asgn_by_lic[lic.id]
            row["primary_user_name"] = asgn.user.name if asgn.user else None
            row["co_users"] = []
        else:
            row["my_role"] = "primary"
            row["primary_user_name"] = None
            asgn = direct_by_lic.get(lic.id) or asset_by_lic.get(lic.id)
            row["assignment_id"] = asgn.id if asgn else None
            # can_share = true when this is a direct user assignment (not via asset)
            row["can_share"] = lic.id in direct_license_ids
            if asgn and asgn.also_used_by:
                try:
                    row["co_users"] = json.loads(asgn.also_used_by)
                except (json.JSONDecodeError, TypeError):
                    row["co_users"] = []
            else:
                row["co_users"] = []
        result.append(row)
    return result


@router.get("/next-code")
def next_license_code(db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    next_id = (db.scalar(select(func.max(License.id))) or 0) + 1
    return {"code": license_code(next_id)}


@router.get("/users")
def list_users_for_picker(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Approved users list for co-user pickers — any logged-in user may call this."""
    rows = db.scalars(
        select(User).where(User.account_status == "approved").order_by(User.name)
    ).all()
    return [{"id": u.id, "name": u.name, "department": u.department} for u in rows]


XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/import-template")
def download_license_import_template(_: User = Depends(require_asset_manager)):
    """A blank .xlsx (with an example row and a Read me sheet) to fill in and re-upload."""
    return Response(
        content=build_license_template(), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="license-import-template.xlsx"'},
    )


@router.post("/import")
def bulk_import_licenses(
    file: UploadFile = File(..., description=".xlsx (the template) or .csv with the same columns"),
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_manager),
):
    """Bulk-creates license pools from a filled-in copy of the template. Each row is validated
    on its own, so a few bad rows do not stop the good ones."""
    return import_licenses(db, file, user)


@router.patch("/{license_id}/my-co-users")
def update_my_co_users(
    license_id: int,
    data: dict,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Primary user updates the co-users on their own active seat assignment."""
    asgn = db.scalar(
        select(LicenseAssignment).where(
            LicenseAssignment.license_id == license_id,
            LicenseAssignment.user_id == user.id,
            LicenseAssignment.revoked_at.is_(None),
        )
    )
    if not asgn:
        raise HTTPException(404, "You have no active seat assignment for this license")
    ids = [int(i) for i in (data.get("also_used_by") or [])]
    if ids:
        sub_users = db.scalars(select(User).where(User.id.in_(ids))).all()
        sub_map = {u.id: u.name for u in sub_users}
        also_list = [{"id": uid, "name": sub_map.get(uid, f"User #{uid}")} for uid in ids if uid != user.id]
        asgn.also_used_by = json.dumps(also_list) if also_list else None
    else:
        asgn.also_used_by = None
    db.commit()
    return {"ok": True, "co_users": json.loads(asgn.also_used_by) if asgn.also_used_by else []}


@router.get("/{license_id}", response_model=LicenseDetail)
def get_license(license_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    # Full access: admin or asset manager
    if user.role == "admin" or user.is_asset_manager:
        return _detail(lic, _today())
    # HOD read-only: pool tagged to dept, OR any dept user has a seat (primary or co-user)
    if user.role == "hod" and user.department:
        if license_id in _license_ids_for_dept(db, user.department):
            return _detail(lic, _today())
    raise HTTPException(403, "You do not have permission to view this license")


@router.get("/{license_id}/key")
def reveal_license_key(license_id: int, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    """Returns the decrypted license key - admin/asset-manager only, never exposed in list/detail."""
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    if not lic.license_key_enc:
        raise HTTPException(404, "No key stored for this license")
    key = decrypt(lic.license_key_enc, purpose="license-key")
    return {"key": key}


@router.get("/{license_id}/assignments/{assignment_id}/key")
def reveal_seat_key(
    license_id: int, assignment_id: int,
    db: Session = Depends(get_db), _: User = Depends(require_asset_manager),
):
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    asgn = next((a for a in lic.all_assignments if a.id == assignment_id), None)
    if not asgn:
        raise HTTPException(404, "Assignment not found")
    if not asgn.seat_key_enc:
        raise HTTPException(404, "No per-seat key stored for this assignment")
    key = decrypt(asgn.seat_key_enc, purpose="license-seat-key")
    return {"key": key}


# ---------------------------------------------------------------- Create / update / delete
@router.post("", response_model=LicenseOut, status_code=201)
def create_license(data: LicenseIn, db: Session = Depends(get_db), user: User = Depends(require_license_creator)):
    if data.vendor_id:
        if not db.get(Vendor, data.vendor_id):
            raise HTTPException(404, "Vendor not found")
    lic = License(
        name=data.name.strip(),
        publisher=data.publisher.strip(),
        license_type=data.license_type.value,
        scope=data.scope.value,
        version=data.version,
        total_seats=data.total_seats,
        vendor_id=data.vendor_id,
        cost_per_seat=data.cost_per_seat,
        total_cost=data.total_cost,
        purchase_date=data.purchase_date,
        start_date=data.start_date,
        expiry_date=data.expiry_date,
        auto_renew=data.auto_renew,
        invoice_no=data.invoice_no,
        sap_code=data.sap_code,
        department=data.department,
        license_key_enc=encrypt(data.license_key, purpose="license-key") if data.license_key else None,
        reminder_days=data.reminder_days,
        reminder_emails=_clean_reminder_emails(data.reminder_emails),
        description=data.description,
        notes=data.notes,
    )
    db.add(lic)
    db.flush()
    _log(db, lic, "License created", user)
    db.commit()
    return _out(lic, _today())


@router.patch("/{license_id}", response_model=LicenseOut)
def update_license(
    license_id: int, data: LicenseUpdate,
    db: Session = Depends(get_db), user: User = Depends(require_asset_manager),
):
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    changed = []
    if data.name is not None and data.name.strip() != lic.name:
        lic.name = data.name.strip()
        changed.append("name")
    if data.publisher is not None and data.publisher.strip() != lic.publisher:
        lic.publisher = data.publisher.strip()
        changed.append("publisher")
    if data.license_type is not None and data.license_type.value != lic.license_type:
        lic.license_type = data.license_type.value
        changed.append("license type")
    if data.scope is not None and data.scope.value != lic.scope:
        lic.scope = data.scope.value
        changed.append("scope")
    if data.version is not None and data.version != lic.version:
        lic.version = data.version
        changed.append("version")
    if data.total_seats is not None and data.total_seats != lic.total_seats:
        if data.total_seats < lic.assigned_seats:
            raise HTTPException(400, f"Cannot reduce seats to {data.total_seats}: {lic.assigned_seats} are currently assigned")
        lic.total_seats = data.total_seats
        changed.append("total seats")
    if data.vendor_id is not None and data.vendor_id != lic.vendor_id:
        if data.vendor_id and not db.get(Vendor, data.vendor_id):
            raise HTTPException(404, "Vendor not found")
        lic.vendor_id = data.vendor_id or None
        changed.append("vendor")
    if data.cost_per_seat is not None and data.cost_per_seat != lic.cost_per_seat:
        lic.cost_per_seat = data.cost_per_seat
        changed.append("cost per seat")
    if data.total_cost is not None and data.total_cost != lic.total_cost:
        lic.total_cost = data.total_cost
        changed.append("total cost")
    if data.purchase_date is not None and data.purchase_date != lic.purchase_date:
        lic.purchase_date = data.purchase_date
        changed.append("purchase date")
    if data.start_date is not None and data.start_date != lic.start_date:
        lic.start_date = data.start_date
        changed.append("start date")
    if data.expiry_date is not None and data.expiry_date != lic.expiry_date:
        lic.expiry_date = data.expiry_date
        lic.reminder_sent_days = None  # reset sent-thresholds so the new date gets its own warnings
        changed.append("expiry date")
    if data.auto_renew is not None and data.auto_renew != lic.auto_renew:
        lic.auto_renew = data.auto_renew
        changed.append("auto-renew")
    if data.invoice_no is not None and data.invoice_no != lic.invoice_no:
        lic.invoice_no = data.invoice_no
        changed.append("invoice number")
    if data.sap_code is not None and data.sap_code != lic.sap_code:
        lic.sap_code = data.sap_code
        changed.append("SAP code")
    if data.department is not None and data.department != lic.department:
        lic.department = data.department
        changed.append("department")
    if data.license_key is not None:
        if data.license_key == "":
            lic.license_key_enc = None
            changed.append("key cleared")
        else:
            lic.license_key_enc = encrypt(data.license_key, purpose="license-key")
            changed.append("key updated")
    if data.reminder_days is not None and data.reminder_days != lic.reminder_days:
        lic.reminder_days = data.reminder_days
        changed.append("reminder days")
    if data.reminder_emails is not None and data.reminder_emails != lic.reminder_emails:
        lic.reminder_emails = _clean_reminder_emails(data.reminder_emails)
        changed.append("reminder emails")
    if data.status is not None and data.status.value != lic.status:
        lic.status = data.status.value
        changed.append(f"status to {data.status.value}")
    if data.description is not None and data.description != lic.description:
        lic.description = data.description or None
        changed.append("description")
    if data.notes is not None and data.notes != lic.notes:
        lic.notes = data.notes
        changed.append("notes")
    if changed:
        _log(db, lic, f"Updated: {', '.join(changed)}", user)
    db.commit()
    db.refresh(lic)
    return _out(lic, _today())


@router.delete("/{license_id}", status_code=204)
def delete_license(license_id: int, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    if lic.assigned_seats > 0:
        raise HTTPException(400, f"Cannot delete: {lic.assigned_seats} seat(s) are still assigned. Revoke them first.")
    db.delete(lic)
    db.commit()
    return None


# ---------------------------------------------------------------- Assign / revoke seats
@router.post("/{license_id}/assign", response_model=LicenseAssignmentOut, status_code=201)
def assign_seat(
    license_id: int, data: LicenseAssignIn,
    bg: BackgroundTasks,
    db: Session = Depends(get_db), user: User = Depends(require_asset_manager),
):
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    if lic.status != "active":
        raise HTTPException(400, "Cannot assign seats on an inactive or cancelled license")
    if lic.available_seats <= 0:
        raise HTTPException(400, f"No seats available (all {lic.total_seats} are assigned)")

    target_label = ""
    if data.user_id:
        target = db.get(User, data.user_id)
        if not target:
            raise HTTPException(404, "User not found")
        # prevent duplicate active assignment of the same license to the same user
        already = db.scalar(
            select(LicenseAssignment).where(
                LicenseAssignment.license_id == license_id,
                LicenseAssignment.user_id == data.user_id,
                LicenseAssignment.revoked_at.is_(None),
            )
        )
        if already:
            raise HTTPException(400, f"User {target.name} already holds an active seat for this license")
        target_label = f"user {target.name}"
    else:
        asset = db.get(Asset, data.asset_id)
        if not asset:
            raise HTTPException(404, "Asset not found")
        already = db.scalar(
            select(LicenseAssignment).where(
                LicenseAssignment.license_id == license_id,
                LicenseAssignment.asset_id == data.asset_id,
                LicenseAssignment.revoked_at.is_(None),
            )
        )
        if already:
            raise HTTPException(400, f"Asset {asset_tag(asset.id)} already has an active seat for this license")
        target_label = f"asset {asset_tag(asset.id)}"

    # Resolve also_used_by user IDs → [{id, name}]
    also_used_by_list = []
    if data.also_used_by:
        sub_users = db.scalars(select(User).where(User.id.in_(data.also_used_by))).all()
        sub_map = {u.id: u.name for u in sub_users}
        also_used_by_list = [{"id": uid, "name": sub_map.get(uid, f"User #{uid}")} for uid in data.also_used_by if uid != data.user_id]

    # Resolve also_on_devices asset IDs → [{id, tag, type}]
    also_on_devices_list = []
    if data.also_on_devices:
        extra_assets = db.scalars(select(Asset).where(Asset.id.in_(data.also_on_devices))).all()
        asset_map = {a.id: a for a in extra_assets}
        also_on_devices_list = [
            {"id": aid, "tag": asset_tag(aid), "type": asset_map[aid].type if aid in asset_map else ""}
            for aid in data.also_on_devices if aid != data.asset_id
        ]

    asgn = LicenseAssignment(
        license_id=license_id,
        user_id=data.user_id,
        asset_id=data.asset_id,
        seat_key_enc=encrypt(data.seat_key, purpose="license-seat-key") if data.seat_key else None,
        notes=data.notes,
        also_used_by=json.dumps(also_used_by_list) if also_used_by_list else None,
        also_on_devices=json.dumps(also_on_devices_list) if also_on_devices_list else None,
        assigned_by_id=user.id,
        assigned_by_name=user.name,
    )
    db.add(asgn)
    db.flush()  # get asgn.id

    # Auto-link the next available key from the pool (if any), unless a manual key was provided
    if not data.seat_key:
        next_key = db.scalar(
            select(LicenseKey).where(
                LicenseKey.license_id == license_id,
                LicenseKey.assignment_id.is_(None),
            ).order_by(LicenseKey.created_at)
        )
        if next_key:
            next_key.assignment_id = asgn.id

    _log(db, lic, f"Seat assigned to {target_label}", user)

    # Notify the user (if assigned to a person) with a bell notification + email
    if data.user_id:
        notifications.notify(
            db, data.user_id,
            f"Software license assigned: {lic.name}",
            f"{lic.publisher} · {lic.name} seat assigned to you.",
            "/my-assets",
            actor_id=user.id,
        )
        target_user = db.get(User, data.user_id)
        if target_user and target_user.email:
            bg.add_task(
                mail.notify_license_assigned,
                target_user.email, target_user.name,
                license_code(lic.id), lic.name, lic.publisher,
            )

    db.commit()
    db.refresh(asgn)
    pk = db.scalar(select(LicenseKey).where(LicenseKey.assignment_id == asgn.id))
    return _assignment_out(asgn, pk.id if pk else None)


@router.patch("/{license_id}/assignments/{assignment_id}", response_model=LicenseAssignmentOut)
def update_assignment(
    license_id: int, assignment_id: int,
    data: dict,
    db: Session = Depends(get_db), user: User = Depends(require_asset_manager),
):
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    asgn = next((a for a in lic.all_assignments if a.id == assignment_id), None)
    if not asgn:
        raise HTTPException(404, "Assignment not found")
    if asgn.revoked_at is not None:
        raise HTTPException(400, "Cannot edit a revoked assignment")
    if "notes" in data:
        asgn.notes = data["notes"] or None
    if "also_used_by" in data:
        ids = data["also_used_by"] or []
        if ids:
            sub_users = db.scalars(select(User).where(User.id.in_(ids))).all()
            sub_map = {u.id: u.name for u in sub_users}
            also_list = [{"id": uid, "name": sub_map.get(uid, f"User #{uid}")} for uid in ids if uid != asgn.user_id]
            asgn.also_used_by = json.dumps(also_list) if also_list else None
        else:
            asgn.also_used_by = None
    if "also_on_devices" in data:
        ids = data["also_on_devices"] or []
        if ids:
            extra_assets = db.scalars(select(Asset).where(Asset.id.in_(ids))).all()
            asset_map = {a.id: a for a in extra_assets}
            also_devs = [
                {"id": aid, "tag": asset_tag(aid), "type": asset_map[aid].type if aid in asset_map else ""}
                for aid in ids if aid != asgn.asset_id
            ]
            asgn.also_on_devices = json.dumps(also_devs) if also_devs else None
        else:
            asgn.also_on_devices = None
    db.commit()
    db.refresh(asgn)
    pk = db.scalar(select(LicenseKey).where(LicenseKey.assignment_id == asgn.id))
    return _assignment_out(asgn, pk.id if pk else None)


@router.post("/{license_id}/assignments/{assignment_id}/revoke", response_model=LicenseAssignmentOut)
def revoke_seat(
    license_id: int, assignment_id: int,
    db: Session = Depends(get_db), user: User = Depends(require_asset_manager),
):
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    asgn = next((a for a in lic.all_assignments if a.id == assignment_id), None)
    if not asgn:
        raise HTTPException(404, "Assignment not found")
    if asgn.revoked_at is not None:
        raise HTTPException(400, "This seat has already been revoked")
    asgn.revoked_at = datetime.now(timezone.utc)
    asgn.revoked_by_id = user.id
    asgn.revoked_by_name = user.name
    # Free the pool key so it can be re-assigned
    pool_key = db.scalar(select(LicenseKey).where(LicenseKey.assignment_id == asgn.id))
    if pool_key:
        pool_key.assignment_id = None
    target_label = f"user {asgn.user.name}" if asgn.user else f"asset {asset_tag(asgn.asset_id)}"
    _log(db, lic, f"Seat revoked from {target_label}", user)
    db.commit()
    return _assignment_out(asgn)


# ---------------------------------------------------------------- Key pool
@router.post("/{license_id}/keys/bulk", response_model=list[LicenseKeyOut], status_code=201)
def add_keys_bulk(
    license_id: int, data: LicenseKeyBulkIn,
    db: Session = Depends(get_db), user: User = Depends(require_asset_manager),
):
    """Add multiple keys to a license's key pool in one call.
    Each item in `keys` is a raw key string; optionally prefix a label with 'Label: key'."""
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")

    created = []
    for idx, raw in enumerate(data.keys):
        raw = raw.strip()
        if not raw:
            continue
        label = data.label_prefix
        key_val = raw
        if ":" in raw:
            parts = raw.split(":", 1)
            # only treat as label:key if the part before the colon is short (not a Windows key like XXXXX-XXXXX)
            if len(parts[0].strip()) <= 60:
                label = parts[0].strip() or data.label_prefix
                key_val = parts[1].strip()
        if not key_val:
            continue
        if label and data.label_prefix and label == data.label_prefix:
            label = f"{data.label_prefix} {idx + 1}"
        k = LicenseKey(
            license_id=license_id,
            label=label,
            key_type=data.key_type,
            key_enc=encrypt(key_val, purpose="license-pool-key"),
            created_by_name=user.name,
        )
        db.add(k)
        created.append(k)

    if not created:
        raise HTTPException(400, "No valid keys found in the provided list")

    _log(db, lic, f"{len(created)} key(s) added to pool", user)
    db.commit()
    for k in created:
        db.refresh(k)
    return [_key_out(k) for k in created]


@router.get("/{license_id}/keys/{key_id}/reveal")
def reveal_pool_key(
    license_id: int, key_id: int,
    db: Session = Depends(get_db), _: User = Depends(require_asset_manager),
):
    """Reveal one key from the pool — admin/asset-manager only."""
    k = db.scalar(select(LicenseKey).where(LicenseKey.id == key_id, LicenseKey.license_id == license_id))
    if not k:
        raise HTTPException(404, "Key not found")
    return {"key": decrypt(k.key_enc, purpose="license-pool-key")}


@router.delete("/{license_id}/keys/{key_id}", status_code=204)
def delete_pool_key(
    license_id: int, key_id: int,
    db: Session = Depends(get_db), user: User = Depends(require_asset_manager),
):
    """Delete an unassigned key from the pool."""
    k = db.scalar(select(LicenseKey).where(LicenseKey.id == key_id, LicenseKey.license_id == license_id))
    if not k:
        raise HTTPException(404, "Key not found")
    if k.assignment_id is not None:
        raise HTTPException(400, "Cannot delete an assigned key — revoke the seat first")
    lic = db.get(License, license_id)
    _log(db, lic, f"Pool key{' ' + k.label if k.label else ''} deleted", user)
    db.delete(k)
    db.commit()
    return None


# ---------------------------------------------------------------- Dashboard / analytics

@router.get("/dashboard/stats")
def license_dashboard(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Expiry dashboard: counts by status + list of expiring-soon and expired licenses."""
    today = _today()
    soon_cutoff = today.replace(year=today.year + (1 if today.month == 12 else 0),
                                month=(today.month % 12) + 1 if today.month < 12 else 1,
                                day=1)
    # simpler: 30 days ahead
    from datetime import timedelta
    soon_cutoff = today + timedelta(days=30)

    all_active = db.scalars(select(License).where(License.status == "active")).unique().all()

    expired, expiring, perpetual, healthy = [], [], [], []
    for lic in all_active:
        seats_used = lic.assigned_seats
        row = {
            "id": lic.id, "code": lic.code, "name": lic.name, "publisher": lic.publisher,
            "total_seats": lic.total_seats, "used_seats": seats_used,
            "expiry_date": lic.expiry_date.isoformat() if lic.expiry_date else None,
            "department": lic.department,
        }
        if not lic.expiry_date:
            perpetual.append(row)
        elif lic.expiry_date < today:
            expired.append(row)
        elif lic.expiry_date <= soon_cutoff:
            expiring.append(row)
        else:
            healthy.append(row)

    expiring.sort(key=lambda r: r["expiry_date"])
    expired.sort(key=lambda r: r["expiry_date"])

    total_seats = sum(l.total_seats for l in all_active)
    used_seats = sum(l.assigned_seats for l in all_active)

    return {
        "counts": {
            "total": len(all_active),
            "expired": len(expired),
            "expiring_soon": len(expiring),
            "healthy": len(healthy),
            "perpetual": len(perpetual),
        },
        "seats": {"total": total_seats, "used": used_seats, "free": max(0, total_seats - used_seats)},
        "expiring_soon": expiring,
        "expired": expired,
    }


@router.get("/dashboard/utilization")
def license_utilization(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Per-department utilization: seats used vs total."""
    all_active = db.scalars(select(License).where(License.status == "active")).unique().all()
    dept_map: dict[str, dict] = {}
    for lic in all_active:
        dept = lic.department or "Unassigned"
        if dept not in dept_map:
            dept_map[dept] = {"department": dept, "licenses": 0, "total_seats": 0, "used_seats": 0}
        dept_map[dept]["licenses"] += 1
        dept_map[dept]["total_seats"] += lic.total_seats
        dept_map[dept]["used_seats"] += lic.assigned_seats
    rows = sorted(dept_map.values(), key=lambda r: r["department"])
    for r in rows:
        r["free_seats"] = max(0, r["total_seats"] - r["used_seats"])
        r["utilization_pct"] = round(r["used_seats"] / r["total_seats"] * 100, 1) if r["total_seats"] else 0
    return rows


@router.post("/{license_id}/bulk-assign", status_code=201)
def bulk_assign(
    license_id: int,
    data: dict,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_manager),
):
    """Assign seats to multiple users or devices at once.
    Per-user:   {user_ids: [1,2,3], notes: ''}
    Per-device: {asset_ids: [10,11,12], notes: ''}
    """
    lic = db.get(License, license_id)
    if not lic:
        raise HTTPException(404, "License not found")
    notes: str = data.get("notes", "") or ""

    # --- per-device bulk assign ---
    asset_ids: list[int] = data.get("asset_ids", [])
    if asset_ids:
        if lic.scope != "per_device":
            raise HTTPException(400, "asset_ids can only be used with per_device licenses")
        if lic.available_seats < len(asset_ids):
            raise HTTPException(400, f"Not enough seats: {lic.available_seats} available, {len(asset_ids)} requested")
        created, skipped = [], []
        for aid in asset_ids:
            already = any(a.asset_id == aid and a.revoked_at is None for a in lic.all_assignments)
            if already:
                skipped.append(aid)
                continue
            asset = db.get(Asset, aid)
            if not asset:
                skipped.append(aid)
                continue
            db.add(LicenseAssignment(
                license_id=lic.id, asset_id=aid,
                assigned_by_id=user.id, assigned_by_name=user.name,
                notes=notes or None,
            ))
            created.append(aid)
        _log(db, lic, f"Bulk assigned {len(created)} seat(s) to devices", user)
        db.commit()
        return {"assigned": len(created), "skipped": len(skipped), "skipped_ids": skipped}

    # --- per-user bulk assign ---
    user_ids: list[int] = data.get("user_ids", [])
    if not user_ids:
        raise HTTPException(400, "user_ids or asset_ids is required")
    if lic.available_seats < len(user_ids):
        raise HTTPException(400, f"Not enough seats: {lic.available_seats} available, {len(user_ids)} requested")

    created = []
    skipped = []
    for uid in user_ids:
        already = any(a.user_id == uid and a.revoked_at is None for a in lic.all_assignments)
        if already:
            skipped.append(uid)
            continue
        u = db.get(User, uid)
        if not u:
            skipped.append(uid)
            continue
        a = LicenseAssignment(
            license_id=lic.id, user_id=uid, user_name=u.name,
            assigned_by_id=user.id, assigned_by_name=user.name,
            notes=notes or None,
        )
        db.add(a)
        created.append((uid, u))
    _log(db, lic, f"Bulk assigned {len(created)} seat(s)", user)
    db.commit()
    for _, assigned_user in created:
        if assigned_user.email:
            bg.add_task(mail.notify_license_assigned, assigned_user.email, assigned_user.name, license_code(lic.id), lic.name, lic.publisher)
    return {"assigned": len(created), "skipped": len(skipped), "skipped_ids": skipped}


@router.get("/export/csv")
def export_licenses_csv(db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    """Download all licenses with assignment counts as CSV."""
    today = _today()
    lics = db.scalars(select(License).order_by(License.name)).unique().all()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Code", "Name", "Publisher", "Type", "Scope", "Department",
        "Total Seats", "Used Seats", "Free Seats",
        "Purchase Date", "Expiry Date", "Status",
        "Cost/Seat", "Total Cost", "Invoice No", "SAP Code", "Notes",
    ])
    for lic in lics:
        used = lic.assigned_seats
        status = "expired" if lic.expiry_date and lic.expiry_date < today else lic.status
        writer.writerow([
            lic.code, lic.name, lic.publisher, lic.license_type, lic.scope,
            lic.department or "",
            lic.total_seats, used, max(0, lic.total_seats - used),
            lic.purchase_date.isoformat() if lic.purchase_date else "",
            lic.expiry_date.isoformat() if lic.expiry_date else "Perpetual",
            status,
            lic.cost_per_seat or "", lic.total_cost or "",
            lic.invoice_no or "", lic.sap_code or "", lic.notes or "",
        ])

    output.seek(0)
    filename = f"licenses_{today.isoformat()}.csv"
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
