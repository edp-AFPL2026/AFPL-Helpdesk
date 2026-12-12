from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, aliased

from calendar import monthrange
from datetime import date, datetime, timezone

from app.brand import amc_code, asset_tag
from app.database import get_db
from app.enums import asset_group_for_type
from app.deps import get_current_user, is_asset_staff, require_asset_creator, require_asset_manager, require_asset_read_access, require_asset_writer, require_hod
from app.models import AMCContract, AMCContractHistory, Asset, AssetAttachment, AssetHistory, AssetRepair, License, LicenseAssignment, User, Vendor
from app.schemas import (
    AMCActivityItem, AMCContractBrief, AMCContractOut, AMCRenewalMonthPoint, AssetAssign, AssetAttachmentOut,
    AssetBrief, AssetDashboardOut, AssetDetail, AssetHistoryOut, AssetIn, AssetLicenseOut, AssetOut, AssetPage,
    AssetRepairIn, AssetRepairOut, AssetStatusCount, AssetStatusUpdate, AssetTypeCount, AssetUpdate,
    MyAssetAmcOut, UserAssetOverview, UserAssetSummary, UserBrief, VendorBrief, VendorTypeCount,
    WarrantyReminderUpdate,
)
from app.services.asset_import import (
    build_export as build_asset_export, build_template as build_asset_import_template,
    build_template_for_type as build_type_template, build_users_overview_export, import_assets,
    SPEC_SCHEMA as _ASSET_SPEC_SCHEMA,
)
from app.services import email as mail
from app.services.notifications import notify
from app.services.storage import delete_image, image_bytes, upload_asset_file

router = APIRouter(prefix="/api/assets", tags=["IT Assets"])

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

EXPIRY_WARNING_DAYS = 30  # matches app/routers/amc.py - kept here too so the dashboard needs no extra import wiring


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _asset_in_scope(user: User, a: Asset) -> bool:
    """False only for a user restricted to a scope that excludes this asset. Mirrors the priority order in
    list_assets: an asset-group restriction (from "Add New Assets") is this person's own asset-management
    scope and takes priority when set; the AMC-category restriction only applies as a fallback for someone
    with no asset-group restriction of their own (a pure AMC-contract creator browsing to pick assets)."""
    if user.role == "admin" or user.is_asset_manager:
        return True
    import json as _json
    if user.can_create_assets and user.create_asset_groups:
        try:
            allowed_groups = _json.loads(user.create_asset_groups) if isinstance(user.create_asset_groups, str) else user.create_asset_groups
        except Exception:
            allowed_groups = []
        return not allowed_groups or a.asset_group in allowed_groups
    if user.can_create_amc and user.amc_category:
        try:
            allowed_cats = _json.loads(user.amc_category) if isinstance(user.amc_category, str) else user.amc_category
        except Exception:
            allowed_cats = []
        return not allowed_cats or a.category in allowed_cats
    return True


def _vendor_brief(v: Vendor | None) -> VendorBrief | None:
    return VendorBrief(id=v.id, code=v.code, name=v.name) if v else None


def _owner_department(a: Asset) -> str | None:
    """Effective owning department: the explicit owner_department, or - for an asset created before that
    column existed - whatever department it currently sits in."""
    return a.owner_department or a.department


def _dept_eq(a: str | None, b: str | None) -> bool:
    return bool(a) and bool(b) and a.strip().lower() == b.strip().lower()


def _can_hod_assign(a: Asset, user: User) -> bool:
    """A HOD may reassign-within-department an asset their department owns, merely has on loan right now
    (the "assign it onward to a person inside their own department" rule for incoming assets), or that is
    simply already assigned to one of their own people regardless of what the asset record's `department`
    says (the legacy-mismatch safety net - see _sees_asset)."""
    return _sees_asset(a, user.department)


def _can_hod_transfer(a: Asset, user: User, new_department: str | None) -> bool:
    """Only the owning department can send an asset anywhere; a department merely holding it on loan can
    only hand it back to its real owner (Return / Transfer back)."""
    if _dept_eq(_owner_department(a), user.department):
        return True
    return _dept_eq(a.department, user.department) and _dept_eq(new_department, _owner_department(a))


def _sees_asset(a: Asset, user_department: str) -> bool:
    """Whether a HOD in `user_department` can see this asset: their department owns it, currently has it
    on loan (`department`), OR the employee it's actually assigned to sits in that department right now.
    That last check matters because `department` is only touched by an explicit transfer - if an asset was
    created under one department and later handed straight to an employee in a different one, `department`
    can otherwise sit stale and the receiving department would never see it. assign_asset() below keeps
    `department` in sync going forward; this is also a safety net for anything assigned before that."""
    if _dept_eq(a.department, user_department) or _dept_eq(_owner_department(a), user_department):
        return True
    return bool(a.assigned_to) and _dept_eq(a.assigned_to.department, user_department)


def _move_department(db: Session, a: Asset, new_department: str | None, user: User, reason: str | None = None) -> None:
    """Moves an asset's current department, freezing `owner_department` first if this is the first time a
    legacy (pre-owner_department) asset has moved, logging the change, and notifying the receiving
    department's HOD(s). Used both for an explicit transfer and for the automatic follow-the-assignee sync
    in assign_asset()."""
    if _dept_eq(a.department, new_department):
        return
    if a.owner_department is None:
        a.owner_department = a.department  # freeze the owner before it moves, for pre-existing assets
    old_department = a.department
    note = f" ({reason})" if reason else ""
    a.department = new_department
    _log(db, a, f"Moved to department {new_department or '(none)'}"
                + (f" (from {old_department})" if old_department else "") + note, user)
    if new_department:
        for hod in db.scalars(
            select(User).where(
                User.role == "hod", User.account_status == "approved",
                func.lower(User.department) == new_department.strip().lower(),
            )
        ).all():
            notify(
                db, hod.id, f"Asset transferred to your department: {asset_tag(a.id)}",
                f"{a.type}{f' · {a.brand}' if a.brand else ''} was moved from {old_department or 'no department'} into {new_department}.",
                "/department-assets", actor_id=user.id,
            )


