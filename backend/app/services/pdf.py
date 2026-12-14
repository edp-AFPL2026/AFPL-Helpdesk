"""Printable ticket summary and department complaints report with company branding."""
import io
from collections import Counter, defaultdict
from datetime import datetime, timezone
from xml.sax.saxutils import escape

from reportlab.graphics.shapes import Drawing, Rect, String as GStr
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable, Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle,
)

from app import brand
from app.models import Ticket
from app.services.storage import image_bytes

PRIMARY   = colors.HexColor(brand.PRIMARY)
ACCENT    = colors.HexColor(brand.ACCENT)
LIGHT_BG  = colors.HexColor("#F5F7FB")
GREEN     = colors.HexColor("#1e8e5a")
RED       = colors.HexColor("#c0392b")
ORANGE    = colors.HexColor("#e07422")
BLUE_GREY = colors.HexColor("#5a6a80")

_STATUS_HEX = {
    "Open": "#e07422",
    "In Progress": brand.PRIMARY,
    "Closed": "#1e8e5a",
    "Rejected": "#c0392b",
    "Pending Approval": brand.PRIMARY,
}

def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _fmt(dt: datetime | None) -> str:
    return dt.strftime("%d %b %Y, %H:%M") if dt else "-"


def build_ticket_pdf(t: Ticket) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=15 * mm, bottomMargin=18 * mm,
        title=f"Ticket {t.code}", author=brand.COMPANY_NAME,
    )
    ss = getSampleStyleSheet()
    h_company = ParagraphStyle("hc", parent=ss["Title"], textColor=PRIMARY, fontSize=16, alignment=0, spaceAfter=0)
    sub = ParagraphStyle("sub", parent=ss["Normal"], textColor=colors.grey, fontSize=9)
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], textColor=PRIMARY, spaceBefore=10, spaceAfter=4)
    body = ParagraphStyle("body", parent=ss["Normal"], fontSize=10, leading=14)
    small = ParagraphStyle("small", parent=ss["Normal"], fontSize=9, leading=12)

    story = []

    # ---- header with logo
    logo = Image(str(brand.LOGO_PATH), width=22 * mm, height=22 * mm * 0.66) if brand.LOGO_PATH.exists() else ""
    head = Table(
        [[logo, [Paragraph(brand.COMPANY_NAME, h_company), Paragraph("IT Support &amp; Facility Management", sub)]]],
        colWidths=[28 * mm, None],
    )
    head.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LINEBELOW", (0, 0), (-1, 0), 1.5, ACCENT),
                              ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    story += [head, Spacer(1, 8)]

    story.append(Paragraph(f"Ticket {t.code}: {escape(t.title)}", ss["Heading1"]))

    # ---- details
    details = [
        ["Status", t.status, "Priority", t.priority],
        ["Category", t.category, "Department", t.department],
        ["Raised by", t.raised_by_name, "Assigned to", t.assigned_to.name if t.assigned_to else "Unassigned"],
        ["Created", _fmt(t.created_at), "Closed", _fmt(t.closed_at)],
        ["Computer", t.computer_name or "-", "Windows user", t.os_username or "-"],
        ["IP address", t.client_ip or "-", "Device", {"pc": "PC", "mobile": "Mobile / tablet"}.get(t.device_type or "", "-")],
    ]
    tbl = Table(details, colWidths=[28 * mm, 55 * mm, 28 * mm, 55 * mm])
    tbl.setStyle(TableStyle([
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"), ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
        ("TEXTCOLOR", (0, 0), (0, -1), PRIMARY), ("TEXTCOLOR", (2, 0), (2, -1), PRIMARY),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.lightgrey),
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F5F7FB")),
    ]))
    story += [tbl, Paragraph("Description", h2), Paragraph(escape(t.description).replace("\n", "<br/>"), body)]

    # ---- screenshot
    raw = image_bytes(t.image_path)
    if raw:
        try:
            from PIL import Image as PILImage

            w, h = PILImage.open(io.BytesIO(raw)).size
            max_w = 120 * mm
            scale = min(max_w / w, (80 * mm) / h)
            story += [Paragraph("Attachment", h2), Image(io.BytesIO(raw), width=w * scale, height=h * scale)]
        except Exception:  # noqa: BLE001
            pass

    # ---- timeline
    story.append(Paragraph("Timeline", h2))
    events = [(h.created_at, f"Status: {h.status} (by {h.changed_by_name})") for h in t.history]
    events += [
        (r.created_at, f"Reassigned {r.from_user_name or 'Unassigned'} -> {r.to_user_name} (by {r.by_user_name})")
        for r in t.reassignments
    ]
    events.sort(key=lambda e: e[0])
    rows = [["When", "Event"]] + [[_fmt(when), text] for when, text in events]
    tl = Table([[Paragraph(escape(c), small) for c in r] for r in rows], colWidths=[40 * mm, None])
    tl.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), PRIMARY), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                            ("GRID", (0, 0), (-1, -1), 0.4, colors.lightgrey)]))
    story.append(tl)

    # ---- comments
    story.append(Paragraph("Comments", h2))
    if t.comments:
        for c in t.comments:
            story.append(Paragraph(f"<b>{escape(c.author_name)}</b> <font color='grey'>({_fmt(c.created_at)})</font>", small))
            story.append(Paragraph(escape(c.text).replace("\n", "<br/>"), body))
            story.append(Spacer(1, 4))
    else:
        story.append(Paragraph("No comments.", small))

    def footer(canvas, d):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.grey)
        canvas.drawString(18 * mm, 10 * mm, f"{brand.COMPANY_NAME}  |  Printed {datetime.now().strftime('%d %b %Y %H:%M')}")
        canvas.drawRightString(A4[0] - 18 * mm, 10 * mm, f"Page {d.page}")
        canvas.restoreState()

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()


