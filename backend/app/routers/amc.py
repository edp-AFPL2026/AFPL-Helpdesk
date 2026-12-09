import re
from datetime import date, timezone, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.brand import amc_code, asset_tag
from app.database import get_db
from app.deps import get_current_user, is_asset_staff, require_amc_creator, require_amc_read_access, require_asset_manager, require_hod
from app.models import AMCContract, AMCContractAttachment, AMCContractHistory, AMCServiceVisit, Asset, User, Vendor
from app.routers.assets import _sees_asset
from app.schemas import (
    AMCContractAttachmentOut, AMCContractDetail, AMCContractHistoryOut, AMCContractIn, AMCContractOut,
    AMCContractPage, AMCContractUpdate, AMCRenewIn, AMCServiceVisitIn, AMCServiceVisitOut, AssetBrief, VendorBrief,
)
from app.services.amc_import import build_export as build_amc_export, build_template as build_amc_import_template, import_amc_contracts
from app.services import email as mail
from app.services.notifications import notify
from app.services.storage import delete_image, image_bytes, upload_amc_bill

router = APIRouter(prefix="/api/amc", tags=["AMC Contracts"])

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
EXPIRY_WARNING_DAYS = 30  # a contract is "expiring soon" from this many days out


def _vendor_brief(v: Vendor) -> VendorBrief:
    return VendorBrief(id=v.id, code=v.code, name=v.name, sap_code=v.sap_code)


def _asset_brief(a: Asset) -> AssetBrief:
    return AssetBrief(id=a.id, tag=asset_tag(a.id), type=a.type, brand=a.brand, model=a.model, sap_product_code=a.sap_product_code)


def _notify_coverage(db: Session, c: AMCContract, assets: list[Asset], user: User, bg: BackgroundTasks | None = None) -> None:
    """Tells anyone whose own asset just got AMC coverage: a bell notification always, and (when `bg` is given)
    an email with the asset(s) and AMC details too."""
    by_user: dict[int, list[Asset]] = {}
    for a in assets:
        if a.assigned_to_id:
            by_user.setdefault(a.assigned_to_id, []).append(a)
    for uid, their_assets in by_user.items():
        notify(db, uid, f"AMC coverage added: {amc_code(c.id)}",
               f"{c.title} now covers your asset. Ends {c.end_date.strftime('%d %b %Y')}.", "/my-assets/amc", actor_id=user.id)
        if bg is not None:
            owner = their_assets[0].assigned_to
            bg.add_task(
                mail.notify_amc_coverage, owner.email, owner.name, amc_code(c.id), c.title, c.vendor.name,
                c.end_date.strftime("%d %b %Y"), [asset_tag(a.id) for a in their_assets],
            )


