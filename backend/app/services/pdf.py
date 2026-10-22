"""Printable ticket summary (details, timeline, comments, assignee) with company branding."""
import io
from datetime import datetime
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app import brand
from app.models import Ticket
from app.services.storage import image_bytes

PRIMARY = colors.HexColor(brand.PRIMARY)
ACCENT = colors.HexColor(brand.ACCENT)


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
