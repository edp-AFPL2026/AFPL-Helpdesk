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
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.brand import asset_tag
from app.enums import ASSET_GROUPS as _ENUM_ASSET_GROUPS, asset_group_for_type
from app.models import Asset, AssetHistory, User
from app.services.import_common import cell, read_rows, split_body

import json

STATUSES = ["in_store", "in_use", "upcoming", "under_repair", "expired", "lost"]

# Asset types that have OS Name + License Key fields in the form
SHOW_OS_LICENSE: set[str] = {"Desktop", "CPU", "Laptop", "Server", "Phone", "Tablet"}

# Per-type spec fields: (db_key, column_label) — mirrors the frontend SPEC_SCHEMA exactly
SPEC_SCHEMA: dict[str, list[tuple[str, str]]] = {
    "Desktop": [
        ("cpu", "Processor"), ("motherboard", "Motherboard"), ("ram", "RAM"),
        ("storage", "Storage"), ("gpu", "Graphics"), ("display", "Display"),
    ],
    "CPU": [
        ("cpu", "Processor"), ("motherboard", "Motherboard"), ("ram", "RAM"),
        ("storage", "Storage"), ("gpu", "Graphics"),
    ],
    "Laptop": [
        ("cpu", "Processor"), ("ram", "RAM"), ("storage", "Storage"),
        ("display", "Display"), ("battery", "Battery"),
    ],
    "Server": [
        ("form_factor", "Form Factor"), ("rack_units", "Rack Units (U)"),
        ("cpu", "Processor"), ("cpu_sockets", "CPU Sockets"), ("cpu_cores", "Total Cores"),
        ("ram", "RAM Installed"), ("ram_slots", "RAM Slots"), ("ram_max", "Max RAM Capacity"),
        ("ram_speed", "RAM Speed"), ("storage", "Storage / RAID"), ("drive_bays", "Drive Bays"),
        ("drive_types", "Supported Drive Types"), ("raid", "RAID Controller"),
        ("raid_levels", "RAID Levels"), ("network", "Network Ports"),
        ("network_exp", "Network Expansion"), ("pcie_slots", "PCIe Slots"),
        ("gpu", "GPU / Accelerator"), ("psu", "Power Supply"),
        ("psu_redundancy", "PSU Redundancy"), ("mgmt", "Remote Management"),
        ("os_support", "Supported OS / Hypervisors"), ("dimensions", "Dimensions (H x W x D)"),
        ("weight", "Weight"),
    ],
    "Monitor": [
        ("size", "Screen Size"), ("resolution", "Resolution"), ("panel", "Panel Type"),
        ("refresh_rate", "Refresh Rate"), ("ports", "Ports"),
    ],
    "Printer": [
        ("print_tech", "Print Technology"), ("color", "Color / Mono"),
        ("print_speed", "Print Speed"), ("max_paper", "Max Paper Size"),
        ("duplex", "Duplex"), ("connectivity", "Connectivity"),
    ],
    "Scanner": [
        ("scan_speed", "Scan Speed"), ("resolution", "Optical Resolution"),
        ("max_paper", "Max Paper Size"), ("adf", "ADF Capacity"),
        ("connectivity", "Connectivity"),
    ],
    "Router": [
        ("ports", "Ports"), ("wifi", "Wi-Fi Standard"), ("throughput", "Throughput"),
        ("firmware", "Firmware"), ("ip", "IP Address"),
    ],
    "Switch": [
        ("ports", "No. of Ports"), ("managed", "Managed / Unmanaged"),
        ("capacity", "Switching Capacity"), ("vlan", "VLAN Support"), ("ip", "Management IP"),
    ],
    "Projector": [
        ("lumens", "Brightness"), ("resolution", "Native Resolution"),
        ("throw", "Throw Ratio"), ("lamp", "Lamp Life"), ("connectivity", "Connectivity"),
    ],
    "Phone": [
        ("os", "OS"), ("cpu", "Processor"), ("ram", "RAM"), ("storage", "Storage"),
        ("sim", "SIM"), ("imei", "IMEI"),
    ],
    "Tablet": [
        ("os", "OS"), ("cpu", "Processor"), ("ram", "RAM"), ("storage", "Storage"),
        ("display", "Display"),
    ],
    "AC": [
        ("capacity", "Cooling Capacity"), ("ac_type", "Type"),
        ("energy_star", "Energy Rating"), ("refrigerant", "Refrigerant"), ("power", "Power Input"),
    ],
    "UPS": [
        ("kva", "KVA Rating"), ("kw", "Power (kW)"), ("battery", "Battery Type"),
        ("backup", "Backup Time"), ("input_v", "Input Voltage"), ("phases", "Phases"),
    ],
    "HDPC Machine": [
        ("clamping_force", "Clamping Force"), ("shot_weight", "Shot Weight"),
        ("injection_pressure", "Injection Pressure"), ("platen_size", "Platen Size"),
        ("shot_volume", "Shot Volume"), ("cycle_time", "Avg Cycle Time"),
        ("control_system", "Control System"), ("power_kw", "Power Consumption"),
        ("year_mfg", "Year of Manufacture"), ("alloy", "Suitable Alloy"),
    ],
    "LPDC Machine": [
        ("clamping_force", "Clamping Force"), ("furnace_cap", "Furnace Capacity"),
        ("op_pressure", "Operating Pressure"), ("mold_size", "Mold Size"),
        ("cycle_time", "Avg Cycle Time"), ("control_system", "Control System"),
        ("power_kw", "Power Consumption"), ("year_mfg", "Year of Manufacture"),
        ("alloy", "Alloy Handled"),
    ],
    "GDC": [
        ("mold_capacity", "Mold Capacity"), ("tilt_angle", "Tilt Angle Range"),
        ("op_temp", "Operating Temp."), ("mold_material", "Mold Material"),
        ("cycle_time", "Avg Cycle Time"), ("control_system", "Control System"),
        ("power_kw", "Power Consumption"), ("alloy", "Alloy Handled"),
    ],
    "VMC": [
        ("table_size", "Table Size"), ("xyz_travel", "X / Y / Z Travel"),
        ("spindle_rpm", "Spindle Speed"), ("spindle_kw", "Spindle Power"),
        ("tool_mag", "Tool Magazine (ATC)"), ("cnc_control", "CNC Control"),
        ("axes", "No. of Axes"), ("accuracy", "Positioning Accuracy"),
        ("power_kw", "Power Consumption"), ("year_mfg", "Year of Manufacture"),
    ],
    "HMC": [
        ("pallet_size", "Pallet Size"), ("xyz_travel", "X / Y / Z Travel"),
        ("spindle_rpm", "Spindle Speed"), ("spindle_kw", "Spindle Power"),
        ("tool_mag", "Tool Magazine (ATC)"), ("cnc_control", "CNC Control"),
        ("pallets", "No. of Pallets"), ("axes", "No. of Axes"),
        ("accuracy", "Positioning Accuracy"), ("power_kw", "Power Consumption"),
        ("year_mfg", "Year of Manufacture"),
    ],
}