def _fmt_day(dt: datetime | None) -> str:
    return dt.strftime("%d %b %Y") if dt else "—"


def _days_open(t) -> str:
    if not t.created_at:
        return "—"
    end = _aware(t.closed_at) if t.closed_at else datetime.now(timezone.utc)
    return str((end - _aware(t.created_at)).days)


def _section_heading(text: str, style) -> list:
    return [Paragraph(text, style), HRFlowable(width="100%", thickness=1, color=ACCENT, spaceAfter=4)]


def _bar_chart_drawing(title: str, pairs: list, draw_w: float, draw_h: float) -> Drawing:
    """Horizontal bar chart. pairs = [(label, value, '#rrggbb'), ...]"""
    ml, mr, mt, mb = 62, 28, 16, 4   # margins in points
    n = len(pairs)
    max_val = max((v for _, v, _ in pairs), default=1) or 1
    bar_area = draw_w - ml - mr
    slot_h = (draw_h - mt - mb) / n
    bar_h = slot_h * 0.52

    d = Drawing(draw_w, draw_h)
    # title
    d.add(GStr(draw_w / 2, draw_h - 9, title,
               fontName="Helvetica-Bold", fontSize=7.5,
               textAnchor="middle", fillColor=PRIMARY))
    for i, (lbl, val, clr) in enumerate(pairs):
        y = mb + (n - 1 - i) * slot_h + (slot_h - bar_h) / 2
        filled = (val / max_val) * bar_area if val > 0 else 0
        # background track
        d.add(Rect(ml, y, bar_area, bar_h,
                   fillColor=colors.HexColor("#e8eef7"), strokeColor=None))
        if filled > 0:
            d.add(Rect(ml, y, filled, bar_h,
                       fillColor=colors.HexColor(clr), strokeColor=None))
        # label (left)
        d.add(GStr(ml - 3, y + bar_h / 2 - 3.5, lbl,
                   fontName="Helvetica", fontSize=6.5,
                   textAnchor="end", fillColor=colors.HexColor("#444")))
        # count (right)
        d.add(GStr(ml + bar_area + 3, y + bar_h / 2 - 3.5, str(val),
                   fontName="Helvetica-Bold", fontSize=6.5,
                   textAnchor="start", fillColor=colors.HexColor("#333")))
    return d


