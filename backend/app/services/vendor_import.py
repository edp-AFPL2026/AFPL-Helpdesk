"""
Bulk vendors: a downloadable .xlsx template, and importing a filled-in copy of it.

The columns here mirror exactly what the "Add Vendor" form itself asks for - no more, no less - so a
filled-in template can always be created the same way a single vendor would be through the UI. Vendor
Type, GSTIN and PAN are not on that form, so they are not on the template either; vendor type defaults
to "supplier" the same way the form's own submit does when it isn't asked.
"""
import io
from datetime import timezone

from fastapi import UploadFile
from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.brand import vendor_code
from app.models import User, Vendor, VendorHistory
from app.services.import_common import cell, read_rows, split_body

TEMPLATE_HEADERS = [
    "Name", "SAP Code", "Services", "Status", "Contact Name", "Phone", "Email",
    "Alt Contact Name", "Alt Phone", "Payment Terms", "Address", "Notes",
]
STATUSES = ["active", "inactive", "blacklisted"]

EXPORT_HEADERS = [
    "Code", "Name", "SAP Code", "Vendor Type", "Services", "Status", "Contact Name", "Phone", "Email",
    "Alt Contact Name", "Alt Phone", "Address", "GSTIN", "PAN", "Payment Terms", "Notes", "Created",
]


def build_export(db: Session) -> bytes:
    """A readable .xlsx of every vendor - for reporting, not for re-importing."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Vendors"
    ws.append(EXPORT_HEADERS)
    for v in db.scalars(select(Vendor).order_by(Vendor.name)).unique().all():
        ws.append([
            vendor_code(v.id), v.name, v.sap_code or "", v.vendor_type, v.services or "", v.status,
            v.contact_name or "", v.phone or "", v.email or "", v.alt_contact_name or "", v.alt_phone or "",
            v.address or "", v.gstin or "", v.pan or "", v.payment_terms or "", v.notes or "",
            v.created_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M") if v.created_at else "",
        ])
    widths = [10, 22, 16, 14, 20, 12, 18, 16, 26, 18, 16, 30, 18, 14, 14, 28, 18]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_template() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Vendors"
    ws.append(TEMPLATE_HEADERS)
    ws.append([
        "Daikin Services", "SAP-VEN-01", "AC,HVAC", "active", "Raj Mehta", "9876543210",
        "raj@daikinservices.com", "", "", "Net 30", "Plot 12, MIDC, Pune", "",
    ])
    widths = [22, 16, 20, 12, 18, 16, 26, 18, 16, 14, 30, 30]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    notes = wb.create_sheet("Read me")
    for row in [
        ["How to use this template"],
        [""],
        ["1. Keep the header row as it is - do not rename, reorder or remove columns."],
        ["2. One vendor per row, starting on row 2."],
        ["3. Name and SAP Code are required; everything else is optional - the same as the Add Vendor form."],
        ["4. Status: one of " + ", ".join(STATUSES) + " (defaults to active if left blank)."],
        ["5. Services is a comma-separated list, e.g. AC,Printer,Network."],
        ["6. SAP Code must be unique - the row is skipped if one already exists with that code."],
        ["7. Save as .xlsx and upload it under Vendors > Add Vendor > Import."],
    ]:
        notes.append(row)
    notes.column_dimensions["A"].width = 90
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def import_vendors(db: Session, upload: UploadFile, created_by: User) -> dict:
    """
    Bulk-creates vendors from a filled-in copy of the template. Every row is validated on its own, so a
    few bad rows do not stop the good ones. Returns {created: int, failed: [{row, name, error}]}.
    """
    rows = read_rows(upload, sheet_name="Vendors")
    body, start = split_body(rows, TEMPLATE_HEADERS)

    created, failed = 0, []
    seen_sap: set[str] = set()
    for i, row in enumerate(body, start=start):
        cells = list(row) + [None] * (len(TEMPLATE_HEADERS) - len(row))
        (name, sap_code, services, status, contact_name, phone, email, alt_contact_name, alt_phone,
         payment_terms, address, row_notes) = (cell(c) for c in cells[: len(TEMPLATE_HEADERS)])
        if not any([name, sap_code]):
            continue  # fully blank row
        label = name or "(blank)"
        try:
            if len(name) < 2:
                raise ValueError("Name must be at least 2 characters")
            if not sap_code:
                raise ValueError("SAP Code is required")
            if sap_code in seen_sap:
                raise ValueError(f"SAP code '{sap_code}' is repeated earlier in this file")
            if db.scalar(select(Vendor).where(Vendor.sap_code == sap_code)):
                raise ValueError(f"A vendor with SAP code '{sap_code}' already exists")
            seen_sap.add(sap_code)
            status_v = status.lower() or "active"
            if status_v not in STATUSES:
                raise ValueError(f"Status must be one of {', '.join(STATUSES)}")
            if email and ("@" not in email or "." not in email.split("@")[-1]):
                raise ValueError("Email does not look valid")
            v = Vendor(
                name=name, sap_code=sap_code, vendor_type="supplier",
                services=",".join(s.strip() for s in services.split(",") if s.strip()) if services else "",
                contact_name=contact_name or None, phone=phone or None, email=email or None,
                alt_contact_name=alt_contact_name or None, alt_phone=alt_phone or None, address=address or None,
                payment_terms=payment_terms or None, notes=row_notes or None, status=status_v,
            )
            db.add(v)
            db.flush()
            db.add(VendorHistory(vendor_id=v.id, event="Vendor created (bulk import)", by_user_id=created_by.id, by_user_name=created_by.name))
            created += 1
        except Exception as e:  # noqa: BLE001
            failed.append({"row": i, "name": label, "error": str(e)})
    db.commit()
    return {"created": created, "failed": failed}
