"""
SOP PDF generator for Aakar Foundry IT Helpdesk.
Run after placing all screenshots in sop_screenshots/.
"""
import os
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import cm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Image as RLImage,
    HRFlowable, PageBreak, Table, TableStyle, KeepTogether
)
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_JUSTIFY
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from PIL import Image as PILImage

# ── paths ──────────────────────────────────────────────────────────────────
BASE   = Path(__file__).parent
SHOTS  = BASE / "sop_screenshots"
OUTPUT = BASE / "Aakar_Helpdesk_SOP.pdf"

# ── brand colours ──────────────────────────────────────────────────────────
DARK_NAVY   = colors.HexColor("#1a2340")
BRAND_RED   = colors.HexColor("#e63946")
LIGHT_GREY  = colors.HexColor("#f4f6fa")
TABLE_HEAD  = colors.HexColor("#e8ecf4")   # light blue-grey header
MID_GREY    = colors.HexColor("#64748b")
WHITE       = colors.white

# ── styles ─────────────────────────────────────────────────────────────────
styles = getSampleStyleSheet()

def _style(name, **kw):
    base = kw.pop("parent", "Normal")
    s = ParagraphStyle(name, parent=styles[base], **kw)
    return s

H1 = _style("H1", fontSize=22, textColor=DARK_NAVY, spaceAfter=6,
            fontName="Helvetica-Bold", leading=28)
H2 = _style("H2", fontSize=14, textColor=DARK_NAVY, spaceAfter=4,
            fontName="Helvetica-Bold", leading=20, spaceBefore=14)
H3 = _style("H3", fontSize=11, textColor=BRAND_RED, spaceAfter=3,
            fontName="Helvetica-Bold", leading=16, spaceBefore=8)
BODY = _style("BODY", fontSize=10, textColor=colors.HexColor("#222"),
              leading=15, spaceAfter=4, alignment=TA_JUSTIFY)
NOTE = _style("NOTE", fontSize=9, textColor=MID_GREY, leading=13,
              spaceAfter=3, leftIndent=10)
BULLET = _style("BULLET", fontSize=10, textColor=colors.HexColor("#222"),
                leading=15, leftIndent=16, spaceAfter=3,
                bulletIndent=4, bulletFontName="Helvetica",
                bulletFontSize=10)
STEP = _style("STEP", fontSize=10, textColor=colors.HexColor("#222"),
              leading=15, leftIndent=22, spaceAfter=4)
CAPTION = _style("CAPTION", fontSize=8, textColor=MID_GREY, leading=11,
                 alignment=TA_CENTER, spaceAfter=8)
COVER_TITLE = _style("COVERT", fontSize=32, textColor=WHITE,
                     fontName="Helvetica-Bold", leading=40, alignment=TA_CENTER)
COVER_SUB   = _style("COVERS", fontSize=14, textColor=colors.HexColor("#c5cfe8"),
                     alignment=TA_CENTER, leading=20)

W, H = A4


# ── helpers ────────────────────────────────────────────────────────────────
def screenshot(filename, caption="", max_w=15*cm, max_h=10*cm):
    """Return [image, caption_paragraph] flowables if file exists, else placeholder."""
    p = SHOTS / filename
    if not p.exists():
        box = Table([[Paragraph(f"[ Screenshot: {filename} ]", NOTE)]],
                    colWidths=[max_w])
        box.setStyle(TableStyle([
            ("BOX", (0,0), (-1,-1), 0.5, MID_GREY),
            ("BACKGROUND", (0,0), (-1,-1), LIGHT_GREY),
            ("ALIGN", (0,0), (-1,-1), "CENTER"),
            ("VALIGN", (0,0), (-1,-1), "MIDDLE"),
            ("TOPPADDING", (0,0), (-1,-1), 20),
            ("BOTTOMPADDING", (0,0), (-1,-1), 20),
        ]))
        items = [box]
    else:
        with PILImage.open(p) as img:
            iw, ih = img.size
        scale = min(max_w / iw, max_h / ih, 1)
        items = [RLImage(str(p), width=iw*scale, height=ih*scale)]
    if caption:
        items.append(Paragraph(f"<i>{caption}</i>", CAPTION))
    return items