# Warranty/service column labels per group (start, end)
_WARRANTY_LABELS: dict[str, tuple[str, str]] = {
    "it_major":        ("Warranty Start (YYYY-MM-DD)",         "Warranty End (YYYY-MM-DD)"),
    "office_equipment":("Service/Warranty Start (YYYY-MM-DD)", "Service/Warranty End (YYYY-MM-DD)"),
    "non_it_machine":  ("Service Contract Start (YYYY-MM-DD)", "Service Contract End (YYYY-MM-DD)"),
}


def _type_template_headers(asset_type: str) -> list[str]:
    """Build the ordered column headers for a type-specific import template."""
    spec_fields = SPEC_SCHEMA.get(asset_type, [])
    group_key, _, _ = asset_group_for_type(asset_type)
    if not group_key:
        return TEMPLATE_HEADERS
    is_minor = not _ENUM_ASSET_GROUPS.get(group_key, {}).get("full_tracking", True)
    show_os = asset_type in SHOW_OS_LICENSE
    spec_labels = [lbl for _, lbl in spec_fields]
    if is_minor:
        base = [
            "Type", "Brand", "Model", "Serial Number", "SAP Product Code (optional)",
            "Purchase Date (YYYY-MM-DD)", "Status", "Department", "Location",
        ]
    else:
        ws_lbl, we_lbl = _WARRANTY_LABELS.get(group_key, ("Warranty Start (YYYY-MM-DD)", "Warranty End (YYYY-MM-DD)"))
        base = [
            "Type", "Brand", "Model", "Serial Number", "SAP Product Code",
            "Purchase Date (YYYY-MM-DD)", "Purchase Cost (Rs.)", "Invoice No",
            ws_lbl, we_lbl, "Status", "Department", "Location",
        ]
        if show_os:
            base += ["OS Name", "License Key"]
    return base + spec_labels + ["Notes"]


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
    """A styled, readable .xlsx of every asset."""
    # ---- colour palette ----
    BLUE_DARK    = "1D4ED8"
    BLUE_LIGHT   = "DBEAFE"
    BLUE_PALE    = "EFF6FF"
    GREEN_LIGHT  = "D1FAE5"   # in_use / active
    TEAL_LIGHT   = "CCFBF1"   # in_store
    AMBER_LIGHT  = "FEF3C7"   # upcoming / under_repair
    RED_LIGHT    = "FEE2E2"   # expired / lost
    PURPLE_LIGHT = "EDE9FE"   # under_repair alt
    BORDER_CLR   = "BFDBFE"

    thin   = Side(style="thin", color=BORDER_CLR)
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    hdr_font  = Font(bold=True, color="FFFFFF", size=11, name="Calibri")
    hdr_fill  = PatternFill("solid", fgColor=BLUE_DARK)
    hdr_align = Alignment(horizontal="center", vertical="center")
    base_font = Font(size=10, name="Calibri")
    bold_font = Font(bold=True, size=10, name="Calibri")
    wrap_align  = Alignment(vertical="center", wrap_text=True)
    centre_align = Alignment(horizontal="center", vertical="center")

    STATUS_FILLS = {
        "in_use":       PatternFill("solid", fgColor=GREEN_LIGHT),
        "in_store":     PatternFill("solid", fgColor=TEAL_LIGHT),
        "upcoming":     PatternFill("solid", fgColor=AMBER_LIGHT),
        "under_repair": PatternFill("solid", fgColor=PURPLE_LIGHT),
        "expired":      PatternFill("solid", fgColor=RED_LIGHT),
        "lost":         PatternFill("solid", fgColor=RED_LIGHT),
    }
    STATUS_LABELS = {
        "in_use": "In Use", "in_store": "In Store", "upcoming": "Upcoming",
        "under_repair": "Under Repair", "expired": "Expired", "lost": "Lost",
    }

    HEADERS = [
        "Sr. No.", "Tag", "Type", "Brand", "Model", "Serial No", "SAP Code", "Status", "Vendor",
        "Purchase Date", "Cost (₹)", "Invoice No", "Warranty Start", "Warranty End",
        "Assigned To", "Department", "Location", "OS", "License Key", "Specs", "Notes", "Created",
    ]
    COL_WIDTHS = [
        5,  12, 16, 14, 18, 18, 16, 14, 20,
        14, 12, 14, 14, 14,
        20, 16, 16, 14, 16, 30, 30, 20,
    ]
    # column index (1-based) of "Status" for colour-coding
    STATUS_COL = HEADERS.index("Status") + 1

    wb = Workbook()
    ws = wb.active
    ws.title = "Assets"

    ws.row_dimensions[1].height = 22
    for col, (h, w) in enumerate(zip(HEADERS, COL_WIDTHS), start=1):
        c = ws.cell(row=1, column=col, value=h)
        c.font = hdr_font
        c.fill = hdr_fill
        c.alignment = hdr_align
        c.border = border
        ws.column_dimensions[get_column_letter(col)].width = w

    ws.freeze_panes = "A2"

    assets = db.scalars(select(Asset).where(Asset.is_archived.is_(False)).order_by(Asset.id)).unique().all()
    for i, a in enumerate(assets):
        row = i + 2
        ws.row_dimensions[row].height = 18
        is_even = i % 2 == 0
        row_fill = PatternFill("solid", fgColor=BLUE_LIGHT if is_even else BLUE_PALE)

        status_label = STATUS_LABELS.get(a.status or "", a.status or "")
        values = [
            i + 1,
            asset_tag(a.id),
            a.type or "",
            a.brand or "",
            a.model or "",
            a.serial_number or "",
            a.sap_product_code or "",
            status_label,
            a.vendor.name if a.vendor else "",
            a.purchase_date.isoformat() if a.purchase_date else "",
            float(a.purchase_cost) if a.purchase_cost else "",
            a.invoice_no or "",
            a.warranty_start.isoformat() if a.warranty_start else "",
            a.warranty_end.isoformat() if a.warranty_end else "",
            a.assigned_to.name if a.assigned_to else "",
            a.department or "",
            a.location or "",
            a.os_name or "",
            a.license_key or "",
            a.specs or "",
            a.notes or "",
            a.created_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M") if a.created_at else "",
        ]
        for col, val in enumerate(values, start=1):
            c = ws.cell(row=row, column=col, value=val)
            c.border = border
            if col == STATUS_COL:
                c.fill = STATUS_FILLS.get(a.status or "", row_fill)
                c.font = bold_font
                c.alignment = centre_align
            elif col in (1, 10, 11, 13, 14, 22):
                c.fill = row_fill
                c.font = base_font
                c.alignment = centre_align
            else:
                c.fill = row_fill
                c.font = base_font
                c.alignment = wrap_align

    ws.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}1"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