def _amc_briefs(a: Asset) -> list[AMCContractBrief]:
    """Every AMC contract currently covering this asset - used on the asset's own detail page, the Assets
    list, and the delete-confirmation flow, so none of them need a separate round trip for this."""
    today = _today()
    briefs = []
    for c in a.amc_contracts:
        days = (c.end_date - today).days
        briefs.append(AMCContractBrief(
            id=c.id, code=amc_code(c.id), title=c.title, contract_type=c.contract_type, end_date=c.end_date,
            status=c.status, is_expired=c.status == "active" and days < 0,
            is_expiring_soon=c.status == "active" and 0 <= days <= EXPIRY_WARNING_DAYS,
        ))
    return briefs


def _out(a: Asset) -> AssetOut:
    return AssetOut(
        id=a.id, tag=asset_tag(a.id), type=a.type, category=a.category, asset_class=a.asset_class, asset_group=a.asset_group,
        brand=a.brand, model=a.model, serial_number=a.serial_number,
        sap_product_code=a.sap_product_code, purchase_date=a.purchase_date, purchase_cost=a.purchase_cost,
        invoice_no=a.invoice_no,
        vendor=_vendor_brief(a.vendor), warranty_start=a.warranty_start, warranty_end=a.warranty_end, status=a.status,
        assigned_to=UserBrief.model_validate(a.assigned_to) if a.assigned_to else None,
        assigned_to_department=a.assigned_to.department if a.assigned_to else None,
        department=a.department, owner_department=a.owner_department, location=a.location, assigned_date=a.assigned_date, specs=a.specs,
        os_name=a.os_name, license_key=a.license_key,
        notes=a.notes, is_archived=a.is_archived, created_at=a.created_at, amc_contracts=_amc_briefs(a),
        warranty_reminder_days=a.warranty_reminder_days,
        warranty_reminder_emails=a.warranty_reminder_emails,
        warranty_reminder_sent_days=a.warranty_reminder_sent_days,
    )


def _detail(a: Asset, db) -> AssetDetail:
    from app.brand import license_code
    base = _out(a).model_dump()
    # Active license assignments for this asset
    asgns = db.scalars(
        select(LicenseAssignment)
        .where(LicenseAssignment.asset_id == a.id, LicenseAssignment.revoked_at.is_(None))
        .order_by(LicenseAssignment.assigned_at.desc())
    ).all()
    license_rows = []
    for asgn in asgns:
        lic = db.get(License, asgn.license_id)
        if lic:
            license_rows.append(AssetLicenseOut(
                license_id=lic.id, license_code=license_code(lic.id),
                license_name=lic.name, publisher=lic.publisher,
                license_type=lic.license_type, scope=lic.scope,
                assigned_at=asgn.assigned_at, assigned_by_name=asgn.assigned_by_name,
            ))
    repair_rows = [
        AssetRepairOut(
            id=r.id, asset_id=r.asset_id, repair_type=r.repair_type, date=r.date,
            description=r.description, done_by=r.done_by, cost=r.cost,
            status=r.status, next_due=r.next_due, notes=r.notes,
            created_at=r.created_at, created_by_id=r.created_by_id, created_by_name=r.created_by_name,
        ) for r in sorted(a.repairs, key=lambda x: x.date, reverse=True)
    ]
    return AssetDetail(**base, history=[
        AssetHistoryOut(id=h.id, event=h.event, by_user_name=h.by_user_name, created_at=h.created_at) for h in a.history
    ], attachments=[
        AssetAttachmentOut(id=x.id, filename=x.filename, content_type=x.content_type, size=x.size,
                            uploaded_by_name=x.uploaded_by_name, created_at=x.created_at) for x in a.attachments
    ], licenses=license_rows, repairs=repair_rows)


def _log(db: Session, asset: Asset, event: str, user: User) -> None:
    db.add(AssetHistory(asset_id=asset.id, event=event[:200], by_user_id=user.id, by_user_name=user.name))


@router.get("/next-tag")
def next_asset_tag(db: Session = Depends(get_db), _: User = Depends(require_asset_creator)):
    """Preview the next sequential asset tag (e.g. AST-1001), the same way Vendors/AMC preview their
    next code - system-generated and never editable; the final tag comes from the saved row's database ID."""
    next_id = (db.scalar(select(func.max(Asset.id))) or 0) + 1
    return {"tag": asset_tag(next_id)}


@router.get("/import-template")
def download_asset_import_template(
    group: str | None = Query(default=None, description="Asset group key — one of it_major, it_minor, office_equipment, non_it_machine"),
    asset_type: str | None = Query(default=None, alias="type", description="Specific asset type for a type-specific template (e.g. Laptop, Server, Printer)"),
    _: User = Depends(require_asset_creator),
):
    """A blank .xlsx template for import. Pass ?type=Laptop for a type-specific template with individual
    spec columns, or ?group=it_major for the generic group template."""
    if asset_type and asset_type in _ASSET_SPEC_SCHEMA:
        safe_name = asset_type.lower().replace(" ", "-")
        return Response(
            content=build_type_template(asset_type), media_type=XLSX_TYPE,
            headers={"Content-Disposition": f'attachment; filename="asset-import-{safe_name}.xlsx"'},
        )
    safe_group = group if group in ("it_major", "it_minor", "office_equipment", "non_it_machine") else None
    filename = f"asset-import-{safe_group or 'template'}.xlsx"
    return Response(
        content=build_asset_import_template(safe_group), media_type=XLSX_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/import")
def bulk_import_assets(
    file: UploadFile = File(..., description=".xlsx (the template) or .csv with the same columns"),
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_creator),
):
    """Bulk-creates IT assets from a filled-in copy of the template. Each row is validated on its own,
    so a few bad rows do not stop the good ones."""
    return import_assets(db, file, user)


