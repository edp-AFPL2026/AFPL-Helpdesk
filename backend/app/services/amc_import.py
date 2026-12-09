"""
Bulk AMC contracts: a downloadable .xlsx template, and importing a filled-in copy of it.

The columns here mirror exactly what the "Add AMC" form itself asks for - no more, no less. The form has
no Title field (the contract's title is auto-derived from the vendor's name, the same as here), so the
template has none either.
"""
import io
import re
from datetime import date, datetime, timezone

from fastapi import UploadFile
from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.brand import ASSET_NUMBER_START, asset_tag
from app.brand import amc_code
from app.models import AMCContract, AMCContractHistory, Asset, User, Vendor
from app.services.import_common import cell, read_rows, split_body
from app.services.notifications import notify

TEMPLATE_HEADERS = [
    "Vendor SAP Code", "Contract No", "SAP Code", "Covered Asset Tags (comma-separated)",
    "Contract Type", "Start Date (YYYY-MM-DD)", "End Date (YYYY-MM-DD)", "Renewal Date (YYYY-MM-DD)",
    "Annual Cost", "Payment Terms", "Visits Included", "Reminder Days (comma-separated)",
    "Reminder Emails (comma-separated)", "Notes",
]

EXPORT_HEADERS = [
    "Code", "Title", "Vendor", "Contract No", "SAP Code", "Covered Assets", "Contract Type",
    "Start Date", "End Date", "Renewal Date", "Annual Cost", "Payment Terms", "Visits Included",
    "Reminder Days", "Reminder Emails", "Status", "Days to Expiry", "Notes", "Created",
]


def build_export(db: Session) -> bytes:
    """A readable .xlsx of every AMC contract - for reporting, not for re-importing."""
    today = datetime.now(timezone.utc).date()
    wb = Workbook()
    ws = wb.active
    ws.title = "AMC"
    ws.append(EXPORT_HEADERS)
    for c in db.scalars(select(AMCContract).order_by(AMCContract.id)).unique().all():
        ws.append([
            amc_code(c.id), c.title, c.vendor.name if c.vendor else "", c.contract_no or "", c.sap_code or "",
            ", ".join(asset_tag(a.id) for a in c.assets), c.contract_type or "",
            c.start_date.isoformat(), c.end_date.isoformat(), c.renewal_date.isoformat() if c.renewal_date else "",
            c.annual_cost or "", c.payment_terms or "", c.visits_included or "",
            c.reminder_days or "", c.reminder_emails or "", c.status, (c.end_date - today).days,
            c.notes or "", c.created_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M") if c.created_at else "",
        ])
    widths = [12, 24, 20, 14, 14, 24, 16, 12, 12, 12, 12, 16, 12, 14, 28, 12, 12, 28, 18]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_template() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "AMC"
    ws.append(TEMPLATE_HEADERS)
    ws.append([
        "SAP-VEN-01", "PO-2026-001", "SAP-AMC-01", "AST-1001, AST-1002",
        "Comprehensive", "2026-01-01", "2026-12-31", "2026-11-01", "24000", "Quarterly advance", "4",
        "15,7,1", "admin@aakarfoundry.com", "",
    ])
    widths = [16, 14, 14, 30, 16, 20, 20, 20, 12, 18, 14, 20, 28, 24]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    notes = wb.create_sheet("Read me")
    for row in [
        ["How to use this template"],
        [""],
        ["1. Keep the header row as it is - do not rename, reorder or remove columns."],
        ["2. One AMC contract per row, starting on row 2."],
        ["3. Vendor SAP Code, SAP Code, Start Date, End Date and Reminder Emails are required."],
        ["4. Vendor SAP Code must match a vendor already set up (see Vendors)."],
        ["5. Covered Asset Tags: comma-separated asset tags, e.g. AST-1001, AST-1002 - leave blank for none."],
        ["6. Dates must be YYYY-MM-DD; End Date must be after Start Date."],
        ["7. Reminder Emails is a comma-separated list of email addresses, used for expiry reminders."],
        ["8. Save as .xlsx and upload it under AMC Contracts > Add AMC > Import."],
    ]:
        notes.append(row)
    notes.column_dimensions["A"].width = 90
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _parse_date(v, field: str) -> date:
    if v in (None, ""):
        raise ValueError(f"{field} is required")
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    try:
        return datetime.strptime(str(v).strip(), "%Y-%m-%d").date()
    except ValueError:
        raise ValueError(f"'{v}' is not a valid date for {field} (use YYYY-MM-DD)")


