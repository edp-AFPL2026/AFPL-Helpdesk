"""
Bulk IT assets: a downloadable .xlsx template, and importing a filled-in copy of it.

The columns here mirror exactly what the "Add Asset" form itself asks for - no more, no less. Vendor and
Assigned To are deliberately not on that form (vendor is linked later from the Vendors page, and
assignment happens later via the Assign action on the asset's detail page), so they are not on the
template either.
"""
import io
from datetime import date, datetime, timezone

from fastapi import UploadFile
from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.brand import asset_tag
from app.enums import ASSET_GROUPS as _ENUM_ASSET_GROUPS, asset_group_for_type
from app.models import Asset, AssetHistory, User
from app.services.import_common import cell, read_rows, split_body

STATUSES = ["in_store", "in_use", "upcoming", "under_repair", "expired", "lost"]

# Per-group template definitions: (headers, example_row, column_widths, warranty_col_label)
_GROUP_TEMPLATES = {
    "it_major": {
        "headers": [
            "Type", "Brand", "Model", "Serial Number", "SAP Product Code",
            "Purchase Date (YYYY-MM-DD)", "Purchase Cost (₹)", "Invoice No",
            "Warranty Start (YYYY-MM-DD)", "Warranty End (YYYY-MM-DD)",
            "Status", "Department", "Location", "Specs", "OS Name", "License Key", "Notes",
        ],
        "example": [
            "Laptop", "Dell", "Latitude 5420", "SN12345", "SAP-LT-001",
            "2026-01-15", "55000", "INV-001",
            "2026-01-15", "2029-01-15",
            "in_store", "IT", "Head Office", "16 GB RAM, 512 GB SSD", "Windows 11 Pro", "", "",
        ],
        "widths": [14, 12, 16, 16, 16, 22, 16, 14, 22, 22, 12, 14, 18, 30, 16, 20, 24],
        "readme_type": "IT Asset",
        "required_note": "Type and SAP Product Code are required; OS Name and License Key apply to computing devices only.",
    },
    "it_minor": {
        "headers": [
            "Type", "Brand", "Model", "Serial Number", "SAP Product Code (optional)",
            "Purchase Date (YYYY-MM-DD)", "Status", "Department", "Location", "Notes",
        ],
        "example": [
            "Keyboard", "Logitech", "K120", "KB-0023", "SAP-KB-001",
            "2026-01-15",
            "in_store", "IT", "IT Store", "",
        ],
        "widths": [14, 12, 16, 16, 22, 22, 12, 14, 18, 28],
        "readme_type": "IT Accessory",
        "required_note": "Type is required; SAP Product Code is optional for accessories.",
    },
    "office_equipment": {
        "headers": [
            "Type", "Brand", "Model", "Serial Number", "SAP Product Code",
            "Purchase Date (YYYY-MM-DD)", "Purchase Cost (₹)", "Invoice No",
            "Service/Warranty Start (YYYY-MM-DD)", "Service/Warranty End (YYYY-MM-DD)",
            "Status", "Department", "Location", "Specs", "Notes",
        ],
        "example": [
            "AC", "Daikin", "FTKF35TV", "AC-0045", "SAP-AC-001",
            "2026-01-15", "45000", "INV-002",
            "2026-01-15", "2031-01-15",
            "in_use", "Administration", "3rd Floor Room 301", "1.5 Ton, Split, 5-Star", "",
        ],
        "widths": [14, 12, 16, 16, 16, 22, 16, 14, 26, 26, 12, 14, 20, 30, 24],
        "readme_type": "Office Equipment",
        "required_note": "Type and SAP Product Code are required. Use Specs to describe capacity, model details, etc.",
    },
    "non_it_machine": {
        "headers": [
            "Type", "Brand", "Model", "Serial Number", "SAP Product Code",
            "Purchase Date (YYYY-MM-DD)", "Purchase Cost (₹)", "Invoice No",
            "Service Contract Start (YYYY-MM-DD)", "Service Contract End (YYYY-MM-DD)",
            "Status", "Department", "Location", "Specs", "Notes",
        ],
        "example": [
            "HDPC Machine", "Buhler", "Carat 530D", "MC-0001", "SAP-HD-001",
            "2024-06-01", "2500000", "INV-003",
            "2024-06-01", "2026-06-01",
            "in_use", "Foundry", "Shop Floor A, Bay 3",
            "Clamping Force: 400 tons | Shot Weight: 2500 g | Control: Siemens S7-300", "",
        ],
        "widths": [16, 12, 16, 16, 16, 22, 16, 14, 26, 26, 12, 14, 22, 36, 24],
        "readme_type": "Non-IT Machine",
        "required_note": "Type and SAP Product Code are required. Use Specs for machine parameters (clamping force, RPM, etc.).",
    },
}

