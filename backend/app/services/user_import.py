"""
Bulk employee accounts: a downloadable .xlsx template, importing a filled-in copy of it, and exporting
everyone's details. Openpyxl only (no pandas) - the sheets are small and the columns are fixed.
"""
import io
from datetime import datetime, timezone

from fastapi import HTTPException, UploadFile
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User
from app.security import hash_password
from app.services.departments import check_department
from app.services.usernames import check_new_username, suggest_username

TEMPLATE_HEADERS = ["Name", "Username", "Email", "Department", "Password"]
EXPORT_HEADERS = ["Name", "Username", "Email", "Department", "Role", "Status", "Hall manager", "Registered (UTC)"]


def build_template() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Employees"
    ws.append(TEMPLATE_HEADERS)
    ws.append(["Ravi Patil", "ravi.patil", "ravi.patil@example.com", "Production", "Welcome@123"])
    ws.append(["Aarti Shah", "", "aarti.shah@example.com", "HR", "Welcome@456"])  # blank username: made from the name
    widths = [22, 16, 28, 16, 16]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    notes = wb.create_sheet("Read me")
    for row in [
        ["How to use this template"],
        [""],
        ["1. Keep the header row as it is - do not rename, reorder or remove columns."],
        ["2. One employee per row, starting on row 2."],
        ["3. Username is optional - leave it blank and one is made from the Name."],
        ["4. Department must match a department already set up in the helpdesk (see Admin > Departments)."],
        ["5. Password needs at least 8 characters with a letter and a number."],
        ["6. Save as .xlsx and upload it under Admin > Users > All users > Import."],
        ["7. Accounts are created as role 'user' and approved immediately."],
    ]:
        notes.append(row)
    notes.column_dimensions["A"].width = 90
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_export(db: Session) -> bytes:
    # ---- colour palette ----
    BLUE_DARK   = "1D4ED8"   # header bg
    BLUE_LIGHT  = "DBEAFE"   # even row bg
    BLUE_PALE   = "EFF6FF"   # odd row bg
    GREEN_LIGHT = "D1FAE5"   # active / yes badge
    RED_LIGHT   = "FEE2E2"   # deactivated badge
    AMBER_LIGHT = "FEF3C7"   # other roles badge
    PURPLE_LIGHT= "EDE9FE"   # admin badge
    TEAL_LIGHT  = "CCFBF1"   # support badge
    BORDER_CLR  = "BFDBFE"

    thin = Side(style="thin", color=BORDER_CLR)
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    hdr_font  = Font(bold=True, color="FFFFFF", size=11, name="Calibri")
    hdr_fill  = PatternFill("solid", fgColor=BLUE_DARK)
    hdr_align = Alignment(horizontal="center", vertical="center")

    base_font = Font(size=10, name="Calibri")
    bold_font = Font(bold=True, size=10, name="Calibri")

    HEADERS    = ["Sr. No.", "Name", "Username", "Email", "Department", "Role", "Status", "Hall Manager", "Registered (UTC)"]
    COL_WIDTHS = [5,   24,     16,         30,      18,           12,     12,        13,             20]

    ROLE_FILLS = {
        "admin":   PatternFill("solid", fgColor=PURPLE_LIGHT),
        "support": PatternFill("solid", fgColor=TEAL_LIGHT),
        "hod":     PatternFill("solid", fgColor=AMBER_LIGHT),
    }
    STATUS_FILLS = {
        "approved":    PatternFill("solid", fgColor=GREEN_LIGHT),
        "deactivated": PatternFill("solid", fgColor=RED_LIGHT),
    }

    wb = Workbook()
    ws = wb.active
    ws.title = "All Users"

    ws.row_dimensions[1].height = 22
    for col, (h, w) in enumerate(zip(HEADERS, COL_WIDTHS), start=1):
        c = ws.cell(row=1, column=col, value=h)
        c.font = hdr_font
        c.fill = hdr_fill
        c.alignment = hdr_align
        c.border = border
        ws.column_dimensions[get_column_letter(col)].width = w

    ws.freeze_panes = "A2"

    users = db.scalars(select(User).order_by(User.name)).unique().all()
    for i, u in enumerate(users):
        row = i + 2
        ws.row_dimensions[row].height = 18
        is_even = i % 2 == 0
        row_fill = PatternFill("solid", fgColor=BLUE_LIGHT if is_even else BLUE_PALE)
        centre = Alignment(horizontal="center", vertical="center")
        base_align = Alignment(vertical="center", wrap_text=True)

        registered = u.created_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M") if u.created_at else ""
        role_label   = (u.role or "").capitalize()
        status_label = "Active" if u.account_status == "approved" else (u.account_status or "").capitalize()

        values = [
            i + 1,
            u.name or "",
            u.username or "",
            u.email or "",
            u.department or "",
            role_label,
            status_label,
            "Yes" if u.is_hall_manager else "No",
            registered,
        ]
        for col, val in enumerate(values, start=1):
            c = ws.cell(row=row, column=col, value=val)
            c.border = border

            if col == 6:
                c.fill = ROLE_FILLS.get(u.role, row_fill)
                c.font = bold_font if u.role in ROLE_FILLS else base_font
                c.alignment = centre
            elif col == 7:
                c.fill = STATUS_FILLS.get(u.account_status, row_fill)
                c.font = bold_font
                c.alignment = centre
            elif col == 8:
                c.fill = PatternFill("solid", fgColor=GREEN_LIGHT) if u.is_hall_manager else row_fill
                c.font = bold_font if u.is_hall_manager else base_font
                c.alignment = centre
            elif col in (1, 9):
                c.fill = row_fill
                c.font = base_font
                c.alignment = centre
            else:
                c.fill = row_fill
                c.font = base_font
                c.alignment = base_align

    ws.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}1"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_support_export(members: list) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Support Team"

    # ---- colour palette ----
    BLUE_DARK   = "1D4ED8"   # header bg
    BLUE_LIGHT  = "DBEAFE"   # even row bg
    BLUE_PALE   = "EFF6FF"   # odd row bg
    GREEN_LIGHT = "D1FAE5"   # available badge
    AMBER_LIGHT = "FEF3C7"   # on-leave badge
    TEAL_LIGHT  = "CCFBF1"   # yes-notices badge
    BORDER_CLR  = "BFDBFE"

    thin = Side(style="thin", color=BORDER_CLR)
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    hdr_font  = Font(bold=True, color="FFFFFF", size=11, name="Calibri")
    hdr_fill  = PatternFill("solid", fgColor=BLUE_DARK)
    hdr_align = Alignment(horizontal="center", vertical="center")

    base_font = Font(size=10, name="Calibri")
    bold_font = Font(bold=True, size=10, name="Calibri")

    HEADERS = ["Sr. No.", "Name", "Username", "Email", "Department", "Sub-types", "Availability", "Can Post Notices", "Open Tickets"]
    COL_WIDTHS = [5, 22, 16, 30, 18, 34, 14, 16, 12]

    ws.row_dimensions[1].height = 22
    for col, (h, w) in enumerate(zip(HEADERS, COL_WIDTHS), start=1):
        c = ws.cell(row=1, column=col, value=h)
        c.font = hdr_font
        c.fill = hdr_fill
        c.alignment = hdr_align
        c.border = border
        ws.column_dimensions[get_column_letter(col)].width = w

    ws.freeze_panes = "A2"

    for i, m in enumerate(members):
        row = i + 2
        ws.row_dimensions[row].height = 18
        is_even = i % 2 == 0
        row_fill = PatternFill("solid", fgColor=BLUE_LIGHT if is_even else BLUE_PALE)
        wrap_al  = Alignment(vertical="center", wrap_text=True)
        ctr_al   = Alignment(horizontal="center", vertical="center")

        avail = "On Leave" if m.availability == "on_leave" else "Available"
        avail_fill = PatternFill("solid", fgColor=AMBER_LIGHT if m.availability == "on_leave" else GREEN_LIGHT)
        notice_fill = PatternFill("solid", fgColor=TEAL_LIGHT if m.can_post_notices else (BLUE_LIGHT if is_even else BLUE_PALE))
        notice_val  = "Yes" if m.can_post_notices else "No"

        values = [
            i + 1,
            m.name or "",
            m.username or "",
            m.email or "",
            m.department or "",
            ", ".join(m.sub_types or []),
            avail,
            notice_val,
            m.open_tickets or 0,
        ]
        for col, val in enumerate(values, start=1):
            c = ws.cell(row=row, column=col, value=val)
            c.border = border
            if col == 7:
                c.fill = avail_fill
                c.font = bold_font
                c.alignment = ctr_al
            elif col == 8:
                c.fill = notice_fill
                c.font = bold_font if m.can_post_notices else base_font
                c.alignment = ctr_al
            elif col in (1, 9):
                c.fill = row_fill
                c.font = base_font
                c.alignment = ctr_al
            else:
                c.fill = row_fill
                c.font = base_font
                c.alignment = wrap_al

    ws.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}1"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _rows(upload: UploadFile) -> list[list]:
    name = (upload.filename or "").lower()
    data = upload.file.read()
    if not data:
        raise HTTPException(400, "The file is empty")
    if name.endswith(".csv"):
        import csv

        text = data.decode("utf-8-sig", errors="replace")
        return [row for row in csv.reader(io.StringIO(text))]
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:  # noqa: BLE001
        raise HTTPException(400, "Could not read this file. Upload the .xlsx template, filled in, or a .csv with the same columns.")
    ws = wb["Employees"] if "Employees" in wb.sheetnames else wb.worksheets[0]
    return [list(row) for row in ws.iter_rows(values_only=True)]