USERS_OVERVIEW_EXPORT_HEADERS = ["Name", "Email", "Department", "Role", "Assets", "AMC Contracts"]


def build_users_overview_export(rows: list) -> bytes:
    """A styled .xlsx of the 'Assets & AMC by User' table."""
    BLUE_DARK    = "1D4ED8"
    BLUE_LIGHT   = "DBEAFE"
    BLUE_PALE    = "EFF6FF"
    GREEN_LIGHT  = "D1FAE5"   # has assets
    TEAL_LIGHT   = "CCFBF1"   # has AMC contracts
    AMBER_LIGHT  = "FEF3C7"   # HOD role
    PURPLE_LIGHT = "EDE9FE"   # admin role
    PINK_LIGHT   = "FCE7F3"   # support role
    BORDER_CLR   = "BFDBFE"

    thin   = Side(style="thin", color=BORDER_CLR)
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    hdr_font  = Font(bold=True, color="FFFFFF", size=11, name="Calibri")
    hdr_fill  = PatternFill("solid", fgColor=BLUE_DARK)
    hdr_align = Alignment(horizontal="center", vertical="center")
    base_font = Font(size=10, name="Calibri")
    bold_font = Font(bold=True, size=10, name="Calibri")
    wrap_align   = Alignment(vertical="center", wrap_text=True)
    centre_align = Alignment(horizontal="center", vertical="center")

    ROLE_FILLS = {
        "admin":   PatternFill("solid", fgColor=PURPLE_LIGHT),
        "support": PatternFill("solid", fgColor=PINK_LIGHT),
        "hod":     PatternFill("solid", fgColor=AMBER_LIGHT),
    }

    HEADERS    = ["Sr. No.", "Name", "Email", "Department", "Role", "Assets Assigned", "AMC Contracts"]
    COL_WIDTHS = [5,   26,     32,      20,            14,     16,                16]

    ROLE_COL   = HEADERS.index("Role") + 1
    ASSET_COL  = HEADERS.index("Assets Assigned") + 1
    AMC_COL    = HEADERS.index("AMC Contracts") + 1

    wb = Workbook()
    ws = wb.active
    ws.title = "Assets & AMC by User"

    ws.row_dimensions[1].height = 22
    for col, (h, w) in enumerate(zip(HEADERS, COL_WIDTHS), start=1):
        c = ws.cell(row=1, column=col, value=h)
        c.font = hdr_font
        c.fill = hdr_fill
        c.alignment = hdr_align
        c.border = border
        ws.column_dimensions[get_column_letter(col)].width = w

    ws.freeze_panes = "A2"

    for i, u in enumerate(rows):
        row = i + 2
        ws.row_dimensions[row].height = 18
        is_even = i % 2 == 0
        row_fill = PatternFill("solid", fgColor=BLUE_LIGHT if is_even else BLUE_PALE)
        role_str = "HOD" if u.role == "hod" else (u.role or "").capitalize()

        values = [
            i + 1, u.name, u.email, u.department, role_str, u.asset_count, u.amc_count,
        ]
        for col, val in enumerate(values, start=1):
            c = ws.cell(row=row, column=col, value=val)
            c.border = border

            if col == ROLE_COL:
                c.fill = ROLE_FILLS.get(u.role or "", row_fill)
                c.font = bold_font if u.role in ROLE_FILLS else base_font
                c.alignment = centre_align
            elif col == ASSET_COL:
                c.fill = PatternFill("solid", fgColor=GREEN_LIGHT) if u.asset_count > 0 else row_fill
                c.font = bold_font if u.asset_count > 0 else base_font
                c.alignment = centre_align
            elif col == AMC_COL:
                c.fill = PatternFill("solid", fgColor=TEAL_LIGHT) if u.amc_count > 0 else row_fill
                c.font = bold_font if u.amc_count > 0 else base_font
                c.alignment = centre_align
            elif col == 1:
                c.fill = row_fill
                c.font = base_font
                c.alignment = centre_align
            else:
                c.fill = row_fill
                c.font = base_font
                c.alignment = wrap_align

    ws.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}1"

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