# Keep a flat header list for the import parser (it_major is the canonical one that covers all columns)
TEMPLATE_HEADERS = _GROUP_TEMPLATES["it_major"]["headers"]

EXPORT_HEADERS = [
    "Tag", "Type", "Brand", "Model", "Serial Number", "SAP Product Code", "Status", "Vendor",
    "Purchase Date", "Purchase Cost", "Invoice No", "Warranty Start", "Warranty End",
    "Assigned To", "Department", "Location", "OS Name", "License Key", "Specs", "Notes", "Created",
]


def build_export(db: Session) -> bytes:
    """A readable .xlsx of every asset, in plain English (vendor/assignee by name, not SAP code/email) -
    for reporting, not for re-importing."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Assets"
    ws.append(EXPORT_HEADERS)
    for a in db.scalars(select(Asset).where(Asset.is_archived.is_(False)).order_by(Asset.id)).unique().all():
        ws.append([
            asset_tag(a.id), a.type, a.brand or "", a.model or "", a.serial_number or "", a.sap_product_code or "",
            a.status, a.vendor.name if a.vendor else "",
            a.purchase_date.isoformat() if a.purchase_date else "", a.purchase_cost or "", a.invoice_no or "",
            a.warranty_start.isoformat() if a.warranty_start else "", a.warranty_end.isoformat() if a.warranty_end else "",
            a.assigned_to.name if a.assigned_to else "", a.department or "", a.location or "",
            a.os_name or "", a.license_key or "", a.specs or "", a.notes or "",
            a.created_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M") if a.created_at else "",
        ])
    widths = [12, 14, 12, 16, 16, 16, 12, 20, 14, 12, 12, 14, 14, 18, 14, 16, 14, 16, 28, 28, 18]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


USERS_OVERVIEW_EXPORT_HEADERS = ["Name", "Email", "Department", "Role", "Assets", "AMC Contracts"]


def build_users_overview_export(rows: list) -> bytes:
    """A readable .xlsx of the 'Assets & AMC by User' table - one row per (approved) user, with how many
    assets are assigned to them and how many distinct AMC contracts cover those assets. `rows` is the same
    list of UserAssetSummary the /users-overview endpoint returns, so this always matches what's on screen."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Users"
    ws.append(USERS_OVERVIEW_EXPORT_HEADERS)
    for u in rows:
        ws.append([
            u.name, u.email, u.department, "HOD" if u.role == "hod" else u.role,
            u.asset_count, u.amc_count,
        ])
    widths = [22, 28, 18, 12, 10, 14]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_template(group: str | None = None) -> bytes:
    """Generate a group-specific import template. `group` is one of the ASSET_GROUPS keys."""
    tpl = _GROUP_TEMPLATES.get(group or "", _GROUP_TEMPLATES["it_major"])
    wb = Workbook()
    ws = wb.active
    ws.title = tpl["readme_type"]
    ws.append(tpl["headers"])
    ws.append(tpl["example"])
    for i, w in enumerate(tpl["widths"], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    notes = wb.create_sheet("Read me")
    for row in [
        [f"Import template — {tpl['readme_type']}"],
        [""],
        ["1. Keep the header row as it is — do not rename, reorder or remove columns."],
        ["2. One asset per row, starting on row 2 (the example row can be replaced)."],
        [f"3. {tpl['required_note']}"],
        ["4. Dates must be YYYY-MM-DD (e.g. 2026-03-15)."],
        ["5. Status: one of " + ", ".join(STATUSES) + " (defaults to in_store if left blank)."],
        ["6. Vendor and Assigned To are not part of this template — link a vendor from Vendors,"],
        ["   and assign to a person from the asset's detail page after import."],
        ["7. Save as .xlsx and upload it under Company Assets > Add Asset > Import."],
    ]:
        notes.append(row)
    notes.column_dimensions["A"].width = 92
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _parse_date(v) -> date | None:
    if v in (None, ""):
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    try:
        return datetime.strptime(str(v).strip(), "%Y-%m-%d").date()
    except ValueError:
        raise ValueError(f"'{v}' is not a valid date (use YYYY-MM-DD)")


def _parse_cost(v):
    if v in (None, ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        raise ValueError(f"'{v}' is not a valid number")


def import_assets(db: Session, upload: UploadFile, created_by: User) -> dict:
    """
    Bulk-creates IT assets from a filled-in copy of the template. Every row is validated on its own, so
    a few bad rows do not stop the good ones. Returns {created: int, failed: [{row, name, error}]}.
    """
    # Detect which group template was uploaded from the sheet name so we can set asset_group/category/asset_class
    # correctly even for custom type strings not in the registered type list.
    _sheet_to_group = {v["readme_type"]: k for k, v in _GROUP_TEMPLATES.items()}
    _fallback_group: str | None = None
    _fallback_cat: str | None = None
    _fallback_cls: str | None = None
    _raw = upload.file.read()
    upload.file.seek(0)
    if not (upload.filename or "").lower().endswith(".csv"):
        try:
            from openpyxl import load_workbook as _lw
            import io as _io
            _wb = _lw(_io.BytesIO(_raw), read_only=True, data_only=True)
            for _sn in _wb.sheetnames:
                if _sn in _sheet_to_group:
                    _fallback_group = _sheet_to_group[_sn]
                    _gv = _ENUM_ASSET_GROUPS[_fallback_group]
                    _fallback_cat, _fallback_cls = _gv["category"], _gv["asset_class"]
                    break
        except Exception:  # noqa: BLE001
            pass

    rows = read_rows(upload, sheet_name="Assets")
    body, start = split_body(rows, TEMPLATE_HEADERS)

    created, failed = 0, []
    for i, row in enumerate(body, start=start):
        cells = list(row) + [None] * (len(TEMPLATE_HEADERS) - len(row))
        (type_, brand, model, serial, sap_code, purchase_date, purchase_cost, invoice_no,
         warranty_start, warranty_end, status, department, location, specs, os_name,
         license_key, row_notes) = (cell(c) for c in cells[: len(TEMPLATE_HEADERS)])
        if not any([type_, sap_code, serial, brand]):
            continue  # fully blank row
        label = type_ or "(blank)"
        try:
            if len(type_) < 2:
                raise ValueError("Type must be at least 2 characters")
            if not sap_code:
                raise ValueError("SAP Product Code is required")
            status_v = status.lower() or "in_store"
            if status_v not in STATUSES:
                raise ValueError(f"Status must be one of {', '.join(STATUSES)}")
            _grp, _cat, _cls = asset_group_for_type(type_)
            if _grp is None:  # unregistered type — use the template group as fallback
                _grp, _cat, _cls = _fallback_group, _fallback_cat, _fallback_cls
            a = Asset(
                type=type_, asset_group=_grp, category=_cat, asset_class=_cls,
                brand=brand or None, model=model or None, serial_number=serial or None,
                sap_product_code=sap_code, purchase_date=_parse_date(purchase_date),
                purchase_cost=_parse_cost(purchase_cost), invoice_no=invoice_no or None,
                warranty_start=_parse_date(warranty_start), warranty_end=_parse_date(warranty_end),
                status=status_v, department=department or None, owner_department=department or None, location=location or None,
                specs=specs or None, os_name=os_name or None, license_key=license_key or None,
                notes=row_notes or None,
            )
            db.add(a)
            db.flush()
            db.add(AssetHistory(asset_id=a.id, event="Added to inventory (bulk import)", by_user_id=created_by.id, by_user_name=created_by.name))
            created += 1
        except Exception as e:  # noqa: BLE001
            failed.append({"row": i, "name": label, "error": str(e)})
    db.commit()
    return {"created": created, "failed": failed}
