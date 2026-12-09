from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.brand import vendor_code
from app.database import get_db
from app.deps import require_asset_manager, require_vendor_creator, require_vendor_read
from app.models import AMCContract, Asset, User, Vendor, VendorHistory
from app.schemas import VendorDetail, VendorHistoryOut, VendorIn, VendorOut, VendorUpdate
from app.services.vendor_import import build_export as build_vendor_export, build_template as build_vendor_import_template, import_vendors

router = APIRouter(prefix="/api/vendors", tags=["Vendors (AMC / Assets)"])

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _services(v: Vendor) -> list[str]:
    return [s for s in (v.services or "").split(",") if s]


def _out(v: Vendor, asset_counts: dict[int, int] | None = None, amc_counts: dict[int, int] | None = None) -> VendorOut:
    return VendorOut(
        id=v.id, code=vendor_code(v.id), name=v.name, sap_code=v.sap_code, vendor_type=v.vendor_type, services=_services(v),
        contact_name=v.contact_name, phone=v.phone, email=v.email,
        alt_contact_name=v.alt_contact_name, alt_phone=v.alt_phone,
        address=v.address, gstin=v.gstin, pan=v.pan, payment_terms=v.payment_terms,
        status=v.status, notes=v.notes, created_at=v.created_at,
        linked_asset_count=(asset_counts or {}).get(v.id, 0), active_amc_count=(amc_counts or {}).get(v.id, 0),
    )


def _detail(v: Vendor, db: Session) -> VendorDetail:
    asset_count = db.scalar(select(func.count()).select_from(Asset).where(Asset.vendor_id == v.id, Asset.is_archived.is_(False))) or 0
    amc_count = db.scalar(select(func.count()).select_from(AMCContract).where(AMCContract.vendor_id == v.id, AMCContract.status == "active")) or 0
    return VendorDetail(
        **_out(v, {v.id: asset_count}, {v.id: amc_count}).model_dump(),
        history=[VendorHistoryOut(id=h.id, event=h.event, by_user_name=h.by_user_name, created_at=h.created_at) for h in v.history],
    )


def _log(db: Session, vendor: Vendor, event: str, user: User) -> None:
    db.add(VendorHistory(vendor_id=vendor.id, event=event[:200], by_user_id=user.id, by_user_name=user.name))


def _join(items: list[str]) -> str:
    return ",".join(i.strip().replace(",", " ") for i in items if i.strip())


@router.get("", response_model=list[VendorOut])
def list_vendors(
    status: str | None = None,
    q: str | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_vendor_read),
):
    """Every vendor (suppliers and/or AMC service providers), with its linked-asset and active-AMC counts
    for the vendor cards. Admin only."""
    stmt = select(Vendor).order_by(Vendor.name)
    if status:
        stmt = stmt.where(Vendor.status == status)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Vendor.name.ilike(like), Vendor.sap_code.ilike(like)))
    rows = db.scalars(stmt).all()
    asset_counts = dict(
        db.execute(
            select(Asset.vendor_id, func.count()).where(Asset.vendor_id.isnot(None), Asset.is_archived.is_(False)).group_by(Asset.vendor_id)
        ).all()
    )
    amc_counts = dict(
        db.execute(
            select(AMCContract.vendor_id, func.count()).where(AMCContract.status == "active").group_by(AMCContract.vendor_id)
        ).all()
    )
    return [_out(v, asset_counts, amc_counts) for v in rows]


@router.get("/next-code")
def next_vendor_code(db: Session = Depends(get_db), _: User = Depends(require_vendor_read)):
    """Preview the next sequential vendor code; final code is assigned from the saved database ID."""
    next_id = (db.scalar(select(func.max(Vendor.id))) or 0) + 1
    return {"code": vendor_code(next_id)}


@router.get("/import-template")
def download_vendor_import_template(_: User = Depends(require_asset_manager)):
    """A blank .xlsx (with an example row and a Read me sheet) to fill in and re-upload."""
    return Response(
        content=build_vendor_import_template(), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="vendor-import-template.xlsx"'},
    )


@router.post("/import")
def bulk_import_vendors(
    file: UploadFile = File(..., description=".xlsx (the template) or .csv with the same columns"),
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_manager),
):
    """Bulk-creates vendors from a filled-in copy of the template. Each row is validated on its own, so
    a few bad rows do not stop the good ones."""
    return import_vendors(db, file, user)


@router.get("/export")
def export_vendors(db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    """Every vendor as a readable .xlsx report."""
    return Response(
        content=build_vendor_export(db), media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="vendors-export.xlsx"'},
    )


@router.get("/{vendor_id}", response_model=VendorDetail)
def get_vendor(vendor_id: int, db: Session = Depends(get_db), _: User = Depends(require_vendor_read)):
    v = db.get(Vendor, vendor_id)
    if not v:
        raise HTTPException(404, "Vendor not found")
    return _detail(v, db)


@router.post("", response_model=VendorOut, status_code=201)
def create_vendor(data: VendorIn, db: Session = Depends(get_db), user: User = Depends(require_vendor_creator)):
    v = Vendor(
        name=data.name.strip(), sap_code=data.sap_code.strip() if data.sap_code else None,
        vendor_type=data.vendor_type.value, services=_join(data.services),
        contact_name=data.contact_name, phone=data.phone, email=data.email,
        alt_contact_name=data.alt_contact_name, alt_phone=data.alt_phone,
        address=data.address, gstin=data.gstin, pan=data.pan,
        payment_terms=data.payment_terms, notes=data.notes,
        status=data.status.value if data.status else "active",
    )
    db.add(v)
    db.flush()
    _log(db, v, "Vendor created", user)
    db.commit()
    return _out(v)


@router.patch("/{vendor_id}", response_model=VendorOut)
def update_vendor(vendor_id: int, data: VendorUpdate, db: Session = Depends(get_db), user: User = Depends(require_asset_manager)):
    v = db.get(Vendor, vendor_id)
    if not v:
        raise HTTPException(404, "Vendor not found")
    changed = []
    if data.name is not None and data.name.strip() != v.name:
        v.name = data.name.strip()
        changed.append("name")
    if data.sap_code is not None:
        v.sap_code = data.sap_code.strip() or None
        changed.append("SAP code")
    if data.vendor_type is not None and data.vendor_type.value != v.vendor_type:
        v.vendor_type = data.vendor_type.value
        changed.append("vendor type")
    if data.services is not None:
        v.services = _join(data.services)
        changed.append("services")
    if data.contact_name is not None:
        v.contact_name = data.contact_name
        changed.append("contact name")
    if data.phone is not None:
        v.phone = data.phone
        changed.append("phone")
    if data.email is not None:
        v.email = data.email
        changed.append("email")
    if data.alt_contact_name is not None:
        v.alt_contact_name = data.alt_contact_name
        changed.append("alternate contact name")
    if data.alt_phone is not None:
        v.alt_phone = data.alt_phone
        changed.append("alternate phone")
    if data.address is not None:
        v.address = data.address
        changed.append("address")
    if data.gstin is not None:
        v.gstin = data.gstin
        changed.append("GSTIN")
    if data.pan is not None:
        v.pan = data.pan
        changed.append("PAN")
    if data.payment_terms is not None:
        v.payment_terms = data.payment_terms
        changed.append("payment terms")
    if data.status is not None and data.status.value != v.status:
        v.status = data.status.value
        changed.append(f"status to {data.status.value}")
    if data.notes is not None:
        v.notes = data.notes
        changed.append("notes")
    if changed:
        _log(db, v, f"Updated: {', '.join(changed)}", user)
    db.commit()
    return _out(v)