def _parse_optional_date(v) -> date | None:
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


def _parse_number(v, field: str, as_int: bool = False):
    if v in (None, ""):
        return None
    try:
        return int(v) if as_int else float(v)
    except (TypeError, ValueError):
        raise ValueError(f"'{v}' is not a valid number for {field}")


def _resolve_asset_tags(db: Session, text: str) -> list[Asset]:
    tags = [t.strip() for t in text.split(",") if t.strip()]
    assets = []
    for tag in tags:
        digits = re.sub(r"^(?:af[\s-]*)?ast[\s-]*", "", tag, flags=re.I)
        if not digits.isdigit():
            raise ValueError(f"'{tag}' is not a valid asset tag")
        asset_id = int(digits) - ASSET_NUMBER_START
        asset = db.get(Asset, asset_id)
        if not asset:
            raise ValueError(f"No asset found with tag '{tag}'")
        assets.append(asset)
    return assets


def _clean_reminder_emails(v: str) -> str:
    parts = [p.strip() for p in v.split(",") if p.strip()]
    if not parts:
        raise ValueError("Reminder Emails is required")
    bad = [p for p in parts if "@" not in p or "." not in p.split("@")[-1]]
    if bad:
        raise ValueError(f"Not a valid email address: {', '.join(bad)}")
    return ", ".join(parts)


def import_amc_contracts(db: Session, upload: UploadFile, created_by: User) -> dict:
    """
    Bulk-creates AMC contracts from a filled-in copy of the template. Every row is validated on its own,
    so a few bad rows do not stop the good ones. Returns {created: int, failed: [{row, name, error}]}.
    """
    rows = read_rows(upload, sheet_name="AMC")
    body, start = split_body(rows, TEMPLATE_HEADERS)

    created, failed = 0, []
    for i, row in enumerate(body, start=start):
        cells = list(row) + [None] * (len(TEMPLATE_HEADERS) - len(row))
        (vendor_sap, contract_no, sap_code, asset_tags, contract_type, start_date, end_date,
         renewal_date, annual_cost, payment_terms, visits_included, reminder_days,
         reminder_emails, row_notes) = (cell(c) for c in cells[: len(TEMPLATE_HEADERS)])
        if not any([vendor_sap, sap_code]):
            continue  # fully blank row
        label = sap_code or "(blank)"
        try:
            if not vendor_sap:
                raise ValueError("Vendor SAP Code is required")
            vendor = db.scalar(select(Vendor).where(Vendor.sap_code == vendor_sap))
            if not vendor:
                raise ValueError(f"No vendor found with SAP code '{vendor_sap}'")
            if not sap_code:
                raise ValueError("SAP Code is required")
            assets = _resolve_asset_tags(db, asset_tags) if asset_tags else []
            start_d = _parse_date(start_date, "Start Date")
            end_d = _parse_date(end_date, "End Date")
            if end_d <= start_d:
                raise ValueError("End Date must be after Start Date")
            emails = _clean_reminder_emails(reminder_emails)
            c = AMCContract(
                vendor_id=vendor.id, title=f"{vendor.name} AMC", contract_no=contract_no or None,
                sap_code=sap_code, contract_type=contract_type or None, start_date=start_d, end_date=end_d,
                renewal_date=_parse_optional_date(renewal_date), annual_cost=_parse_number(annual_cost, "Annual Cost"),
                payment_terms=payment_terms or None,
                visits_included=_parse_number(visits_included, "Visits Included", as_int=True),
                reminder_days=reminder_days or None, reminder_emails=emails, notes=row_notes or None,
            )
            c.assets = assets
            db.add(c)
            db.flush()
            db.add(AMCContractHistory(contract_id=c.id, event="Contract created (bulk import)", by_user_id=created_by.id, by_user_name=created_by.name))
            for uid in {a.assigned_to_id for a in assets if a.assigned_to_id}:
                notify(db, uid, f"AMC coverage added: {amc_code(c.id)}",
                       f"{c.title} now covers your asset. Ends {end_d.strftime('%d %b %Y')}.", "/my-assets/amc", actor_id=created_by.id)
            created += 1
        except Exception as e:  # noqa: BLE001
            failed.append({"row": i, "name": label, "error": str(e)})
    db.commit()
    return {"created": created, "failed": failed}
