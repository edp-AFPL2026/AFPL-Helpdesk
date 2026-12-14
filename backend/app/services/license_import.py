"""
Bulk Software Licenses: a downloadable .xlsx template, and importing a filled-in copy of it.

Columns mirror the Add License form. Vendor, seat assignments and key pool are not on the
template — link a vendor from Vendors, and assign seats from the license's detail page.
"""
import io
import re
from datetime import date, datetime, timezone

from fastapi import UploadFile
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.orm import Session, noload, selectinload

from app.brand import license_code
from app.models import License, LicenseHistory, User
from app.services.import_common import cell, read_rows, split_body

# Strip XML-illegal characters (U+0000-U+0008, U+000B, U+000C, U+000E-U+001F)
_XML_ILLEGAL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _xs(v: str | None) -> str:
    """Return v as a clean string safe to write into an xlsx cell."""
    if not v:
        return ""
    return _XML_ILLEGAL.sub("", str(v))

TEMPLATE_HEADERS = [
    "Name", "Publisher", "Type", "Scope", "Version",
    "Total Seats", "Cost Per Seat", "Total Cost", "Department",
    "Purchase Date (YYYY-MM-DD)", "Start Date (YYYY-MM-DD)", "Expiry Date (YYYY-MM-DD)",
    "Invoice No", "SAP Code", "Description", "Notes",
]

LICENSE_TYPES  = ["perpetual", "subscription", "volume", "oem", "trial"]
LICENSE_SCOPES = ["per_user", "per_device", "concurrent"]


def build_template() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Licenses"
    ws.append(TEMPLATE_HEADERS)
    # Example row
    ws.append([
        "Microsoft 365 E3", "Microsoft", "subscription", "per_user", "2024",
        "50", "1200", "60000", "IT",
        "2024-01-01", "2024-01-01", "2025-01-01",
        "INV-MS-001", "SAP-LIC-001", "Office apps and cloud services", "",
    ])
    widths = [28, 16, 14, 12, 10, 12, 14, 14, 16, 22, 22, 22, 16, 14, 32, 24]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w

    notes = wb.create_sheet("Read me")
    for row in [
        ["How to use this template"],
        [""],
        ["1. Keep the header row as it is — do not rename, reorder or remove columns."],
        ["2. One license pool per row, starting from row 2."],
        ["3. Name and Total Seats are required; everything else is optional."],
        ["4. Type: one of " + ", ".join(LICENSE_TYPES) + " (default: perpetual)."],
        ["5. Scope: one of " + ", ".join(LICENSE_SCOPES) + " (default: per_user)."],
        ["6. Dates must be YYYY-MM-DD. Leave Expiry Date blank for perpetual licenses."],
        ["7. Vendor, seat assignments and license keys are managed from the license detail page."],
        ["8. Save as .xlsx and upload it under License Management > Add License > Import."],
    ]:
        notes.append(row)
    notes.column_dimensions["A"].width = 90

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_export(db: Session) -> bytes:
    """A styled, readable .xlsx of every license pool."""
    BLUE_DARK   = "1D4ED8"
    BLUE_LIGHT  = "DBEAFE"
    BLUE_PALE   = "EFF6FF"
    GREEN_LIGHT = "D1FAE5"
    AMBER_LIGHT = "FEF3C7"
    RED_LIGHT   = "FEE2E2"
    TEAL_LIGHT  = "CCFBF1"
    BORDER_CLR  = "BFDBFE"

    thin      = Side(style="thin", color=BORDER_CLR)
    border    = Border(left=thin, right=thin, top=thin, bottom=thin)
    hdr_font  = Font(bold=True, color="FFFFFF", size=11, name="Calibri")
    hdr_fill  = PatternFill("solid", fgColor=BLUE_DARK)
    hdr_align = Alignment(horizontal="center", vertical="center")
    base_font = Font(size=10, name="Calibri")
    bold_font = Font(bold=True, size=10, name="Calibri")
    wrap_align   = Alignment(vertical="center", wrap_text=True)
    centre_align = Alignment(horizontal="center", vertical="center")

    STATUS_FILLS = {
        "active":   PatternFill("solid", fgColor=GREEN_LIGHT),
        "inactive": PatternFill("solid", fgColor=RED_LIGHT),
        "expired":  PatternFill("solid", fgColor=RED_LIGHT),
        "trial":    PatternFill("solid", fgColor=AMBER_LIGHT),
    }

    HEADERS = [
        "Sr. No.", "Code", "Name", "Publisher", "Type", "Scope", "Department",
        "Total Seats", "Used Seats", "Free Seats",
        "Purchase Date", "Expiry Date", "Status",
        "Cost/Seat", "Total Cost", "Invoice No", "SAP Code", "Notes",
    ]
    COL_WIDTHS = [
        5,  12, 28, 18, 14, 12, 16,
        12, 12, 12,
        14, 14, 12,
        14, 14, 16, 14, 30,
    ]
    STATUS_COL = HEADERS.index("Status") + 1
    FREE_COL   = HEADERS.index("Free Seats") + 1
    EXPIRY_COL = HEADERS.index("Expiry Date") + 1

    today = datetime.now(timezone.utc).date()
    wb = Workbook()
    ws = wb.active
    ws.title = "Licenses"

    ws.row_dimensions[1].height = 22
    for col, (h, w) in enumerate(zip(HEADERS, COL_WIDTHS), start=1):
        hc = ws.cell(row=1, column=col, value=h)
        hc.font = hdr_font
        hc.fill = hdr_fill
        hc.alignment = hdr_align
        hc.border = border
        ws.column_dimensions[get_column_letter(col)].width = w

    ws.freeze_panes = "A2"

    # Only load all_assignments; skip key_pool and history (not needed for export)
    all_lics = db.scalars(
        select(License)
        .options(
            selectinload(License.all_assignments),
            noload(License.key_pool),
            noload(License.history),
        )
        .order_by(License.name)
    ).all()

    for i, lic in enumerate(all_lics):
        row = i + 2
        ws.row_dimensions[row].height = 18
        row_fill = PatternFill("solid", fgColor=BLUE_LIGHT if i % 2 == 0 else BLUE_PALE)

        used  = lic.assigned_seats
        free  = max(0, lic.total_seats - used)
        is_expired = bool(lic.expiry_date and lic.expiry_date < today)
        status     = "expired" if is_expired else (lic.status or "active")
        expiry_str = lic.expiry_date.isoformat() if lic.expiry_date else "Perpetual"
        days_left  = (lic.expiry_date - today).days if lic.expiry_date else None

        values = [
            i + 1,
            license_code(lic.id),
            _xs(lic.name),
            _xs(lic.publisher),
            _xs(lic.license_type).capitalize(),
            _xs(lic.scope).replace("_", " ").capitalize(),
            _xs(lic.department),
            lic.total_seats,
            used,
            free,
            lic.purchase_date.isoformat() if lic.purchase_date else "",
            expiry_str,
            status.capitalize(),
            float(lic.cost_per_seat) if lic.cost_per_seat else "",
            float(lic.total_cost) if lic.total_cost else "",
            _xs(lic.invoice_no),
            _xs(lic.sap_code),
            _xs(lic.notes),
        ]
        for col, val in enumerate(values, start=1):
            dc = ws.cell(row=row, column=col, value=val)
            dc.border = border
            if col == STATUS_COL:
                dc.fill = STATUS_FILLS.get(status, row_fill)
                dc.font = bold_font
                dc.alignment = centre_align
            elif col == FREE_COL:
                dc.fill = PatternFill("solid", fgColor=TEAL_LIGHT) if free > 0 else row_fill
                dc.font = bold_font if free > 0 else base_font
                dc.alignment = centre_align
            elif col == EXPIRY_COL and days_left is not None and days_left <= 30:
                dc.fill = PatternFill("solid", fgColor=RED_LIGHT if days_left < 0 else AMBER_LIGHT)
                dc.font = bold_font
                dc.alignment = centre_align
            elif col in (1, 8, 9, 10, 11, 12, 14, 15):
                dc.fill = row_fill
                dc.font = base_font
                dc.alignment = centre_align
            else:
                dc.fill = row_fill
                dc.font = base_font
                dc.alignment = wrap_align

    ws.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}1"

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


