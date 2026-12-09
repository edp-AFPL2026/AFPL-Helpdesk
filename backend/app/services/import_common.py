"""
Shared helpers for the bulk-import features (Employees, IT Assets, Vendors, AMC Contracts). Each entity
has its own service module with its own build_template()/import_X(), but they all read an uploaded
.xlsx/.csv the same way and split its header off the same way, so that part lives here once.
"""
import csv
import io

from fastapi import HTTPException, UploadFile
from openpyxl import load_workbook


def read_rows(upload: UploadFile, sheet_name: str | None = None) -> list[list]:
    """Reads an uploaded .xlsx or .csv file into a list of rows (each a list of cell values)."""
    name = (upload.filename or "").lower()
    data = upload.file.read()
    if not data:
        raise HTTPException(400, "The file is empty")
    if name.endswith(".csv"):
        text = data.decode("utf-8-sig", errors="replace")
        return [row for row in csv.reader(io.StringIO(text))]
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:  # noqa: BLE001
        raise HTTPException(400, "Could not read this file. Upload the .xlsx template, filled in, or a .csv with the same columns.")
    ws = wb[sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.worksheets[0]
    return [list(row) for row in ws.iter_rows(values_only=True)]


def split_body(rows: list[list], expected_header: list[str]) -> tuple[list[list], int]:
    """Strips a header row matching `expected_header` (case-insensitive) if present, tolerating a file
    with no header row. Returns (body_rows, first_row_number_for_error_messages)."""
    if not rows:
        raise HTTPException(400, "The file has no rows")
    header = [str(c or "").strip().lower() for c in rows[0]]
    expected = [h.lower() for h in expected_header]
    if header[: len(expected)] == expected:
        return rows[1:], 2
    return rows, 1


def cell(v) -> str:
    return str(v).strip() if v is not None else ""