def import_employees(db: Session, upload: UploadFile, created_by_name: str) -> dict:
    """
    Reads the template (.xlsx or .csv), creates one 'user' account per row, skipping the header and any
    blank row. Every row is validated and reported on its own - one bad row does not stop the others.
    Returns {created: int, failed: [{row, name, error}]}.
    """
    rows = _rows(upload)
    if not rows:
        raise HTTPException(400, "The file has no rows")

    header = [str(c or "").strip().lower() for c in rows[0]]
    expected = [h.lower() for h in TEMPLATE_HEADERS]
    body = rows[1:] if header[: len(expected)] == expected else rows  # tolerate a file with no header row

    created, failed = 0, []
    seen_usernames: set[str] = set()
    for i, row in enumerate(body, start=2 if header[: len(expected)] == expected else 1):
        cells = list(row) + [None] * (5 - len(row))
        name, username, email, department, password = (str(c).strip() if c is not None else "" for c in cells[:5])
        if not any([name, username, email, department, password]):
            continue  # fully blank row
        try:
            if len(name) < 2:
                raise ValueError("Name must be at least 2 characters")
            if "@" not in email or "." not in email.split("@")[-1]:
                raise ValueError("Email does not look valid")
            if len(password) < 8:
                raise ValueError("Password needs at least 8 characters")
            dept = check_department(db, department)
            uname = check_new_username(db, username) if username else suggest_username(db, name)
            if uname in seen_usernames:
                raise ValueError(f"Username '{uname}' is repeated earlier in this file")
            seen_usernames.add(uname)
            user = User(
                name=name, username=uname, email=email.lower(), department=dept,
                password_hash=hash_password(password), role="user", account_status="approved",
            )
            db.add(user)  # not flushed yet (session autoflush is off) - seen_usernames above is what catches
            created += 1  # a duplicate username appearing twice in this same file, not a database round trip
        except HTTPException as e:
            failed.append({"row": i, "name": name or "(blank)", "error": e.detail})
        except Exception as e:  # noqa: BLE001
            failed.append({"row": i, "name": name or "(blank)", "error": str(e)})
    db.commit()
    return {"created": created, "failed": failed}