@router.get("/export")
def export_assets(db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    """Every (non-archived) asset as a readable .xlsx report - vendor and assignee shown by name, not by
    SAP code/email, since this is for reading, not for re-importing."""
    return Response(
        content=build_asset_export(db), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="assets-export.xlsx"'},
    )


@router.get("", response_model=AssetPage)
def list_assets(
    type: str | None = None,
    category: str | None = None,
    asset_class: str | None = None,
    status: str | None = None,
    department: str | None = None,
    assigned_to_id: int | None = None,
    vendor_id: int | None = None,
    warranty_expiring: bool | None = Query(None, description="True = warranty ends within 30 days and not yet expired"),
    warranty_expired: bool | None = Query(None, description="True = warranty end date is in the past OR status is expired"),
    asset_group: str | None = Query(None, description="it_major|it_minor|office_equipment|non_it_machine"),
    q: str | None = Query(None, description="Tag, type, brand, model, serial number, SAP code"),
    limit: int = Query(50, le=500),
    offset: int = 0,
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_read_access),
):
    """Every asset. Admin / asset manager (or someone granted create-assets/create-AMC access, who needs to
    browse the inventory) - for a department's own assets see /assets/department, for your own see /assets/mine."""
    from datetime import date as _date, timedelta as _td
    import json as _json
    stmt = select(Asset)
    # Auto-restrict by permission scope when the user is not admin/asset_manager. The asset-group
    # restriction (from "Add New Assets") takes priority when set - that's this person's own asset
    # inventory scope. The AMC-category restriction only kicks in as a fallback for someone who has no
    # asset-group restriction of their own, so a pure AMC-contract creator can still browse the inventory
    # to pick which assets a contract covers. Without this priority, a person holding both permissions with
    # non-overlapping scopes (e.g. assets restricted to "it_major", AMC restricted to "non_it" categories)
    # would see the union of both instead of just their actual asset-management scope.
    if not (user.role == "admin" or user.is_asset_manager):
        if user.can_create_assets and user.create_asset_groups and not asset_group:
            try:
                allowed_groups = _json.loads(user.create_asset_groups) if isinstance(user.create_asset_groups, str) else user.create_asset_groups
            except Exception:
                allowed_groups = []
            if allowed_groups:
                stmt = stmt.where(Asset.asset_group.in_(allowed_groups))
        elif user.can_create_amc and user.amc_category and not category:
            try:
                allowed_cats = _json.loads(user.amc_category) if isinstance(user.amc_category, str) else user.amc_category
            except Exception:
                allowed_cats = []
            if allowed_cats:
                stmt = stmt.where(Asset.category.in_(allowed_cats))
    if type:
        stmt = stmt.where(Asset.type == type)
    if category:
        stmt = stmt.where(Asset.category == category)
    if asset_class:
        stmt = stmt.where(Asset.asset_class == asset_class)
    if status:
        stmt = stmt.where(Asset.status == status)
    if warranty_expiring:
        today = _date.today()
        soon = today + _td(days=30)
        stmt = stmt.where(Asset.warranty_end >= today, Asset.warranty_end <= soon, Asset.status != 'expired')
    if warranty_expired:
        today = _date.today()
        stmt = stmt.where(or_(Asset.status == 'expired', Asset.warranty_end < today))
    if asset_group:
        stmt = stmt.where(Asset.asset_group == asset_group)
    if department:
        stmt = stmt.where(func.lower(Asset.department) == department.strip().lower())
    if assigned_to_id:
        stmt = stmt.where(Asset.assigned_to_id == assigned_to_id)
    if vendor_id:
        stmt = stmt.where(Asset.vendor_id == vendor_id)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(
            Asset.type.ilike(like), Asset.brand.ilike(like), Asset.model.ilike(like),
            Asset.serial_number.ilike(like), Asset.sap_product_code.ilike(like),
        ))
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    rows = db.scalars(stmt.order_by(Asset.created_at.desc()).limit(limit).offset(offset)).unique().all()
    return AssetPage(total=total, items=[_out(a) for a in rows])