def build_report_pdf(
    tickets: list,
    dept_name: str,
    date_from: str | None,
    date_to: str | None,
    status_filter: str | None,
    priority_filter: str | None,
    category_filter: str | None,
    include_description: bool = False,
    include_solution: bool = True,
    include_comments: bool = False,
) -> bytes:
    """Department complaints report — portrait A4."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=A4,
        leftMargin=18 * mm, rightMargin=18 * mm, topMargin=14 * mm, bottomMargin=18 * mm,
        title=f"Complaints Report — {dept_name}", author=brand.COMPANY_NAME,
    )
    # usable width in points  ≈ 174 mm × 2.835 ≈ 493 pt
    W = A4[0] - 36 * mm

    ss = getSampleStyleSheet()
    h_co    = ParagraphStyle("rh_co",   parent=ss["Normal"],   textColor=PRIMARY,     fontSize=14, fontName="Helvetica-Bold", leading=17, spaceAfter=1)
    h_sub   = ParagraphStyle("rh_sub",  parent=ss["Normal"],   textColor=colors.grey, fontSize=8,  leading=10, spaceAfter=0)
    h_rep   = ParagraphStyle("rh_rep",  parent=ss["Normal"],   textColor=PRIMARY,     fontSize=12, fontName="Helvetica-Bold", leading=15, spaceBefore=5, spaceAfter=1)
    h_meta  = ParagraphStyle("rh_meta", parent=ss["Normal"],   textColor=colors.grey, fontSize=7.5, leading=10, spaceAfter=0)
    h2      = ParagraphStyle("rh2",     parent=ss["Normal"],   textColor=PRIMARY,     fontSize=9.5, fontName="Helvetica-Bold", spaceBefore=8, spaceAfter=1)
    body    = ParagraphStyle("rbody",   parent=ss["Normal"],   fontSize=8.5, leading=12)
    small   = ParagraphStyle("rsmall",  parent=ss["Normal"],   fontSize=7.5, leading=10)
    small_b = ParagraphStyle("rsmallb", parent=small,          fontName="Helvetica-Bold")
    label   = ParagraphStyle("rlabel",  parent=ss["Normal"],   textColor=colors.grey, fontSize=6.5, leading=8)
    italic  = ParagraphStyle("rital",   parent=ss["Normal"],   fontSize=7.5, leading=10, fontName="Helvetica-Oblique")

    story: list = []

    # ── header: logo left, company name + subtitle right ──────────────────────
    logo_cell = Image(str(brand.LOGO_PATH), width=20 * mm, height=14 * mm) if brand.LOGO_PATH.exists() else Spacer(1, 1)
    name_cell = Table(
        [[Paragraph(escape(brand.COMPANY_NAME), h_co)],
         [Paragraph("IT Support &amp; Facility Management", h_sub)]],
        colWidths=[W - 24 * mm],
    )
    name_cell.setStyle(TableStyle([
        ("TOPPADDING",    (0, 0), (-1, -1), 1),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
        ("LEFTPADDING",   (0, 0), (-1, -1), 0),
    ]))
    head_tbl = Table([[logo_cell, name_cell]], colWidths=[24 * mm, W - 24 * mm])
    head_tbl.setStyle(TableStyle([
        ("VALIGN",        (0, 0), (-1, -1), "MIDDLE"),
        ("LINEBELOW",     (0, 0), (-1, 0),  1.5, PRIMARY),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING",    (0, 0), (-1, -1), 2),
        ("LEFTPADDING",   (1, 0), (1, 0),   4),
    ]))
    story += [head_tbl, Spacer(1, 5)]

    # ── report title + filter meta line ──────────────────────────────────────
    if date_from and date_to:
        period = f"{date_from}  –  {date_to}"
    elif date_from:
        period = f"From {date_from}"
    elif date_to:
        period = f"Up to {date_to}"
    else:
        period = "All time"

    meta_parts = [f"<b>Department:</b> {escape(dept_name)}", f"<b>Period:</b> {period}"]
    if status_filter:   meta_parts.append(f"<b>Status:</b> {escape(status_filter)}")
    if priority_filter: meta_parts.append(f"<b>Priority:</b> {escape(priority_filter)}")
    if category_filter: meta_parts.append(f"<b>Category:</b> {escape(category_filter)}")
    meta_parts.append(f"<b>Generated:</b> {datetime.now().strftime('%d %b %Y, %H:%M')}")

    story += [
        Paragraph("Department Complaints Report", h_rep),
        Paragraph("   |   ".join(meta_parts), h_meta),
        Spacer(1, 7),
    ]

    # ── summary stat boxes (7 boxes, all exactly W wide) ─────────────────────
    today = datetime.now(timezone.utc).date()
    sc = Counter(t.status for t in tickets)
    res_days = [
        (_aware(t.closed_at) - _aware(t.created_at)).total_seconds() / 86400
        for t in tickets
        if t.status == "Closed" and t.created_at and t.closed_at
    ]
    avg_res = f"{sum(res_days)/len(res_days):.1f} d" if res_days else "N/A"
    overdue = sum(1 for t in tickets if t.target_date and t.target_date < today and t.status not in ("Closed", "Rejected"))

    _stat_boxes = [
        ("Total",        str(len(tickets)),             "#3a609c", "#e8eef7"),
        ("Open",         str(sc.get("Open", 0)),        "#b05a10", "#fdf0e6"),
        ("In Progress",  str(sc.get("In Progress", 0)), "#1a5a8a", "#e6f0fb"),
        ("Closed",       str(sc.get("Closed", 0)),      "#1a7a4a", "#e6f7ee"),
        ("Rejected",     str(sc.get("Rejected", 0)),    "#8a1a1a", "#fbe6e6"),
        ("Avg Resolve",  avg_res,                       "#555566", "#f0f0f4"),
        ("Overdue",      str(overdue),                  "#7a4a00", "#fff3e0"),
    ]
    n_boxes = len(_stat_boxes)
    box_w = W / n_boxes
    _lbl_st = [ParagraphStyle(f"sl{i}", parent=label, alignment=1) for i in range(n_boxes)]
    _val_st = [ParagraphStyle(f"sv{i}", parent=ss["Normal"], fontSize=14, alignment=1,
                               fontName="Helvetica-Bold", leading=16) for i in range(n_boxes)]
    box_labels = [Paragraph(f'<font color="{fg}"><b>{lbl}</b></font>', _lbl_st[i])
                  for i, (lbl, _, fg, _) in enumerate(_stat_boxes)]
    box_vals   = [Paragraph(f'<font color="{fg}"><b>{val}</b></font>', _val_st[i])
                  for i, (_, val, fg, _) in enumerate(_stat_boxes)]
    box_tbl = Table([box_labels, box_vals], colWidths=[box_w] * n_boxes, rowHeights=[11, 20])
    box_cmds = [
        ("ALIGN",         (0, 0), (-1, -1), "CENTER"),
        ("VALIGN",        (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING",    (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("BOX",           (0, 0), (-1, -1), 0.5, colors.lightgrey),
    ]
    for i, (_, _, _, bg) in enumerate(_stat_boxes):
        box_cmds += [
            ("BACKGROUND", (i, 0), (i, -1), colors.HexColor(bg)),
            ("LINEBEFORE", (i, 0), (i, -1), 0.5, colors.HexColor("#c0c8d8")),
        ]
    box_tbl.setStyle(TableStyle(box_cmds))
    story += [*_section_heading("Summary", h2), box_tbl, Spacer(1, 8)]

    # ── charts: status distribution + priority distribution ───────────────────
    pc = Counter(t.priority for t in tickets)
    half_w = W / 2 - 3    # points; two charts side-by-side with a small gap
    chart_h = 90.0         # points

    status_pairs = [
        ("Open",          sc.get("Open", 0),           "#e07422"),
        ("In Progress",   sc.get("In Progress", 0),    "#3a609c"),
        ("Closed",        sc.get("Closed", 0),         "#1e8e5a"),
        ("Rejected",      sc.get("Rejected", 0),       "#c0392b"),
        ("Pend. Approval",sc.get("Pending Approval",0),"#7a5aa0"),
    ]
    priority_pairs = [
        ("Critical", pc.get("Critical", 0), "#c0392b"),
        ("High",     pc.get("High", 0),     "#e07422"),
        ("Medium",   pc.get("Medium", 0),   "#3a609c"),
        ("Low",      pc.get("Low", 0),      "#1e8e5a"),
    ]

    chart1 = _bar_chart_drawing("Status Distribution",   status_pairs,   half_w, chart_h)
    chart2 = _bar_chart_drawing("Priority Distribution", priority_pairs, half_w, chart_h)

    chart_tbl = Table([[chart1, chart2]], colWidths=[half_w, half_w])
    chart_tbl.setStyle(TableStyle([
        ("VALIGN",      (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING",(0, 0), (-1, -1), 0),
        ("BOX",         (0, 0), (-1, -1), 0.4, colors.HexColor("#d0d8e8")),
        ("BACKGROUND",  (0, 0), (-1, -1), colors.HexColor("#f8fafd")),
    ]))
    story += [*_section_heading("Charts", h2), chart_tbl, Spacer(1, 8)]

    # ── by-category table (cols sum exactly to W) ─────────────────────────────
    cat_data: dict = defaultdict(Counter)
    for t in tickets:
        cat_data[t.category or "—"][t.status] += 1

    _cat_statuses = ["Open", "In Progress", "Closed", "Rejected", "Pending Approval"]
    # 7 cols: Category(32%) + Total(8%) + 5 statuses(12% each) = 100%
    cat_col_w = [W * 0.32, W * 0.08] + [W * 0.12] * 5
    cat_hdr = [Paragraph(h, small_b) for h in ["Category", "Total", *_cat_statuses]]
    cat_rows_data = [cat_hdr]
    for cat, cnts in sorted(cat_data.items()):
        cat_rows_data.append([
            Paragraph(escape(cat), small),
            Paragraph(str(sum(cnts.values())), small_b),
            *[Paragraph(str(cnts.get(s, 0)) if cnts.get(s, 0) else "—", small) for s in _cat_statuses],
        ])
    cat_tbl = Table(cat_rows_data, colWidths=cat_col_w, repeatRows=1)
    cat_tbl.setStyle(TableStyle([
        ("BACKGROUND",    (0, 0),  (-1, 0),  PRIMARY),
        ("TEXTCOLOR",     (0, 0),  (-1, 0),  colors.white),
        ("ROWBACKGROUNDS",(0, 1),  (-1, -1), [colors.white, LIGHT_BG]),
        ("GRID",          (0, 0),  (-1, -1), 0.3, colors.HexColor("#d0d8e8")),
        ("FONTSIZE",      (0, 0),  (-1, -1), 7.5),
        ("ALIGN",         (1, 0),  (-1, -1), "CENTER"),
        ("VALIGN",        (0, 0),  (-1, -1), "MIDDLE"),
        ("TOPPADDING",    (0, 0),  (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0),  (-1, -1), 3),
    ]))
    story += [*_section_heading("By Category", h2), cat_tbl, Spacer(1, 8)]

    # ── ticket list table (8 cols, sum = W exactly) ───────────────────────────
    # Sr.No.(6%) + Code(10%) + Title(28%) + Priority(9%) + Status(12%) + RaisedBy(13%) + AssignedTo(13%) + Created(9%) = 100%
    tl_col_w = [W*0.06, W*0.10, W*0.28, W*0.09, W*0.12, W*0.13, W*0.13, W*0.09]
    tl_hdr = [Paragraph(h, small_b) for h in ["Sr. No.", "Code", "Title / Category", "Priority", "Status", "Raised By", "Assigned To", "Created"]]
    tl_rows = [tl_hdr]
    for idx, t in enumerate(tickets, 1):
        sh = _STATUS_HEX.get(t.status, "#333")
        tl_rows.append([
            Paragraph(f'<para alignment="center">{idx}</para>', small),
            Paragraph(f'<b>{escape(t.code)}</b>', small),
            Paragraph(f'{escape(t.title)}<br/><font color="#888888" size="6">{escape(t.category or "")}</font>', small),
            Paragraph(escape(t.priority or "—"), small),
            Paragraph(f'<font color="{sh}"><b>{escape(t.status)}</b></font>', small),
            Paragraph(escape(t.raised_by_name or "—"), small),
            Paragraph(escape(t.assigned_to.name if t.assigned_to else "Unassigned"), small),
            Paragraph(_fmt_day(t.created_at), small),
        ])
    tl_tbl = Table(tl_rows, colWidths=tl_col_w, repeatRows=1)
    tl_tbl.setStyle(TableStyle([
        ("BACKGROUND",    (0, 0),  (-1, 0),  PRIMARY),
        ("TEXTCOLOR",     (0, 0),  (-1, 0),  colors.white),
        ("ROWBACKGROUNDS",(0, 1),  (-1, -1), [colors.white, LIGHT_BG]),
        ("GRID",          (0, 0),  (-1, -1), 0.3, colors.HexColor("#d0d8e8")),
        ("FONTSIZE",      (0, 0),  (-1, -1), 7.5),
        ("VALIGN",        (0, 0),  (-1, -1), "TOP"),
        ("ALIGN",         (0, 0),  (0, -1),  "CENTER"),   # Sr. No. column centred
        ("TOPPADDING",    (0, 0),  (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0),  (-1, -1), 3),
    ]))
    story += [*_section_heading(f"Ticket List  ({len(tickets)} tickets)", h2), tl_tbl, Spacer(1, 8)]

    # ── per-ticket detail blocks ──────────────────────────────────────────────
    # Cascade: comments → show desc+sol+cmt; solution → show desc+sol; description → show desc only
    show_desc = include_description or include_solution or include_comments
    show_sol  = include_solution or include_comments
    show_cmt  = include_comments

    if show_desc or show_sol or show_cmt:
        story += _section_heading("Ticket Details", h2)
        for t in tickets:
            sh = _STATUS_HEX.get(t.status, "#333")
            days = _days_open(t)
            has_desc = show_desc and t.description
            has_sol  = show_sol  and t.resolution
            has_cmt  = show_cmt  and t.comments

            if not (has_desc or has_sol or has_cmt):
                continue

            hdr_left = Paragraph(
                f'<b><font color="{sh}">{escape(t.code)}</font></b>  {escape(t.title)}',
                ParagraphStyle("dtitle", parent=body, fontName="Helvetica-Bold", fontSize=8.5),
            )
            hdr_right = Paragraph(
                f'<font color="{sh}"><b>{escape(t.status)}</b></font>'
                f'  ·  <b>{escape(t.priority or "")}</b>',
                ParagraphStyle("dright", parent=small, alignment=2),
            )
            meta_line = Paragraph(
                f'Raised by: <b>{escape(t.raised_by_name or "—")}</b>'
                f' ({escape(t.department or "")})  |  '
                f'Assigned: <b>{escape(t.assigned_to.name if t.assigned_to else "Unassigned")}</b>'
                f'  |  Created: {_fmt_day(t.created_at)}'
                + (f'  |  Closed: {_fmt_day(t.closed_at)}' if t.closed_at else '')
                + f'  |  <b>{days} day{"s" if days != "1" else ""}</b>',
                italic,
            )
            block: list = [
                Table([[hdr_left, hdr_right]], colWidths=[W * 0.74, W * 0.26]),
                meta_line,
            ]
            if has_desc:
                block += [
                    Spacer(1, 2),
                    Paragraph('<font color="#3a609c"><b>Problem Description</b></font>', small_b),
                    Paragraph(escape(t.description or "").replace("\n", "<br/>"), body),
                ]
            if has_sol:
                block += [
                    Spacer(1, 2),
                    Paragraph('<font color="#1a7a4a"><b>Solution / Resolution</b></font>', small_b),
                    Paragraph(escape(t.resolution or "").replace("\n", "<br/>"), body),
                ]
            if has_cmt:
                block += [Spacer(1, 2), Paragraph('<font color="#555566"><b>Comments</b></font>', small_b)]
                for c in t.comments:
                    block.append(Paragraph(
                        f'<b>{escape(c.author_name)}</b>'
                        f' <font color="#888">({_fmt_day(c.created_at)})</font>  '
                        f'{escape(c.text).replace(chr(10), "<br/>")}',
                        small,
                    ))
            block.append(HRFlowable(width="100%", thickness=0.4, color=colors.HexColor("#d0d8e8"),
                                    spaceAfter=3, spaceBefore=5))
            story.append(KeepTogether(block))

    # ── footer ────────────────────────────────────────────────────────────────
    pw = A4[0]
    def footer(canvas, d):
        canvas.saveState()
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(colors.grey)
        canvas.drawString(18 * mm, 10 * mm,
                          f"{brand.COMPANY_NAME}  ·  Department Complaints Report  ·  {dept_name}")
        canvas.drawRightString(pw - 18 * mm, 10 * mm, f"Page {d.page}")
        canvas.restoreState()

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()