def divider():
    return HRFlowable(width="100%", thickness=0.5, color=colors.HexColor("#dde1ea"),
                      spaceAfter=6, spaceBefore=2)


def step(n, text):
    return Paragraph(f"<b>Step {n}.</b>  {text}", STEP)


def bullet(text):
    return Paragraph(f"• &nbsp; {text}", BULLET)


def note(text):
    return Paragraph(f"<b>Note:</b> {text}", NOTE)


def section_header(number, title):
    return [
        Spacer(1, 0.3*cm),
        Paragraph(f"{number}. {title}", H2),
        divider(),
    ]


# ── cover page ─────────────────────────────────────────────────────────────
LOGO_PATH = BASE / "sop_screenshots" / "logo.png"

def cover_page():
    def draw_cover(canvas, doc):
        canvas.saveState()

        # white background
        canvas.setFillColor(WHITE)
        canvas.rect(0, 0, W, H, fill=1, stroke=0)

        # top navy bar
        canvas.setFillColor(DARK_NAVY)
        canvas.rect(0, H - 2.2*cm, W, 2.2*cm, fill=1, stroke=0)
        canvas.setFillColor(WHITE)
        canvas.setFont("Helvetica", 9)
        canvas.drawRightString(W - 1.5*cm, H - 1.3*cm, "Standard Operating Procedure")

        # red accent stripe (horizontal, mid-page)
        canvas.setFillColor(BRAND_RED)
        canvas.rect(0, H * 0.42, W, 5, fill=1, stroke=0)

        # logo — centred, upper half
        logo_w, logo_h = 7*cm, 7*cm
        logo_x = (W - logo_w) / 2
        logo_y = H * 0.52
        if LOGO_PATH.exists():
            canvas.drawImage(str(LOGO_PATH), logo_x, logo_y,
                             width=logo_w, height=logo_h,
                             mask='auto', preserveAspectRatio=True, anchor='c')

        # company name below logo
        canvas.setFillColor(DARK_NAVY)
        canvas.setFont("Helvetica-Bold", 16)
        canvas.drawCentredString(W / 2, H * 0.50, "Aakar Foundry Pvt. Ltd.")

        # document title block (lower half, white bg)
        canvas.setFillColor(DARK_NAVY)
        canvas.setFont("Helvetica-Bold", 28)
        canvas.drawCentredString(W / 2, H * 0.35, "IT Helpdesk")
        canvas.setFont("Helvetica-Bold", 36)
        canvas.drawCentredString(W / 2, H * 0.27, "User SOP")
        canvas.setFillColor(MID_GREY)
        canvas.setFont("Helvetica", 13)
        canvas.drawCentredString(W / 2, H * 0.21, "From Login to Ticket Resolution")

        # divider line
        canvas.setStrokeColor(colors.HexColor("#dde1ea"))
        canvas.setLineWidth(0.5)
        canvas.line(2*cm, H * 0.17, W - 2*cm, H * 0.17)

        # date + dept
        canvas.setFillColor(MID_GREY)
        canvas.setFont("Helvetica", 10)
        canvas.drawCentredString(W / 2, H * 0.13, "IT Department  ·  December 2026")

        # footer
        canvas.setFillColor(colors.HexColor("#f4f6fa"))
        canvas.rect(0, 0, W, 1.4*cm, fill=1, stroke=0)
        canvas.setFillColor(MID_GREY)
        canvas.setFont("Helvetica", 8)
        canvas.drawCentredString(W / 2, 0.55*cm,
                                 "CONFIDENTIAL — Internal use only · Do not distribute outside Aakar Foundry")
        canvas.restoreState()

    return draw_cover


# ── page template callbacks ─────────────────────────────────────────────────
PAGE_NUM = [0]