def _clean_reminder_emails(v: str) -> str:
    """Normalizes a required, comma-separated list of reminder-recipient emails; 400s on anything invalid."""
    parts = [p.strip() for p in v.split(",") if p.strip()]
    if not parts:
        raise HTTPException(400, "At least one reminder email is required")
    bad = [p for p in parts if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", p)]
    if bad:
        raise HTTPException(400, f"Not a valid email address: {', '.join(bad)}")
    return ", ".join(parts)


def _out(c: AMCContract, today: date) -> AMCContractOut:
    days = (c.end_date - today).days
    return AMCContractOut(
        id=c.id, code=amc_code(c.id), vendor=_vendor_brief(c.vendor), title=c.title, contract_no=c.contract_no,
        sap_code=c.sap_code,
        assets=[_asset_brief(a) for a in c.assets], contract_type=c.contract_type,
        start_date=c.start_date, end_date=c.end_date, renewal_date=c.renewal_date,
        annual_cost=c.annual_cost, payment_terms=c.payment_terms,
        visits_included=c.visits_included, reminder_days=c.reminder_days, reminder_emails=c.reminder_emails, status=c.status,
        renewed_from_id=c.renewed_from_id, notes=c.notes, created_at=c.created_at,
        days_to_expiry=days, is_expired=days < 0,
        is_expiring_soon=c.status == "active" and 0 <= days <= EXPIRY_WARNING_DAYS,
    )


def _detail(c: AMCContract, today: date) -> AMCContractDetail:
    base = _out(c, today).model_dump()
    return AMCContractDetail(
        **base,
        visits=[
            AMCServiceVisitOut(id=v.id, visit_date=v.visit_date, technician=v.technician, work_done=v.work_done,
                                logged_by_name=v.logged_by_name, created_at=v.created_at)
            for v in c.visits
        ],
        attachments=[
            AMCContractAttachmentOut(id=a.id, filename=a.filename, content_type=a.content_type, size=a.size,
                                      uploaded_by_name=a.uploaded_by_name, created_at=a.created_at)
            for a in c.attachments
        ],
        history=[
            AMCContractHistoryOut(id=h.id, event=h.event, by_user_name=h.by_user_name, created_at=h.created_at)
            for h in c.history
        ],
    )


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _log(db: Session, contract: AMCContract, event: str, user: User) -> None:
    db.add(AMCContractHistory(contract_id=contract.id, event=event[:200], by_user_id=user.id, by_user_name=user.name))


def _resolve_assets(db: Session, asset_ids: list[int]) -> list[Asset]:
    if not asset_ids:
        return []
    assets = db.scalars(select(Asset).where(Asset.id.in_(asset_ids))).unique().all()
    found = {a.id for a in assets}
    missing = [i for i in asset_ids if i not in found]
    if missing:
        raise HTTPException(404, f"Asset(s) not found: {', '.join(str(i) for i in missing)}")
    return assets


@router.get("", response_model=AMCContractPage)
def list_contracts(
    vendor_id: int | None = None,
    status: str | None = None,
    expiring_soon: bool = False,
    department: str | None = None,
    assigned_to_id: int | None = None,
    q: str | None = Query(None, description="Title, vendor name, asset tag"),
    limit: int = Query(50, le=200),
    offset: int = 0,
    db: Session = Depends(get_db),
    _: User = Depends(require_amc_read_access),
):
    today = _today()
    stmt = select(AMCContract)
    if vendor_id:
        stmt = stmt.where(AMCContract.vendor_id == vendor_id)
    if status:
        stmt = stmt.where(AMCContract.status == status)
    if department:
        stmt = stmt.join(AMCContract.assets).where(func.lower(Asset.department) == department.strip().lower()).distinct()
    if assigned_to_id:
        stmt = stmt.join(AMCContract.assets).where(Asset.assigned_to_id == assigned_to_id).distinct()
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.join(Vendor).where(AMCContract.title.ilike(like) | Vendor.name.ilike(like) | Vendor.sap_code.ilike(like))
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    rows = db.scalars(stmt.order_by(AMCContract.end_date).limit(limit).offset(offset)).unique().all()
    items = [_out(c, today) for c in rows]
    if expiring_soon:
        items = [i for i in items if i.is_expiring_soon]
        total = len(items)
    return AMCContractPage(total=total, items=items)


@router.get("/next-code")
def next_amc_code(db: Session = Depends(get_db), _: User = Depends(require_amc_creator)):
    """Preview the AMC number the next contract will get (e.g. "AMC-1001") - shown read-only on the Add
    AMC form, the same way Vendors shows its next vendor code. The final number comes from the saved row's
    database ID, so this is only a preview and could differ if another contract is created first."""
    next_id = (db.scalar(select(func.max(AMCContract.id))) or 0) + 1
    return {"code": amc_code(next_id)}


@router.get("/mine", response_model=list[AMCContractOut])
def my_contracts(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """AMC contracts that cover at least one asset assigned to me - what "My Assets" shows. Only the
    assets actually assigned to me are included in each contract's `assets` list, never the full scope."""
    today = _today()
    rows = db.scalars(
        select(AMCContract).join(AMCContract.assets).where(Asset.assigned_to_id == user.id)
    ).unique().all()
    out = []
    for c in rows:
        o = _out(c, today)
        o.assets = [a for a in o.assets if any(x.id == a.id and x.assigned_to_id == user.id for x in c.assets)]
        out.append(o)
    out.sort(key=lambda c: c.end_date)
    return out


@router.get("/mine/{contract_id}", response_model=AMCContractDetail)
def my_contract_detail(contract_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Full detail of one AMC contract that covers an asset assigned to me - history and visits included,
    but `assets` is narrowed to only the asset(s) actually assigned to me."""
    c = db.get(AMCContract, contract_id)
    if not c or not any(a.assigned_to_id == user.id for a in c.assets):
        raise HTTPException(404, "Contract not found")
    d = _detail(c, _today())
    d.assets = [a for a in d.assets if any(x.id == a.id and x.assigned_to_id == user.id for x in c.assets)]
    return d


@router.get("/department", response_model=list[AMCContractOut])
def department_contracts(db: Session = Depends(get_db), user: User = Depends(require_hod)):
    """Every AMC contract that covers at least one asset the HOD's department can see (owns, currently has
    on loan, or is simply assigned to one of their own people regardless of what the asset record's
    `department` says - see _sees_asset) - read-only; a HOD never edits an AMC contract, regardless of
    whose department owns the asset it covers."""
    dept = (user.department or "").strip().lower()
    today = _today()
    if not dept:
        return []
    all_contracts = db.scalars(select(AMCContract)).unique().all()
    out = [_out(c, today) for c in all_contracts if any(_sees_asset(a, user.department) for a in c.assets)]
    out.sort(key=lambda c: c.end_date)
    return out


@router.get("/department/{contract_id}", response_model=AMCContractDetail)
def department_contract_detail(contract_id: int, db: Session = Depends(get_db), user: User = Depends(require_hod)):
    """Full read-only detail of one AMC contract covering an asset the HOD's department can see."""
    c = db.get(AMCContract, contract_id)
    if not c or not any(_sees_asset(a, user.department) for a in c.assets):
        raise HTTPException(404, "Contract not found")
    return _detail(c, _today())


@router.get("/import-template")
def download_amc_import_template(_: User = Depends(require_amc_creator)):
    """A blank .xlsx (with an example row and a Read me sheet) to fill in and re-upload."""
    return Response(
        content=build_amc_import_template(), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="amc-import-template.xlsx"'},
    )


@router.post("/import")
def bulk_import_amc_contracts(
    file: UploadFile = File(..., description=".xlsx (the template) or .csv with the same columns"),
    db: Session = Depends(get_db),
    user: User = Depends(require_amc_creator),
):
    """Bulk-creates AMC contracts from a filled-in copy of the template. Each row is validated on its
    own, so a few bad rows do not stop the good ones."""
    return import_amc_contracts(db, file, user)


@router.get("/export")
def export_amc_contracts(db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    """Every AMC contract as a readable .xlsx report."""
    return Response(
        content=build_amc_export(db), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="amc-export.xlsx"'},
    )


@router.get("/{contract_id}", response_model=AMCContractDetail)
def get_contract(contract_id: int, db: Session = Depends(get_db), _: User = Depends(require_amc_read_access)):
    c = db.get(AMCContract, contract_id)
    if not c:
        raise HTTPException(404, "Contract not found")
    return _detail(c, _today())


def _amc_allowed_categories(user: User) -> list[str]:
    """Returns the list of allowed asset categories for this user's AMC creation, or [] meaning all."""
    if is_asset_staff(user) or not user.amc_category:
        return []
    import json as _json
    try:
        cats = _json.loads(user.amc_category) if isinstance(user.amc_category, str) else user.amc_category
        return cats if isinstance(cats, list) else []
    except Exception:
        return []


def _check_amc_category(user: User, assets: list) -> None:
    """Raise 403 if the user is restricted to specific AMC categories and any asset falls outside them."""
    allowed = _amc_allowed_categories(user)
    if not allowed:
        return
    bad = [a for a in assets if a.category not in allowed]
    if bad:
        labels = " & ".join("IT Assets" if c == "it" else "Non-IT Assets" for c in allowed)
        raise HTTPException(403, f"You are only allowed to create AMC contracts for {labels}. "
                                 f"Asset(s) {', '.join(a.tag for a in bad)} do not belong to that group.")


@router.post("", response_model=AMCContractOut, status_code=201)
def create_contract(data: AMCContractIn, bg: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(require_amc_creator)):
    vendor = db.get(Vendor, data.vendor_id)
    if not vendor:
        raise HTTPException(404, "Vendor not found")
    assets = _resolve_assets(db, data.asset_ids)
    _check_amc_category(user, assets)
    c = AMCContract(
        vendor_id=data.vendor_id, title=(data.title.strip() if data.title else f"{vendor.name} AMC"),
        contract_no=data.contract_no, sap_code=data.sap_code, contract_type=data.contract_type,
        start_date=data.start_date, end_date=data.end_date, renewal_date=data.renewal_date,
        annual_cost=data.annual_cost, payment_terms=data.payment_terms,
        visits_included=data.visits_included, reminder_days=data.reminder_days, reminder_emails=data.reminder_emails, notes=data.notes,
    )
    c.assets = assets
    db.add(c)
    db.flush()
    _log(db, c, "Contract created", user)
    _notify_coverage(db, c, assets, user, bg)
    db.commit()
    return _out(c, _today())


@router.post("/create-with-attachment", response_model=AMCContractOut, status_code=201)
def create_contract_with_attachment(
    bg: BackgroundTasks,
    vendor_id: int = Form(...),
    asset_ids: str = Form(""),
    contract_no: str | None = Form(None),
    sap_code: str = Form(...),
    contract_type: str | None = Form(None),
    start_date: date = Form(...),
    end_date: date = Form(...),
    renewal_date: date | None = Form(None),
    annual_cost: float | None = Form(None),
    payment_terms: str | None = Form(None),
    visits_included: int | None = Form(None),
    reminder_days: str | None = Form(None),
    reminder_emails: str = Form(...),
    notes: str | None = Form(None),
    file: UploadFile | None = File(None, description="Optional AMC agreement / bill attachment"),
    db: Session = Depends(get_db),
    user: User = Depends(require_amc_creator),
):
    """Create an AMC contract and optionally attach its document in the same form submission."""
    vendor = db.get(Vendor, vendor_id)
    if not vendor:
        raise HTTPException(404, "Vendor not found")
    if end_date <= start_date:
        raise HTTPException(400, "End date must be after the start date")
    if not sap_code.strip():
        raise HTTPException(400, "SAP code is required")
    try:
        ids = [int(value.strip()) for value in asset_ids.split(",") if value.strip()]
    except ValueError:
        raise HTTPException(400, "Asset IDs are invalid")
    assets = _resolve_assets(db, ids)
    _check_amc_category(user, assets)
    c = AMCContract(
        vendor_id=vendor_id, title=f"{vendor.name} AMC", contract_no=contract_no or None,
        sap_code=sap_code.strip(), contract_type=contract_type or None,
        start_date=start_date, end_date=end_date, renewal_date=renewal_date, annual_cost=annual_cost,
        payment_terms=payment_terms or None,
        visits_included=visits_included, reminder_days=reminder_days or None,
        reminder_emails=_clean_reminder_emails(reminder_emails), notes=notes or None,
    )
    c.assets = assets
    db.add(c)
    db.flush()
    if file and file.filename:
        saved = upload_amc_bill(file, vendor_name=vendor.name, label=c.code)
        attachment = AMCContractAttachment(
            contract_id=c.id, uploaded_by_id=user.id, uploaded_by_name=user.name,
            filename=saved["filename"], content_type=saved["content_type"], size=saved["size"], storage_ref=saved["ref"],
        )
        db.add(attachment)
        _log(db, c, f"Attachment added at creation: {saved['filename']}", user)
    _log(db, c, "Contract created", user)
    _notify_coverage(db, c, assets, user, bg)
    db.commit()
    db.refresh(c)
    return _out(c, _today())


@router.patch("/{contract_id}", response_model=AMCContractOut)
def update_contract(
    contract_id: int, data: AMCContractUpdate, bg: BackgroundTasks,
    db: Session = Depends(get_db), user: User = Depends(require_asset_manager),
):
    c = db.get(AMCContract, contract_id)
    if not c:
        raise HTTPException(404, "Contract not found")
    # The edit form always resends every field, changed or not, so each one is only logged - and only
    # written - when the new value actually differs from what's already saved; otherwise every save would
    # log "Updated: <every single field>" regardless of what the person actually touched.
    changed = []
    if data.vendor_id is not None and data.vendor_id != c.vendor_id:
        new_vendor = db.get(Vendor, data.vendor_id)
        if not new_vendor:
            raise HTTPException(404, "Vendor not found")
        old_vendor_name = c.vendor.name
        c.vendor_id = data.vendor_id
        changed.append(f"vendor changed from {old_vendor_name} to {new_vendor.name}")
    if data.title is not None and data.title.strip() != c.title:
        c.title = data.title.strip()
        changed.append("title")
    if data.contract_no is not None and data.contract_no != c.contract_no:
        c.contract_no = data.contract_no
        changed.append("contract number")
    if data.sap_code is not None and data.sap_code != c.sap_code:
        c.sap_code = data.sap_code
        changed.append("SAP code")
    if data.contract_type is not None and data.contract_type != c.contract_type:
        c.contract_type = data.contract_type
        changed.append("contract type")
    if data.asset_ids is not None and set(data.asset_ids) != {a.id for a in c.assets}:
        old_ids = {a.id for a in c.assets}
        c.assets = _resolve_assets(db, data.asset_ids)
        changed.append("covered assets")
        newly_covered = [a for a in c.assets if a.id not in old_ids]
        if newly_covered:
            _notify_coverage(db, c, newly_covered, user, bg)
    if data.start_date is not None and data.start_date != c.start_date:
        c.start_date = data.start_date
        changed.append("start date")
    if data.end_date is not None and data.end_date != c.end_date:
        c.end_date = data.end_date
        changed.append("end date")
    if c.end_date <= c.start_date:
        raise HTTPException(400, "End date must be after the start date")
    if data.renewal_date is not None and data.renewal_date != c.renewal_date:
        c.renewal_date = data.renewal_date
        changed.append("renewal date")
    if data.annual_cost is not None and data.annual_cost != c.annual_cost:
        c.annual_cost = data.annual_cost
        changed.append("annual cost")
    if data.payment_terms is not None and data.payment_terms != c.payment_terms:
        c.payment_terms = data.payment_terms
        changed.append("payment terms")
    if data.visits_included is not None and data.visits_included != c.visits_included:
        c.visits_included = data.visits_included
        changed.append("visits included")
    if data.reminder_days is not None and data.reminder_days != c.reminder_days:
        c.reminder_days = data.reminder_days
        changed.append("expiry reminder days")
    if data.reminder_emails is not None and data.reminder_emails != c.reminder_emails:
        c.reminder_emails = data.reminder_emails
        changed.append("reminder emails")
    if data.status is not None and data.status.value != c.status:
        c.status = data.status.value
        changed.append(f"status to {data.status.value}")
    if data.notes is not None and data.notes != c.notes:
        c.notes = data.notes
        changed.append("notes")
    if changed:
        _log(db, c, f"Updated: {', '.join(changed)}", user)
    db.commit()
    db.refresh(c)
    return _out(c, _today())


@router.delete("/{contract_id}", status_code=204)
def delete_contract(contract_id: int, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    """Delete an AMC and its visits, history, attachments and asset links."""
    c = db.get(AMCContract, contract_id)
    if not c:
        raise HTTPException(404, "AMC contract not found")
    # Remove stored files before deleting their database attachment rows.
    for attachment in list(c.attachments):
        delete_image(attachment.storage_ref)
    # Preserve any later renewal records while allowing the selected contract to be removed.
    children = db.scalars(select(AMCContract).where(AMCContract.renewed_from_id == c.id)).all()
    for child in children:
        child.renewed_from_id = None
    db.delete(c)
    db.commit()
    return None


@router.post("/{contract_id}/renew", response_model=AMCContractOut, status_code=201)
def renew_contract(contract_id: int, data: AMCRenewIn, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    """Creates a new contract carrying over the vendor/title/scope, and marks the old one 'renewed'."""
    old = db.get(AMCContract, contract_id)
    if not old:
        raise HTTPException(404, "Contract not found")
    new = AMCContract(
        vendor_id=old.vendor_id, title=old.title,
        sap_code=old.sap_code,
        contract_type=old.contract_type,
        start_date=data.start_date, end_date=data.end_date,
        annual_cost=data.annual_cost if data.annual_cost is not None else old.annual_cost,
        visits_included=data.visits_included if data.visits_included is not None else old.visits_included,
        reminder_days=old.reminder_days,
        reminder_emails=old.reminder_emails,
        renewed_from_id=old.id,
    )
    new.assets = list(old.assets)
    old.status = "renewed"
    db.add(new)
    db.flush()
    _log(db, new, f"Created by renewing {old.code}", user)
    _log(db, old, f"Renewed - see new contract {new.code}", user)
    db.commit()
    return _out(new, _today())


@router.post("/{contract_id}/visits", response_model=AMCServiceVisitOut, status_code=201)
def log_visit(contract_id: int, data: AMCServiceVisitIn, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    c = db.get(AMCContract, contract_id)
    if not c:
        raise HTTPException(404, "Contract not found")
    v = AMCServiceVisit(
        contract_id=c.id, visit_date=data.visit_date, technician=data.technician, work_done=data.work_done,
        logged_by_id=user.id, logged_by_name=user.name,
    )
    db.add(v)
    _log(db, c, f"Service visit logged ({data.visit_date.isoformat()})", user)
    db.commit()
    return AMCServiceVisitOut(id=v.id, visit_date=v.visit_date, technician=v.technician, work_done=v.work_done,
                               logged_by_name=v.logged_by_name, created_at=v.created_at)


@router.post("/{contract_id}/attachments", response_model=AMCContractAttachmentOut, status_code=201)
def add_bill(
    contract_id: int,
    file: UploadFile = File(..., description="Bill / invoice - PDF, JPEG, PNG or WebP"),
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_manager),
):
    c = db.get(AMCContract, contract_id)
    if not c:
        raise HTTPException(404, "Contract not found")
    saved = upload_amc_bill(file, vendor_name=c.vendor.name, label=c.code)
    a = AMCContractAttachment(
        contract_id=c.id, uploaded_by_id=user.id, uploaded_by_name=user.name,
        filename=saved["filename"], content_type=saved["content_type"], size=saved["size"], storage_ref=saved["ref"],
    )
    db.add(a)
    _log(db, c, f"Bill attached: {saved['filename']}", user)
    db.commit()
    return AMCContractAttachmentOut(id=a.id, filename=a.filename, content_type=a.content_type, size=a.size,
                                     uploaded_by_name=a.uploaded_by_name, created_at=a.created_at)


@router.get("/{contract_id}/attachments/{attachment_id}")
def download_bill(contract_id: int, attachment_id: int, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    c = db.get(AMCContract, contract_id)
    if not c:
        raise HTTPException(404, "Contract not found")
    a = next((x for x in c.attachments if x.id == attachment_id), None)
    if not a:
        raise HTTPException(404, "Attachment not found")
    data = image_bytes(a.storage_ref)
    if data is None:
        raise HTTPException(502, "The file could not be loaded right now")
    safe = a.filename.replace('"', "").replace("\r", "").replace("\n", "")
    return Response(
        content=data, media_type=a.content_type,
        headers={"Content-Disposition": f'inline; filename="{safe}"', "Cache-Control": "private, max-age=3600",
                 "X-Content-Type-Options": "nosniff"},
    )


@router.delete("/{contract_id}/attachments/{attachment_id}", response_model=AMCContractOut)
def remove_bill(contract_id: int, attachment_id: int, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    c = db.get(AMCContract, contract_id)
    if not c:
        raise HTTPException(404, "Contract not found")
    a = next((x for x in c.attachments if x.id == attachment_id), None)
    if not a:
        raise HTTPException(404, "Attachment not found")
    delete_image(a.storage_ref)  # best effort: the record is removed either way
    c.attachments.remove(a)
    _log(db, c, f"Bill removed: {a.filename}", user)
    db.commit()
    db.refresh(c)
    return _out(c, _today())
