"""
Bulk employee accounts: a downloadable .xlsx template, importing a filled-in copy of it, and exporting
everyone's details. Openpyxl only (no pandas) - the sheets are small and the columns are fixed.
"""
import io
from datetime import datetime, timezone

from fastapi import HTTPException, UploadFile
from openpyxl import Workbook, load_workbook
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
    wb = Workbook()
    ws = wb.active
    ws.title = "Users"
    ws.append(EXPORT_HEADERS)
    for u in db.scalars(select(User).order_by(User.name)).unique().all():
        ws.append([
            u.name, u.username or "", u.email, u.department, u.role, u.account_status,
            "Yes" if u.is_hall_manager else "No",
            u.created_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M") if u.created_at else "",
        ])
    widths = [22, 18, 28, 16, 10, 12, 12, 18]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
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