def on_page(canvas, doc):
    PAGE_NUM[0] = doc.page
    if doc.page == 1:
        return  # cover — no header/footer
    canvas.saveState()
    # header bar
    canvas.setFillColor(DARK_NAVY)
    canvas.rect(0, H - 1.1*cm, W, 1.1*cm, fill=1, stroke=0)
    canvas.setFillColor(WHITE)
    canvas.setFont("Helvetica-Bold", 9)
    canvas.drawString(1.5*cm, H - 0.75*cm, "Aakar Foundry IT Helpdesk")
    canvas.setFont("Helvetica", 9)
    canvas.drawRightString(W - 1.5*cm, H - 0.75*cm, "Standard Operating Procedure")
    # footer
    canvas.setStrokeColor(colors.HexColor("#dde1ea"))
    canvas.line(1.5*cm, 1.2*cm, W - 1.5*cm, 1.2*cm)
    canvas.setFillColor(MID_GREY)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(1.5*cm, 0.6*cm, "Internal use only · Do not distribute outside Aakar Foundry")
    canvas.drawRightString(W - 1.5*cm, 0.6*cm, f"Page {doc.page}")
    canvas.restoreState()


# ── build ──────────────────────────────────────────────────────────────────
def build():
    doc = SimpleDocTemplate(
        str(OUTPUT),
        pagesize=A4,
        leftMargin=1.8*cm, rightMargin=1.8*cm,
        topMargin=1.8*cm,  bottomMargin=1.8*cm,
        title="Aakar Foundry IT Helpdesk — User SOP",
        author="IT Department, Aakar Foundry Pvt. Ltd.",
    )

    story = []

    # ── COVER ── all drawing done by draw_cover callback; push a blank page
    story.append(Spacer(1, 1))
    story.append(PageBreak())

    # ── SECTION 1 — Purpose & Scope ─────────────────────────────────────────
    story += section_header("1", "Purpose & Scope")
    story.append(Paragraph(
        "This Standard Operating Procedure describes how every Aakar Foundry employee "
        "should use the IT Helpdesk portal to report problems, request services, and track "
        "complaints from submission to resolution.", BODY))
    story.append(Spacer(1, 0.3*cm))

    tbl_data = [
        [Paragraph("<b>Applies to</b>", BODY), Paragraph("All staff — Production, HR, Accounts, Admin, IT", BODY)],
        [Paragraph("<b>Portal access</b>", BODY), Paragraph("Available on the office network or via VPN", BODY)],
        [Paragraph("<b>Who handles tickets</b>", BODY), Paragraph("IT Support, HR, or the relevant department team", BODY)],
    ]
    scope_tbl = Table(tbl_data, colWidths=[5*cm, 10*cm])
    scope_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0,0), (0,-1), TABLE_HEAD),
        ("BOX", (0,0), (-1,-1), 0.5, colors.HexColor("#dde1ea")),
        ("INNERGRID", (0,0), (-1,-1), 0.3, colors.HexColor("#dde1ea")),
        ("VALIGN", (0,0), (-1,-1), "TOP"),
        ("TOPPADDING", (0,0), (-1,-1), 6),
        ("BOTTOMPADDING", (0,0), (-1,-1), 6),
        ("LEFTPADDING", (0,0), (-1,-1), 8),
    ]))
    story.append(scope_tbl)

    # ── SECTION 2 — Login ───────────────────────────────────────────────────
    story += section_header("2", "System Access — Login")
    story.append(Paragraph(
        "Open the helpdesk portal in your browser and sign in using the credentials "
        "provided by the IT department.", BODY))
    story.append(Spacer(1, 0.3*cm))

    story += screenshot("01_login.jpg",
                        caption="Figure 1 — Login page. Enter your username and password, then click Sign In.")

    story.append(Spacer(1, 0.3*cm))
    for i, text in enumerate([
        "Open your browser and navigate to the helpdesk URL provided by IT.",
        "Enter your <b>Username</b> (case-sensitive, as given by IT).",
        "Enter your <b>Password</b>.",
        "Click <b>Sign In →</b>.",
        "If this is your first login, you will be prompted to change your password.",
    ], 1):
        story.append(step(i, text))

    story.append(Spacer(1, 0.3*cm))
    story.append(note(
        "Forgot your password? Contact the IT department or raise a request at extension 201. "
        "Never share your login credentials with anyone."))

    # ── SECTION 3 — Dashboard ───────────────────────────────────────────────
    story += section_header("3", "Dashboard Overview")
    story.append(Paragraph(
        "After signing in you land on your dashboard. It gives a live summary of your "
        "ticket activity and quick access to all helpdesk features.", BODY))
    story.append(Spacer(1, 0.3*cm))

    story += screenshot("02_dashboard.jpg",
                        caption="Figure 2 — Admin Dashboard showing ticket summary, overdue backlog, and navigation.")

    story.append(Spacer(1, 0.3*cm))
    dash_data = [
        [Paragraph("<b>Section</b>", BODY), Paragraph("<b>What it shows</b>", BODY)],
        [Paragraph("My Open Tickets", BODY), Paragraph("Tickets you raised that are still being worked on", BODY)],
        [Paragraph("Resolved Tickets", BODY), Paragraph("Tickets that have been closed or resolved", BODY)],
        [Paragraph("Raise a Ticket", BODY), Paragraph("Button to submit a new complaint or service request", BODY)],
        [Paragraph("Notifications", BODY), Paragraph("Updates and messages from the support team", BODY)],
    ]
    dash_tbl = Table(dash_data, colWidths=[5*cm, 10*cm])
    dash_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0,0), (-1,0), TABLE_HEAD),
        ("TEXTCOLOR", (0,0), (-1,0), DARK_NAVY),
        ("ROWBACKGROUNDS", (0,1), (-1,-1), [WHITE, LIGHT_GREY]),
        ("BOX", (0,0), (-1,-1), 0.5, colors.HexColor("#dde1ea")),
        ("INNERGRID", (0,0), (-1,-1), 0.3, colors.HexColor("#dde1ea")),
        ("VALIGN", (0,0), (-1,-1), "TOP"),
        ("TOPPADDING", (0,0), (-1,-1), 6),
        ("BOTTOMPADDING", (0,0), (-1,-1), 6),
        ("LEFTPADDING", (0,0), (-1,-1), 8),
    ]))
    story.append(dash_tbl)
    story.append(note(
        "Admin users see additional panels: team-wide ticket counts, charts by status and "
        "department, and links to manage assets, users, and categories."))

    # ── SECTION 4 — Raise a Ticket ──────────────────────────────────────────
    story.append(PageBreak())
    story += section_header("4", "How to Raise a New Ticket")
    story.append(Paragraph(
        "Use this process whenever you have an IT issue, an HR request, or any other "
        "support need. Each problem should be a separate ticket.", BODY))
    story.append(Spacer(1, 0.3*cm))

    story += screenshot("03_new_ticket_category.jpg",
                        caption="Figure 3 — Step 1: Select the department and category for your issue.")
    story.append(Spacer(1, 0.2*cm))
    story += screenshot("04_new_ticket_form.jpg",
                        caption="Figure 4 — Step 2: Fill in the subject, description, and priority, then submit.")

    story.append(Spacer(1, 0.3*cm))
    for i, text in enumerate([
        "Click <b>Raise a Ticket</b> from the dashboard or the navigation bar.",
        "<b>Select Department</b> — choose IT, HR, Admin, or the relevant department. "
        "Categories update automatically.",
        "<b>Select Category</b> — pick the category that best describes your issue. "
        "Categories marked 🔒 require HOD approval before assignment.",
        "<b>Enter Subject</b> — a short, clear title (e.g. <i>Laptop screen not working</i>).",
        "<b>Describe the Issue</b> — explain what happened, when it started, and any steps "
        "you already tried.",
        "<b>Attach Files</b> (optional) — upload screenshots or photos that help explain "
        "the problem.",
        "<b>Select Priority</b> — Low, Medium, or High based on how urgently the issue "
        "affects your work.",
        "Click <b>Submit Ticket</b>.",
    ], 1):
        story.append(step(i, text))

    story.append(Spacer(1, 0.3*cm))
    story.append(Paragraph(
        "After submission you will see a confirmation with your <b>ticket number</b>. "
        "Note it down — you can use it to track the status at any time.", BODY))
    story.append(note(
        "What happens next: the system assigns the ticket to the appropriate support team. "
        "You will receive a notification when the team picks it up and when it is resolved."))

    # ── SECTION 5 — Tracking ────────────────────────────────────────────────
    story += section_header("5", "Tracking Your Ticket")
    story.append(Paragraph(
        "You can check the status of any ticket you raised from the My Tickets section.", BODY))
    story.append(Spacer(1, 0.3*cm))

    story += screenshot("05_my_tickets.jpg",
                        caption="Figure 5 — My Tickets list showing all open and resolved tickets with their status.")
    story.append(Spacer(1, 0.2*cm))
    story += screenshot("06_ticket_detail.jpg",
                        caption="Figure 6 — Ticket detail view showing comments, timeline, and status history.")

    story.append(Spacer(1, 0.3*cm))
    for i, text in enumerate([
        "Go to <b>My Tickets</b> from the dashboard or navigation bar.",
        "Find your ticket in the list — each row shows ticket number, subject, category, "
        "and current status.",
        "Click on a ticket to open the full detail, comments, and history.",
    ], 1):
        story.append(step(i, text))

    story.append(Spacer(1, 0.3*cm))
    status_data = [
        [Paragraph("<b>Status</b>", BODY), Paragraph("<b>Meaning</b>", BODY)],
        [Paragraph("Open", BODY), Paragraph("Submitted but not yet picked up by the team", BODY)],
        [Paragraph("In Progress", BODY), Paragraph("A support person is actively working on it", BODY)],
        [Paragraph("Pending Approval", BODY), Paragraph("Waiting for HOD or manager to approve", BODY)],
        [Paragraph("Resolved", BODY), Paragraph("The team has fixed or fulfilled the request", BODY)],
        [Paragraph("Closed", BODY), Paragraph("Marked closed after resolution is confirmed", BODY)],
    ]
    status_tbl = Table(status_data, colWidths=[4*cm, 11*cm])
    status_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0,0), (-1,0), TABLE_HEAD),
        ("TEXTCOLOR", (0,0), (-1,0), DARK_NAVY),
        ("ROWBACKGROUNDS", (0,1), (-1,-1), [WHITE, LIGHT_GREY]),
        ("BOX", (0,0), (-1,-1), 0.5, colors.HexColor("#dde1ea")),
        ("INNERGRID", (0,0), (-1,-1), 0.3, colors.HexColor("#dde1ea")),
        ("VALIGN", (0,0), (-1,-1), "TOP"),
        ("TOPPADDING", (0,0), (-1,-1), 6),
        ("BOTTOMPADDING", (0,0), (-1,-1), 6),
        ("LEFTPADDING", (0,0), (-1,-1), 8),
    ]))
    story.append(status_tbl)

    story.append(Spacer(1, 0.3*cm))
    story.append(bullet("<b>Add a comment:</b> Open the ticket and use the comment box to reply to "
                        "the support team or add more information."))
    story.append(bullet("<b>Reopen a ticket:</b> If your issue recurs after a ticket is Resolved, "
                        "contact IT with the ticket number and they will reopen it."))

    # ── SECTION 6 — Tips ────────────────────────────────────────────────────
    story += section_header("6", "Tips & Best Practices")

    tips = [
        ("<b>One issue per ticket.</b>", "Raise a separate ticket for each problem. This makes it "
         "easier to track and resolve each issue independently."),
        ("<b>Be specific in the subject.</b>", '"Printer not working in Accounts cabin" is more '
         'useful than "Printer issue".'),
        ("<b>Attach evidence.</b>", "A screenshot or photo of an error message helps IT resolve "
         "your issue faster."),
        ("<b>Set the right priority.</b>", "Only mark a ticket High if the issue is stopping you "
         "from working entirely. Overuse slows the team's ability to triage."),
        ("<b>Check status before following up.</b>", "Open the ticket and read the latest comment "
         "— the team may have already replied or asked a question."),
        ("<b>No duplicate tickets.</b>", "If you already raised a ticket for an issue, add a "
         "comment to it instead of creating a new one."),
        ("<b>Keep your login secure.</b>", "Never share your helpdesk password. If you suspect "
         "your account is compromised, inform IT immediately."),
    ]
    for heading, detail in tips:
        story.append(bullet(f"{heading} {detail}"))

    # ── build PDF ───────────────────────────────────────────────────────────
    doc.build(story,
              onFirstPage=cover_page(),
              onLaterPages=on_page)
    print(f"✓ PDF written → {OUTPUT}")


if __name__ == "__main__":
    build()