def _parse_int(v, label: str) -> int | None:
    if v in (None, ""):
        return None
    try:
        return int(float(str(v).strip()))
    except (TypeError, ValueError):
        raise ValueError(f"'{v}' is not a valid integer for {label}")


def _parse_float(v) -> float | None:
    if v in (None, ""):
        return None
    try:
        return float(str(v).strip())
    except (TypeError, ValueError):
        return None


def import_licenses(db: Session, upload: UploadFile, created_by: User) -> dict:
    """
    Bulk-creates license pools from a filled-in copy of the template. Every row is validated
    on its own, so a few bad rows do not stop the good ones.
    Returns {created: int, failed: [{row, name, error}]}.
    """
    rows = read_rows(upload, sheet_name="Licenses")
    body, start = split_body(rows, TEMPLATE_HEADERS)

    created, failed = 0, []
    for i, row in enumerate(body, start=start):
        cells = list(row) + [None] * (len(TEMPLATE_HEADERS) - len(row))
        (name, publisher, lic_type, scope, version,
         total_seats, cost_per_seat, total_cost, department,
         purchase_date, start_date, expiry_date,
         invoice_no, sap_code, description, row_notes) = (cell(c) for c in cells[: len(TEMPLATE_HEADERS)])

        if not any([name, publisher, sap_code]):
            continue  # fully blank row

        label = name or "(blank)"
        try:
            if not name:
                raise ValueError("Name is required")
            seats = _parse_int(total_seats, "Total Seats")
            if seats is None or seats < 1:
                raise ValueError("Total Seats must be a positive number")

            type_v = lic_type.lower() if lic_type else "perpetual"
            if type_v not in LICENSE_TYPES:
                raise ValueError(f"Type must be one of {', '.join(LICENSE_TYPES)}")

            scope_v = scope.lower() if scope else "per_user"
            if scope_v not in LICENSE_SCOPES:
                raise ValueError(f"Scope must be one of {', '.join(LICENSE_SCOPES)}")

            lic = License(
                name=name,
                publisher=publisher or "",
                license_type=type_v,
                scope=scope_v,
                version=version or None,
                total_seats=seats,
                cost_per_seat=_parse_float(cost_per_seat),
                total_cost=_parse_float(total_cost),
                department=department or None,
                purchase_date=_parse_date(purchase_date),
                start_date=_parse_date(start_date),
                expiry_date=_parse_date(expiry_date),
                invoice_no=invoice_no or None,
                sap_code=sap_code or None,
                description=description or None,
                notes=row_notes or None,
                status="active",
            )
            db.add(lic)
            db.flush()
            db.add(LicenseHistory(
                license_id=lic.id,
                event="Created via bulk import",
                by_user_id=created_by.id,
                by_user_name=created_by.name,
            ))
            created += 1
        except Exception as e:  # noqa: BLE001
            failed.append({"row": i, "name": label, "error": str(e)})

    db.commit()
    return {"created": created, "failed": failed}