@router.get("/mine", response_model=list[AssetOut])
def my_assets(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Assets assigned to me right now - what "My Assets" shows."""
    rows = db.scalars(
        select(Asset).where(Asset.assigned_to_id == user.id, Asset.is_archived.is_(False)).order_by(Asset.type)
    ).unique().all()
    return [_out(a) for a in rows]


@router.get("/mine/amc", response_model=list[MyAssetAmcOut])
def my_assets_amc(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """AMC contracts covering assets assigned to me right now, with their expiry - what the "Assets" tab
    on a regular user's / support member's own Dashboard shows for "AMC expiration"."""
    rows = db.scalars(
        select(Asset).where(Asset.assigned_to_id == user.id, Asset.is_archived.is_(False)).order_by(Asset.type)
    ).unique().all()
    today = _today()
    out: list[MyAssetAmcOut] = []
    for a in rows:
        for c in a.amc_contracts:
            days = (c.end_date - today).days
            out.append(MyAssetAmcOut(
                asset_id=a.id, asset_tag=asset_tag(a.id), asset_type=a.type,
                amc_id=c.id, amc_code=amc_code(c.id), title=c.title, sap_code=c.sap_code,
                end_date=c.end_date, status=c.status,
                is_expired=c.status == "active" and days < 0,
                is_expiring_soon=c.status == "active" and 0 <= days <= EXPIRY_WARNING_DAYS,
            ))
    return out


@router.get("/mine/{asset_id}", response_model=AssetDetail)
def my_asset_detail(asset_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Full details (specs, history, AMC coverage) of one of MY OWN assigned assets. Every role - user,
    support, HOD, admin - can always see the full detail of an asset assigned to them; the old
    "View full details of assigned assets" admin permission no longer gates this (it only ever applied to
    someone's own assets anyway, so withholding it served no one)."""
    a = db.get(Asset, asset_id)
    # Ownership comes first: an asset that isn't mine is 404 regardless of role, so this endpoint never
    # reveals whether an asset id exists or who it belongs to.
    if not a or a.assigned_to_id != user.id:
        raise HTTPException(404, "Asset not found")
    return _detail(a, db)


@router.get("/department", response_model=list[AssetOut])
def department_assets(db: Session = Depends(get_db), user: User = Depends(require_hod)):
    """Every asset the HOD can see: assets their department OWNS (wherever currently assigned - lent out
    or not), assets currently sitting in their department that another department owns ("assigned from
    [department]" on the frontend), and - as a safety net for anything assigned before `department` was
    kept in sync with the assignee - anything actually assigned to one of their own people, whatever
    department the asset record itself says. Compare each row's `owner_department` to `department`
    client-side to tell "owned" from "on loan" apart and show the view-only incoming ones correctly."""
    if not user.department:
        return []
    dept = user.department.strip().lower()
    assignee = aliased(User)
    rows = db.scalars(
        select(Asset)
        .outerjoin(assignee, Asset.assigned_to_id == assignee.id)
        .where(
            Asset.is_archived.is_(False),
            or_(
                func.lower(Asset.department) == dept,
                func.lower(func.coalesce(Asset.owner_department, Asset.department)) == dept,
                func.lower(assignee.department) == dept,
            ),
        )
        .order_by(Asset.type)
    ).unique().all()
    return [_out(a) for a in rows]


@router.get("/department/people", response_model=list[UserBrief])
def department_people(db: Session = Depends(get_db), user: User = Depends(require_hod)):
    """People in the HOD's own department, approved - for the "assign to" picker on Department Assets.
    A HOD never reaches the admin user list, so this is the narrow slice they're allowed instead.
    Registered before /department/{asset_id} so "people" is never swallowed as an asset id."""
    rows = db.scalars(
        select(User).where(
            User.account_status == "approved",
            func.lower(User.department) == user.department.strip().lower(),
        ).order_by(User.name)
    ).all()
    return [UserBrief(id=u.id, name=u.name, email=u.email) for u in rows]


@router.get("/department/{asset_id}", response_model=AssetDetail)
def department_asset_detail(asset_id: int, db: Session = Depends(get_db), user: User = Depends(require_hod)):
    """Full detail (specs, history, AMC coverage) of one asset the HOD's department owns or currently has
    on loan. Writable only when they own it - see _can_hod_assign/_can_hod_transfer, used by the write
    endpoints below, for the exact rule; the frontend shows "View only" when it doesn't apply."""
    a = db.get(Asset, asset_id)
    if not a or not _sees_asset(a, user.department):
        raise HTTPException(404, "Asset not found")
    return _detail(a, db)


def _amc_out_light(c: AMCContract) -> AMCContractOut:
    """A lighter mirror of amc.py's own _out() helper, kept local to this module to avoid an import cycle
    (amc.py already imports _sees_asset from here, so the dependency only runs one way). Used only by the
    users-overview endpoints below."""
    today = _today()
    days = (c.end_date - today).days
    return AMCContractOut(
        id=c.id, code=amc_code(c.id), vendor=_vendor_brief(c.vendor), title=c.title, contract_no=c.contract_no,
        sap_code=c.sap_code,
        assets=[AssetBrief(id=a.id, tag=asset_tag(a.id), type=a.type, brand=a.brand, model=a.model,
                            sap_product_code=a.sap_product_code) for a in c.assets],
        contract_type=c.contract_type, start_date=c.start_date, end_date=c.end_date, renewal_date=c.renewal_date,
        annual_cost=c.annual_cost, payment_terms=c.payment_terms, visits_included=c.visits_included,
        reminder_days=c.reminder_days, reminder_emails=c.reminder_emails, status=c.status,
        renewed_from_id=c.renewed_from_id, notes=c.notes, created_at=c.created_at,
        days_to_expiry=days, is_expired=days < 0,
        is_expiring_soon=c.status == "active" and 0 <= days <= EXPIRY_WARNING_DAYS,
    )


@router.get("/users-overview", response_model=list[UserAssetSummary])
def users_assets_overview(db: Session = Depends(get_db), _: User = Depends(require_asset_read_access)):
    """Every approved user with how many assets are assigned to them and how many distinct AMC contracts
    cover any of those assets - the admin-facing 'Users x Assets/AMC' table, so coverage can be audited
    person by person instead of filtering the Assets and AMC lists one person at a time. Registered before
    /{asset_id} so the literal path "users-overview" is never swallowed as an asset id."""
    users = db.scalars(select(User).where(User.account_status == "approved").order_by(User.name)).all()
    assets = db.scalars(select(Asset).where(Asset.assigned_to_id.is_not(None), Asset.is_archived.is_(False))).all()
    by_user: dict[int, list[Asset]] = {}
    for a in assets:
        by_user.setdefault(a.assigned_to_id, []).append(a)
    out = []
    for u in users:
        their_assets = by_user.get(u.id, [])
        amc_ids = {c.id for a in their_assets for c in a.amc_contracts}
        out.append(UserAssetSummary(
            id=u.id, name=u.name, email=u.email, department=u.department, role=u.role,
            asset_count=len(their_assets), amc_count=len(amc_ids),
        ))
    return out


@router.get("/users-overview/export")
def export_users_overview(db: Session = Depends(get_db), _: User = Depends(require_asset_read_access)):
    """The 'Assets & AMC by User' table as a readable .xlsx - same rows as /users-overview, same
    columns as the on-screen table. Registered before /users-overview/{user_id} so "export" is never
    swallowed as a user id."""
    rows = users_assets_overview(db=db, _=_)
    return Response(
        content=build_users_overview_export(rows), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="users-assets-amc-export.xlsx"'},
    )


@router.get("/users-overview/{user_id}", response_model=UserAssetOverview)
def user_assets_overview(user_id: int, db: Session = Depends(get_db), _: User = Depends(require_asset_read_access)):
    """Drill-down for one row of the table above: this person's assigned assets, and every AMC contract
    covering any of them - shown in the side panel/detail tab when an admin clicks that user's row."""
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found")
    assets = db.scalars(
        select(Asset).where(Asset.assigned_to_id == user_id, Asset.is_archived.is_(False)).order_by(Asset.type)
    ).all()
    contracts: dict[int, AMCContract] = {}
    for a in assets:
        for c in a.amc_contracts:
            contracts[c.id] = c
    return UserAssetOverview(
        id=u.id, name=u.name, email=u.email, department=u.department, role=u.role,
        assets=[_out(a) for a in assets],
        amc_contracts=[_amc_out_light(c) for c in contracts.values()],
    )


@router.get("/dashboard", response_model=AssetDashboardOut)
def asset_dashboard(db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    """Admin-only overview: every user's assets - totals by status/type, and AMC contracts expiring soon.
    Also backs the AMC tab of the main admin dashboard (vendor/AMC counters, 15-day expiry list, recent
    AMC activity feed)."""
    today = _today()
    total = db.scalar(select(func.count()).select_from(Asset).where(Asset.is_archived.is_(False))) or 0
    by_status = [
        AssetStatusCount(status=s, count=c)
        for s, c in db.execute(
            select(Asset.status, func.count()).where(Asset.is_archived.is_(False)).group_by(Asset.status)
        ).all()
    ]
    by_type = [
        AssetTypeCount(type=t, count=c)
        for t, c in db.execute(
            select(Asset.type, func.count()).where(Asset.is_archived.is_(False)).group_by(Asset.type).order_by(func.count().desc())
        ).all()
    ]

    def _brief(c: AMCContract, days: int) -> AMCContractOut:
        return AMCContractOut(
            id=c.id, code=amc_code(c.id), vendor=_vendor_brief(c.vendor), title=c.title,
            assets=[], contract_type=c.contract_type, start_date=c.start_date, end_date=c.end_date,
            annual_cost=c.annual_cost, visits_included=c.visits_included, status=c.status,
            renewed_from_id=c.renewed_from_id, notes=c.notes, created_at=c.created_at,
            days_to_expiry=days, is_expiring_soon=0 <= days <= EXPIRY_WARNING_DAYS, is_expired=days < 0,
        )

    all_contracts = db.scalars(select(AMCContract)).unique().all()
    active = [c for c in all_contracts if c.status == "active"]

    expiring, expiring_15, pending_amc, expired_amc = [], [], 0, 0
    for c in active:
        days = (c.end_date - today).days
        if days < 0:
            expired_amc += 1
        elif c.start_date > today:
            pending_amc += 1
        if 0 <= days <= EXPIRY_WARNING_DAYS:
            expiring.append(_brief(c, days))
        if 0 <= days <= 15:
            expiring_15.append(_brief(c, days))
    expiring.sort(key=lambda c: c.days_to_expiry)
    expiring_15.sort(key=lambda c: c.days_to_expiry)

    total_vendors = db.scalar(select(func.count()).select_from(Vendor)) or 0
    inactive_amc = sum(1 for c in all_contracts if c.status in ("cancelled", "renewed"))

    # Three mutually-exclusive buckets over the active-status contracts, for the "contract health" pie:
    # expired (past end date already), expiring soon (within the warning window), healthy (everything else).
    healthy_amc, expiring_soon_amc = 0, 0
    for c in active:
        days = (c.end_date - today).days
        if days < 0:
            continue  # already counted in expired_amc above
        if days <= EXPIRY_WARNING_DAYS:
            expiring_soon_amc += 1
        else:
            healthy_amc += 1

    vendor_by_type = [
        VendorTypeCount(type=t, count=c)
        for t, c in db.execute(select(Vendor.vendor_type, func.count()).group_by(Vendor.vendor_type)).all()
    ]

    # Renewal workload for the next 6 calendar months: how many active, not-yet-expired contracts end in
    # each one - lets an admin see renewal/budget pressure building up before it arrives.
    amc_renewals_by_month = []
    cursor = date(today.year, today.month, 1)
    for _ in range(6):
        month_end = date(cursor.year, cursor.month, monthrange(cursor.year, cursor.month)[1])
        count = sum(1 for c in active if (c.end_date - today).days >= 0 and cursor <= c.end_date <= month_end)
        amc_renewals_by_month.append(AMCRenewalMonthPoint(period=cursor.strftime("%Y-%m"), count=count))
        cursor = date(cursor.year + (cursor.month == 12), cursor.month % 12 + 1, 1)

    recent_rows = db.execute(
        select(AMCContractHistory, AMCContract)
        .join(AMCContract, AMCContractHistory.contract_id == AMCContract.id)
        .order_by(AMCContractHistory.created_at.desc())
        .limit(20)
    ).all()
    recent_amc_activity = [
        AMCActivityItem(
            id=h.id, contract_id=c.id, contract_code=amc_code(c.id), contract_title=c.title,
            event=h.event, by_user_name=h.by_user_name, created_at=h.created_at,
        )
        for h, c in recent_rows
    ]

    return AssetDashboardOut(
        total_assets=total, by_status=by_status, by_type=by_type,
        amc_expiring_count=len(expiring), amc_expiring=expiring,
        total_vendors=total_vendors, total_amc=len(all_contracts),
        pending_amc=pending_amc, expired_amc=expired_amc, inactive_amc=inactive_amc,
        amc_expiring_15_count=len(expiring_15), amc_expiring_15=expiring_15,
        recent_amc_activity=recent_amc_activity,
        healthy_amc=healthy_amc, expiring_soon_amc=expiring_soon_amc,
        vendor_by_type=vendor_by_type, amc_renewals_by_month=amc_renewals_by_month,
    )


@router.get("/{asset_id}", response_model=AssetDetail)
def get_asset(asset_id: int, db: Session = Depends(get_db), user: User = Depends(require_asset_read_access)):
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    if not _asset_in_scope(user, a):
        raise HTTPException(403, "You do not have permission to view this asset")
    return _detail(a, db)


def _new_asset(db: Session, data: AssetIn, user: User) -> Asset:
    if data.vendor_id and not db.get(Vendor, data.vendor_id):
        raise HTTPException(404, "Vendor not found")
    if data.assigned_to_id and not db.get(User, data.assigned_to_id):
        raise HTTPException(404, "User not found")
    assignee = db.get(User, data.assigned_to_id) if data.assigned_to_id else None
    # owner_department is always the purchasing department as chosen here; `department` (where it
    # currently sits) follows the assignee instead when one is given and their department differs -
    # otherwise it would be filed under the purchasing department while actually sitting with someone
    # else's team, and that team would never see it on their own Department Assets page.
    owner_dept = (data.department or '').strip() or None
    current_department = (assignee.department if assignee and assignee.department else None) or owner_dept
    _type = data.type.strip()
    _grp, _cat, _cls = asset_group_for_type(_type)
    a = Asset(
        type=_type, asset_group=_grp, category=_cat, asset_class=_cls,
        brand=data.brand, model=data.model, serial_number=data.serial_number,
        sap_product_code=data.sap_product_code, purchase_date=data.purchase_date, purchase_cost=data.purchase_cost,
        invoice_no=data.invoice_no,
        vendor_id=data.vendor_id, warranty_start=data.warranty_start, warranty_end=data.warranty_end,
        warranty_reminder_days=data.warranty_reminder_days, warranty_reminder_emails=data.warranty_reminder_emails,
        status=data.status.value,
        assigned_to_id=data.assigned_to_id, department=current_department, owner_department=owner_dept, location=data.location,
        assigned_date=_today() if data.assigned_to_id else None,
        specs=data.specs, os_name=data.os_name,
        license_key=data.license_key, notes=data.notes,
    )
    db.add(a)
    db.flush()
    _log(db, a, "Added to inventory", user)
    if assignee:
        _log(db, a, f"Assigned to {assignee.name}", user)
        if not _dept_eq(current_department, data.department):
            _log(db, a, f"Follows {assignee.name} - department set to {current_department}"
                        + (f" (purchased for {data.department})" if data.department else ""), user)
        notify(db, assignee.id, f"New asset assigned to you: {asset_tag(a.id)}",
               f"{a.type}{f' · {a.brand}' if a.brand else ''} is now yours.", "/my-assets", actor_id=user.id)
    return a


@router.post("", response_model=AssetOut, status_code=201)
def create_asset(data: AssetIn, db: Session = Depends(get_db), user: User = Depends(require_asset_creator)):
    a = _new_asset(db, data, user)
    db.commit()
    return _out(a)


@router.post("/create-with-attachment", response_model=AssetOut, status_code=201)
def create_asset_with_attachment(
    type: str = Form(...),
    brand: str | None = Form(None),
    model: str | None = Form(None),
    serial_number: str | None = Form(None),
    sap_product_code: str = Form(...),
    purchase_date: date | None = Form(None),
    purchase_cost: float | None = Form(None),
    invoice_no: str | None = Form(None),
    vendor_id: int | None = Form(None),
    warranty_start: date | None = Form(None),
    warranty_end: date | None = Form(None),
    warranty_reminder_days: str | None = Form(None),
    warranty_reminder_emails: str | None = Form(None),
    status: str = Form("in_store"),
    assigned_to_id: int | None = Form(None),
    department: str | None = Form(None),
    location: str | None = Form(None),
    specs: str | None = Form(None),
    os_name: str | None = Form(None),
    license_key: str | None = Form(None),
    notes: str | None = Form(None),
    file: UploadFile | None = File(None, description="Optional invoice / warranty card attachment"),
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_creator),
):
    """Create an asset and optionally attach its invoice/warranty card in the same form submission."""
    if not sap_product_code.strip():
        raise HTTPException(400, "SAP product code is required")
    data = AssetIn(
        type=type, brand=brand, model=model, serial_number=serial_number, sap_product_code=sap_product_code.strip(),
        purchase_date=purchase_date, purchase_cost=purchase_cost, invoice_no=invoice_no, vendor_id=vendor_id,
        warranty_start=warranty_start, warranty_end=warranty_end, warranty_reminder_days=warranty_reminder_days,
        warranty_reminder_emails=warranty_reminder_emails,
        status=status, assigned_to_id=assigned_to_id, department=department,
        location=location, specs=specs, os_name=os_name,
        license_key=license_key, notes=notes,
    )
    a = _new_asset(db, data, user)
    if file and file.filename:
        saved = upload_asset_file(file, asset_tag=a.tag, label=a.tag)
        attachment = AssetAttachment(
            asset_id=a.id, uploaded_by_id=user.id, uploaded_by_name=user.name,
            filename=saved["filename"], content_type=saved["content_type"], size=saved["size"], storage_ref=saved["ref"],
        )
        db.add(attachment)
        _log(db, a, f"Attachment added at creation: {saved['filename']}", user)
    db.commit()
    db.refresh(a)
    return _out(a)


@router.delete("/{asset_id}", status_code=204)
def delete_asset(asset_id: int, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    """Permanently deletes an asset. If it is covered by any AMC contract(s), it is first unlinked from
    each of them (with a history entry on the contract explaining why) rather than being blocked - the
    contract itself is left in place in case it still covers other assets."""
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    tag = asset_tag(a.id)
    for c in list(a.amc_contracts):
        c.assets = [x for x in c.assets if x.id != a.id]
        db.add(AMCContractHistory(
            contract_id=c.id, event=f"Asset {tag} removed from coverage (asset deleted)",
            by_user_id=user.id, by_user_name=user.name,
        ))
    for attachment in list(a.attachments):
        delete_image(attachment.storage_ref)
    db.delete(a)
    db.commit()
    return None


@router.patch("/{asset_id}", response_model=AssetOut)
def update_asset(asset_id: int, data: AssetUpdate, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    if data.vendor_id is not None and not db.get(Vendor, data.vendor_id):
        raise HTTPException(404, "Vendor not found")
    changed: list[str] = []
    if data.type is not None:
        new_type = data.type.strip()
        if new_type != a.type:
            changed.append(f"type: {a.type} → {new_type}")
        a.type = new_type
        _grp, _cat, _cls = asset_group_for_type(a.type)
        a.asset_group = _grp
        a.category = _cat
        a.asset_class = _cls
    if data.brand is not None:
        if data.brand != a.brand:
            changed.append(f"brand: {a.brand or '—'} → {data.brand or '—'}")
        a.brand = data.brand
    if data.model is not None:
        if data.model != a.model:
            changed.append(f"model: {a.model or '—'} → {data.model or '—'}")
        a.model = data.model
    if data.serial_number is not None:
        if data.serial_number != a.serial_number:
            changed.append(f"S/N: {a.serial_number or '—'} → {data.serial_number or '—'}")
        a.serial_number = data.serial_number
    if data.sap_product_code is not None:
        if data.sap_product_code != a.sap_product_code:
            changed.append(f"SAP code: {a.sap_product_code or '—'} → {data.sap_product_code or '—'}")
        a.sap_product_code = data.sap_product_code
    if data.purchase_date is not None:
        if data.purchase_date != a.purchase_date:
            changed.append("purchase date updated")
        a.purchase_date = data.purchase_date
    if data.purchase_cost is not None:
        if data.purchase_cost != a.purchase_cost:
            changed.append(f"cost: {a.purchase_cost or '—'} → {data.purchase_cost}")
        a.purchase_cost = data.purchase_cost
    if data.invoice_no is not None:
        if data.invoice_no != a.invoice_no:
            changed.append(f"invoice: {a.invoice_no or '—'} → {data.invoice_no or '—'}")
        a.invoice_no = data.invoice_no
    if data.vendor_id is not None:
        if data.vendor_id != a.vendor_id:
            changed.append("vendor updated")
        a.vendor_id = data.vendor_id
    if data.warranty_start is not None:
        if data.warranty_start != a.warranty_start:
            changed.append("warranty start updated")
        a.warranty_start = data.warranty_start
    if data.warranty_end is not None:
        if data.warranty_end != a.warranty_end:
            changed.append("warranty end updated")
        a.warranty_end = data.warranty_end
    if data.department is not None:
        new_dept = data.department.strip() or None
        if new_dept != a.owner_department:
            changed.append(f"department: {a.owner_department or '—'} → {new_dept or '—'}")
        a.owner_department = new_dept
        # Only move `department` (current location) when no person is currently holding it;
        # if there is an assignee, their own department is authoritative for `department`.
        if not a.assigned_to_id:
            a.department = new_dept
    if data.location is not None:
        new_loc = data.location or None
        if new_loc != a.location:
            changed.append(f"location: {a.location or '—'} → {new_loc or '—'}")
        a.location = new_loc
    if data.specs is not None:
        if data.specs != a.specs:
            changed.append("specs updated")
        a.specs = data.specs
    if data.os_name is not None:
        if data.os_name != a.os_name:
            changed.append(f"OS: {a.os_name or '—'} → {data.os_name or '—'}")
        a.os_name = data.os_name
    if data.license_key is not None:
        if data.license_key != a.license_key:
            changed.append("license key updated")
        a.license_key = data.license_key
    if data.notes is not None:
        if data.notes != a.notes:
            changed.append("notes updated")
        a.notes = data.notes
    if changed:
        _log(db, a, "Details updated: " + "; ".join(changed), user)
    db.commit()
    db.refresh(a)  # vendor_id may have changed; refresh so the stale cached `vendor` relationship updates
    return _out(a)


@router.patch("/{asset_id}/status", response_model=AssetOut)
def update_asset_status(asset_id: int, data: AssetStatusUpdate, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    if data.status.value != a.status:
        _log(db, a, f"Status changed from {a.status.replace('_', ' ')} to {data.status.value.replace('_', ' ')}", user)
        a.status = data.status.value
    db.commit()
    return _out(a)


@router.patch("/{asset_id}/warranty-reminder", response_model=AssetOut)
def set_warranty_reminder(asset_id: int, data: WarrantyReminderUpdate, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    """Set (or clear) the warranty expiry reminder schedule for an asset."""
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    if not a.warranty_end:
        raise HTTPException(400, "Asset has no warranty end date — set it first")
    a.warranty_reminder_days = data.reminder_days
    a.warranty_reminder_emails = data.reminder_emails
    a.warranty_reminder_sent_days = None  # reset so reminders fire fresh with the new schedule
    db.commit()
    return _out(a)


@router.patch("/{asset_id}/assign", response_model=AssetOut)
def assign_asset(
    asset_id: int, data: AssetAssign, bg: BackgroundTasks,
    db: Session = Depends(get_db), user: User = Depends(require_asset_writer),
):
    """Assign / transfer / unassign - every change is logged on the asset's history.

    Admin / asset manager: unrestricted. A HOD may only act on an asset their own department owns or
    currently has on loan, may only hand it to someone in their own department, and may only move its
    department if they own it (to anywhere) or are a custodian returning it to its real owner."""
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")

    hod_only = user.role == "hod" and not is_asset_staff(user)
    if hod_only:
        if not _can_hod_assign(a, user):
            raise HTTPException(403, "This asset is not yours to assign")
        if data.department is not None and data.department != a.department and not _can_hod_transfer(a, user, data.department):
            raise HTTPException(403, "You can only transfer this asset to the department that owns it")

    new_assignee = None
    if data.assigned_to_id:
        new_assignee = db.get(User, data.assigned_to_id)
        if not new_assignee:
            raise HTTPException(404, "User not found")
        if hod_only and not _dept_eq(new_assignee.department, user.department):
            raise HTTPException(403, "You can only assign this to someone in your own department")

    old_assignee_id = a.assigned_to_id
    old_assignee = a.assigned_to  # capture before we change the relationship
    if data.assigned_to_id != old_assignee_id:
        if not data.assigned_to_id:
            _log(db, a, f"Unassigned from {a.assigned_to.name}" if a.assigned_to else "Unassigned", user)
        elif not old_assignee_id:
            _log(db, a, f"Assigned to {new_assignee.name}", user)
        else:
            _log(db, a, f"Reassigned from {a.assigned_to.name} to {new_assignee.name}", user)
        a.assigned_to_id = data.assigned_to_id
        # a newly-assigned asset is naturally "in use"; freeing it up goes back to the spares pool
        a.status = "in_use" if data.assigned_to_id else "in_store"
        a.assigned_date = _today() if data.assigned_to_id else None
        if data.assigned_to_id:
            notify(db, data.assigned_to_id, f"New asset assigned to you: {asset_tag(a.id)}",
                   f"{a.type}{f' · {a.brand}' if a.brand else ''} is now yours.", "/my-assets", actor_id=user.id)
            bg.add_task(mail.notify_asset_assigned, new_assignee.email, new_assignee.name, asset_tag(a.id), a.type, a.brand, a.model)
        elif old_assignee and old_assignee.email:
            # asset revoked — tell the person who was holding it
            bg.add_task(mail.notify_asset_revoked, old_assignee.email, old_assignee.name, asset_tag(a.id), a.type, a.brand, a.model, user.name)

    if data.department is not None:
        # an explicit department always wins - someone deliberately chose it in this same call
        _move_department(db, a, data.department, user)
    elif new_assignee and new_assignee.department and not _dept_eq(new_assignee.department, a.department):
        # no department was given, but the asset is being handed to someone who sits in a different one -
        # the asset follows the person it's actually with, so their own department can see and manage it,
        # rather than staying filed under wherever it happened to be bought/stored before.
        _move_department(db, a, new_assignee.department, user, reason=f"follows {new_assignee.name}")

    if data.location is not None and data.location != a.location:
        _log(db, a, f"Moved to {data.location or '(no location set)'}", user)
        a.location = data.location

    db.commit()
    # the session doesn't expire attributes on commit, so the already-loaded `assigned_to`
    # relationship (cached from the initial fetch) won't reflect a just-changed assigned_to_id
    # without an explicit refresh
    db.refresh(a)
    return _out(a)


@router.post("/{asset_id}/attachments", response_model=AssetAttachmentOut, status_code=201)
def add_attachment(
    asset_id: int,
    file: UploadFile = File(..., description="Invoice / warranty card - PDF, JPEG, PNG or WebP"),
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_manager),
):
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    saved = upload_asset_file(file, asset_tag=a.tag, label=a.tag)
    x = AssetAttachment(
        asset_id=a.id, uploaded_by_id=user.id, uploaded_by_name=user.name,
        filename=saved["filename"], content_type=saved["content_type"], size=saved["size"], storage_ref=saved["ref"],
    )
    db.add(x)
    _log(db, a, f"Attachment added: {saved['filename']}", user)
    db.commit()
    return AssetAttachmentOut(id=x.id, filename=x.filename, content_type=x.content_type, size=x.size,
                               uploaded_by_name=x.uploaded_by_name, created_at=x.created_at)


@router.get("/{asset_id}/attachments/{attachment_id}")
def download_attachment(asset_id: int, attachment_id: int, db: Session = Depends(get_db), _: User = Depends(require_asset_read_access)):
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    x = next((i for i in a.attachments if i.id == attachment_id), None)
    if not x:
        raise HTTPException(404, "Attachment not found")
    data = image_bytes(x.storage_ref)
    if data is None:
        raise HTTPException(502, "The file could not be loaded right now")
    safe = x.filename.replace('"', "").replace("\r", "").replace("\n", "")
    return Response(
        content=data, media_type=x.content_type,
        headers={"Content-Disposition": f'inline; filename="{safe}"', "Cache-Control": "private, max-age=3600",
                 "X-Content-Type-Options": "nosniff"},
    )


@router.delete("/{asset_id}/attachments/{attachment_id}", response_model=AssetOut)
def remove_attachment(asset_id: int, attachment_id: int, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    x = next((i for i in a.attachments if i.id == attachment_id), None)
    if not x:
        raise HTTPException(404, "Attachment not found")
    delete_image(x.storage_ref)  # best effort: the record is removed either way
    a.attachments.remove(x)
    _log(db, a, f"Attachment removed: {x.filename}", user)
    db.commit()
    db.refresh(a)
    return _out(a)


# ---------------------------------------------------------------- Repair & Maintenance
@router.get("/{asset_id}/repairs", response_model=list[AssetRepairOut])
def list_repairs(asset_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    rows = db.scalars(select(AssetRepair).where(AssetRepair.asset_id == asset_id).order_by(AssetRepair.date.desc())).all()
    return [AssetRepairOut(id=r.id, asset_id=r.asset_id, repair_type=r.repair_type, date=r.date,
        description=r.description, done_by=r.done_by, cost=r.cost, status=r.status,
        next_due=r.next_due, notes=r.notes, created_at=r.created_at,
        created_by_id=r.created_by_id, created_by_name=r.created_by_name) for r in rows]


@router.post("/{asset_id}/repairs", response_model=AssetRepairOut, status_code=201)
def add_repair(asset_id: int, data: AssetRepairIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = db.get(Asset, asset_id)
    if not a:
        raise HTTPException(404, "Asset not found")
    is_manager = user.role == "admin" or bool(user.is_asset_manager)
    is_assigned = a.assigned_to_id == user.id
    if not is_manager and not is_assigned and not user.can_create_assets:
        raise HTTPException(403, "Not authorised")
    r = AssetRepair(asset_id=asset_id, repair_type=data.repair_type, date=data.date,
        description=data.description, done_by=data.done_by, cost=data.cost,
        status=data.status, next_due=data.next_due, notes=data.notes,
        created_by_id=user.id, created_by_name=user.name)
    db.add(r)
    _log(db, a, f"{data.repair_type.capitalize()} logged: {data.description[:80]}", user)
    db.commit()
    db.refresh(r)
    return AssetRepairOut(id=r.id, asset_id=r.asset_id, repair_type=r.repair_type, date=r.date,
        description=r.description, done_by=r.done_by, cost=r.cost, status=r.status,
        next_due=r.next_due, notes=r.notes, created_at=r.created_at,
        created_by_id=r.created_by_id, created_by_name=r.created_by_name)


@router.patch("/{asset_id}/repairs/{repair_id}", response_model=AssetRepairOut)
def update_repair(asset_id: int, repair_id: int, data: dict, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    r = db.scalar(select(AssetRepair).where(AssetRepair.id == repair_id, AssetRepair.asset_id == asset_id))
    if not r:
        raise HTTPException(404, "Repair record not found")
    is_manager = user.role == "admin" or bool(user.is_asset_manager)
    if not is_manager and r.created_by_id != user.id:
        raise HTTPException(403, "You do not have permission to do this")
    for field in ("repair_type", "date", "description", "done_by", "cost", "status", "next_due", "notes"):
        if field not in data:
            continue
        val = data[field]
        if field in ("date", "next_due"):
            val = date.fromisoformat(val) if val else None
        elif field not in ("repair_type", "description", "status"):
            val = val or None
        setattr(r, field, val)
    db.commit()
    db.refresh(r)
    return AssetRepairOut(id=r.id, asset_id=r.asset_id, repair_type=r.repair_type, date=r.date,
        description=r.description, done_by=r.done_by, cost=r.cost, status=r.status,
        next_due=r.next_due, notes=r.notes, created_at=r.created_at,
        created_by_id=r.created_by_id, created_by_name=r.created_by_name)


@router.delete("/{asset_id}/repairs/{repair_id}", status_code=204)
def delete_repair(asset_id: int, repair_id: int, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    r = db.scalar(select(AssetRepair).where(AssetRepair.id == repair_id, AssetRepair.asset_id == asset_id))
    if not r:
        raise HTTPException(404, "Repair record not found")
    db.delete(r)
    db.commit()