def build_template_for_type(asset_type: str) -> bytes:
    """
    Generate a type-specific import template with individual spec-field columns.
    Falls back to the group template if the type has no spec schema.
    """
    from openpyxl.styles import Font as _Font, PatternFill as _Fill, Alignment as _Align

    spec_fields = SPEC_SCHEMA.get(asset_type)
    group_key, _, _ = asset_group_for_type(asset_type)
    if not spec_fields or not group_key:
        return build_template(group_key)

    headers = _type_template_headers(asset_type)
    is_minor = not _ENUM_ASSET_GROUPS.get(group_key, {}).get("full_tracking", True)
    show_os  = asset_type in SHOW_OS_LICENSE

    # Build an example row with realistic placeholder text
    spec_placeholders = {
        "Processor": "e.g. Intel Core i7-1265U",
        "Motherboard": "e.g. Asus Prime B660M-A",
        "RAM": "e.g. 16 GB DDR4",
        "RAM Installed": "e.g. 64 GB ECC DDR4",
        "Storage": "e.g. 512 GB NVMe SSD",
        "Storage / RAID": "e.g. 4 x 1.8 TB SAS (RAID 5)",
        "Display": "e.g. 15.6\" FHD IPS",
        "Battery": "e.g. 56 Wh (~8 hrs)",
        "Graphics": "e.g. NVIDIA RTX 3050 (optional)",
        "GPU / Accelerator": "e.g. NVIDIA Tesla T4 (optional)",
        "Screen Size": "e.g. 24\"", "Resolution": "e.g. 1920 x 1080",
        "Panel Type": "e.g. IPS", "Refresh Rate": "e.g. 75 Hz",
        "Print Technology": "e.g. Laser", "Color / Mono": "e.g. Color",
        "Print Speed": "e.g. 30 ppm", "Max Paper Size": "e.g. A4",
        "Duplex": "e.g. Auto duplex", "Connectivity": "e.g. USB, LAN, Wi-Fi",
        "Cooling Capacity": "e.g. 1.5 ton", "KVA Rating": "e.g. 10 KVA",
        "Clamping Force": "e.g. 400 tons", "Spindle Speed": "e.g. 8000 RPM",
    }
    if is_minor:
        example = [asset_type, "", "", "", "", "", "in_store", "", ""]
    else:
        example = [asset_type, "", "", "", "SAP-XXX-001", "", "", "", "", "", "in_store", "", ""]
        if show_os:
            example = list(example) + ["", ""]
    spec_example = [spec_placeholders.get(lbl, "") for _, lbl in spec_fields]
    example = list(example) + spec_example + [""]  # Notes blank

    wb = Workbook()
    ws = wb.active
    ws.title = asset_type
    ws.append(headers)
    ws.append(example)

    # Style the header row
    HDR_FILL  = _Fill("solid", fgColor="1D4ED8")
    HDR_FONT  = _Font(bold=True, color="FFFFFF", size=10, name="Calibri")
    HDR_ALIGN = _Align(horizontal="center", vertical="center", wrap_text=True)
    SPEC_FILL = _Fill("solid", fgColor="DBEAFE")   # light blue tint for spec columns
    SPEC_FONT = _Font(bold=True, color="1D4ED8", size=10, name="Calibri")

    base_hdr_count = len(headers) - len(spec_fields) - 1   # -1 for Notes at end
    for i, h in enumerate(headers, start=1):
        c = ws.cell(row=1, column=i)
        c.alignment = HDR_ALIGN
        if i > base_hdr_count and i <= base_hdr_count + len(spec_fields):
            # Spec field — tinted blue header
            c.fill = SPEC_FILL
            c.font = SPEC_FONT
        else:
            c.fill = HDR_FILL
            c.font = HDR_FONT
        # Column width based on content
        w = max(14, len(h) + 2)
        ws.column_dimensions[get_column_letter(i)].width = min(w, 32)
    ws.row_dimensions[1].height = 36

    # Read me sheet
    notes = wb.create_sheet("Read me")
    spec_col_names = ", ".join(lbl for _, lbl in spec_fields)
    for row_text in [
        [f"Import template — {asset_type}"],
        [""],
        ["1. Keep the header row as it is — do not rename, reorder or remove columns."],
        ["2. One asset per row, starting on row 2 (the example row can be replaced)."],
        ["3. Type must be filled in for every row; SAP Product Code is required (except IT Accessories)."],
        ["4. Dates must be YYYY-MM-DD (e.g. 2026-03-15)."],
        ["5. Status: one of " + ", ".join(STATUSES) + " (defaults to in_store if left blank)."],
        ["6. Blue columns are type-specific spec fields: " + spec_col_names + "."],
        ["   Fill in the ones you have. Each is stored as a named field (shown on the asset detail page)."],
        ["7. Save as .xlsx and upload it under Company Assets > Add Asset > Import."],
    ]:
        notes.append(row_text)
    notes.column_dimensions["A"].width = 100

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
    _wb = None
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

    # Detect type-specific template (sheet name = asset type with a known spec schema)
    _specific_type: str | None = None
    for _sn in (_wb.sheetnames if _wb else []):
        if _sn in SPEC_SCHEMA:
            _specific_type = _sn
            break

    if _specific_type:
        type_hdrs = _type_template_headers(_specific_type)
        upload.file.seek(0)
        rows = read_rows(upload, sheet_name=_specific_type)
        body, start = split_body(rows, type_hdrs)
        # Override fallback group from the type
        _fg, _fc, _fcl = asset_group_for_type(_specific_type)
        if _fg:
            _fallback_group, _fallback_cat, _fallback_cls = _fg, _fc, _fcl
    else:
        rows = read_rows(upload, sheet_name="Assets")
        body, start = split_body(rows, TEMPLATE_HEADERS)
        type_hdrs = None

    created, failed = 0, []
    for i, row in enumerate(body, start=start):
        if type_hdrs:
            # Type-specific template: build a dict from header → value for flexible lookup
            cells_ext = list(row) + [None] * max(0, len(type_hdrs) - len(row))
            vals = {h.lower(): cell(c) for h, c in zip(type_hdrs, cells_ext)}

            type_         = vals.get("type", "")
            brand         = vals.get("brand", "") or None
            model         = vals.get("model", "") or None
            serial        = vals.get("serial number", "") or None
            sap_code      = vals.get("sap product code", "") or vals.get("sap product code (optional)", "") or ""
            purchase_date = vals.get("purchase date (yyyy-mm-dd)", "")
            purchase_cost = vals.get("purchase cost (rs.)", "") or None
            invoice_no    = vals.get("invoice no", "") or None
            # Warranty/service dates — accept any of the three label variants
            warranty_start = (
                vals.get("warranty start (yyyy-mm-dd)") or
                vals.get("service/warranty start (yyyy-mm-dd)") or
                vals.get("service contract start (yyyy-mm-dd)") or ""
            )
            warranty_end   = (
                vals.get("warranty end (yyyy-mm-dd)") or
                vals.get("service/warranty end (yyyy-mm-dd)") or
                vals.get("service contract end (yyyy-mm-dd)") or ""
            )
            status        = vals.get("status", "")
            department    = vals.get("department", "") or None
            location      = vals.get("location", "") or None
            os_name       = vals.get("os name", "") or None
            license_key   = vals.get("license key", "") or None
            row_notes     = vals.get("notes", "") or None

            # Collect spec fields into a JSON object
            spec_fields = SPEC_SCHEMA.get(_specific_type or "", [])
            specs_dict = {}
            for key, lbl in spec_fields:
                v = vals.get(lbl.lower(), "")
                if v:
                    specs_dict[key] = v
            specs = json.dumps(specs_dict) if specs_dict else None

            is_minor = not _ENUM_ASSET_GROUPS.get(
                asset_group_for_type(_specific_type or "")[0] or "", {}
            ).get("full_tracking", True)
        else:
            cells = list(row) + [None] * (len(TEMPLATE_HEADERS) - len(row))
            (type_, brand, model, serial, sap_code, purchase_date, purchase_cost, invoice_no,
             warranty_start, warranty_end, status, department, location, specs, os_name,
             license_key, row_notes) = (cell(c) for c in cells[: len(TEMPLATE_HEADERS)])
            is_minor = False

        if not any([type_, sap_code, serial, brand]):
            continue  # fully blank row
        label = type_ or "(blank)"
        try:
            if len(type_) < 2:
                raise ValueError("Type must be at least 2 characters")
            if not is_minor and not sap_code:
                raise ValueError("SAP Product Code is required")
            status_v = (status or "").lower() or "in_store"
            if status_v not in STATUSES:
                raise ValueError(f"Status must be one of {', '.join(STATUSES)}")
            _grp, _cat, _cls = asset_group_for_type(type_)
            if _grp is None:
                _grp, _cat, _cls = _fallback_group, _fallback_cat, _fallback_cls
            a = Asset(
                type=type_, asset_group=_grp, category=_cat, asset_class=_cls,
                brand=brand or None, model=model or None, serial_number=serial or None,
                sap_product_code=sap_code or None, purchase_date=_parse_date(purchase_date),
                purchase_cost=_parse_cost(purchase_cost), invoice_no=invoice_no or None,
                warranty_start=_parse_date(warranty_start), warranty_end=_parse_date(warranty_end),
                status=status_v, department=department or None, owner_department=department or None,
                location=location or None, specs=specs or None,
                os_name=os_name or None, license_key=license_key or None, notes=row_notes or None,
            )
            db.add(a)
            db.flush()
            db.add(AssetHistory(asset_id=a.id, event="Added to inventory (bulk import)", by_user_id=created_by.id, by_user_name=created_by.name))
            created += 1
        except Exception as e:  # noqa: BLE001
            failed.append({"row": i, "name": label, "error": str(e)})
    db.commit()
    return {"created": created, "failed": failed}
