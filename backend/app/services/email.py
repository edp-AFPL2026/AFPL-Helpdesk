"""
Email notifications.

All notify_* functions take plain values (not ORM objects) so they are safe to run
as FastAPI background tasks. A mail failure is logged and never breaks the API.

How mail is sent:
  APPSCRIPT_URL set  -> a Google Apps Script web app sends it (integrations/apps-script/Code.gs)
  not set            -> only written to the log (handy while building)

Threading (one growing email for a ticket's lifecycle instead of a new one each time):
  Every notify_ticket_* function below takes a `thread_key`, e.g. "AF-1023-assignee". All emails sharing the
  same thread_key carry the same Message-ID in their References/In-Reply-To headers, so Gmail (and most other
  mail clients) group them into a single conversation in the recipient's inbox - the raiser gets one thread for
  the ticket, the assigned support member gets their own separate thread for it. Each ticket has two threads (one
  per recipient), because a thread lives inside one person's mailbox; it cannot be shared across two inboxes.
  The anchor Message-ID is derived deterministically from thread_key, so nothing needs to be stored in the
  database - the same key always points at the same thread, for as long as the ticket exists.

  Gmail groups messages into one conversation only when BOTH the thread headers match AND the Subject line is
  the same (ignoring Re:/Fwd: prefixes) - matching headers alone is not enough, a different Subject starts a new
  conversation even with the right References. So every ticket-related template below shares one fixed subject,
  `ticket_subject(code, title)`, instead of describing the specific event in the subject line; the event itself
  (file attached, status changed, closed, ...) is described in the body, where it is free to vary.
"""
import base64
import io
import json
import logging
import re
import urllib.request
from email.utils import make_msgid
from functools import lru_cache
from html import escape

from PIL import Image

from app import brand
from app.config import settings

log = logging.getLogger("helpdesk.email")


def _root_message_id(thread_key: str) -> str:
    """Deterministic anchor id shared by every email in one thread. Same thread_key -> same id, always."""
    safe = re.sub(r"[^A-Za-z0-9._-]+", "-", thread_key).strip("-")
    return f"<{safe}@{settings.mail_thread_domain}>"


def ticket_subject(code: str, title: str) -> str:
    """The one Subject line used by every email about this ticket, to one recipient - see the threading note above."""
    return f"Ticket {code}: {title}"


# An embedded attachment above this size is skipped (the text still mentions it) to keep the email itself, and
# the POST to Apps Script, a sane size - Gmail's own hard limit is 25 MB for the whole message.
MAX_EMAIL_ATTACHMENT_MB = 8  # any single file over this is dropped from the email (logged), the rest still go
MAX_EMAIL_ATTACHMENTS_TOTAL_MB = 20  # combined cap for one email, so a batch of files never makes the message too big for Gmail


def _wrap(body_html: str) -> str:
    return f"""
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222">
      <div style="border-bottom:3px solid {brand.ACCENT};padding:12px 0">
        <img src="cid:companylogo" height="48" alt="{escape(brand.COMPANY_NAME)}">
      </div>
      <div style="padding:16px 0;line-height:1.5">{body_html}</div>
      <p style="color:#888;font-size:12px">{escape(brand.COMPANY_NAME)} &middot; {escape(settings.app_name)}</p>
    </div>"""


_EMAIL_LOGO_HEIGHT = 96  # 2x the 48px it is shown at, so it stays sharp on high-DPI screens


@lru_cache(maxsize=4)
def _email_logo_b64(mtime: float) -> str | None:
    """A small PNG copy of the logo for the email header. Gmail shows an inline image as a separate
    "logo.png" attachment when it is large or its bytes don't match image/png, so never send the raw file."""
    try:
        img = Image.open(brand.LOGO_PATH)
        img.load()
        img = img.convert("RGBA")
        img.thumbnail((_EMAIL_LOGO_HEIGHT * 6, _EMAIL_LOGO_HEIGHT))
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True)
        return base64.b64encode(buf.getvalue()).decode()
    except Exception:
        log.warning("Could not prepare the logo for email; sending without it", exc_info=True)
        return None


def _logo_b64() -> str | None:
    if not brand.LOGO_PATH.exists():
        return None
    return _email_logo_b64(brand.LOGO_PATH.stat().st_mtime)


def _send_appscript(
    to: str, subject: str, html: str, from_name: str | None = None, reply_to: str | None = None,
    message_id: str | None = None, in_reply_to: str | None = None, references: str | None = None,
    attachments: list[tuple[bytes, str, str]] | None = None,
) -> None:
    """
    POST to the Google Apps Script web app (see docs/EMAIL-APPS-SCRIPT-SETUP.md). The script sends the mail
    from the Google account that owns it. Apps Script answers a POST with a redirect to the result page;
    urllib follows it with a GET, which is what Apps Script expects.

    message_id/in_reply_to/references thread the email into one conversation per (ticket, recipient) - see the
    module docstring. Setting these requires the Gmail-API version of Code.gs (raw MIME), not plain MailApp.
    attachments: [(bytes, filename, content_type), ...] - the actual files, attached to the email (not just
    described in the text). Also requires the Gmail-API version of Code.gs.
    """
    payload = {
        "secret": settings.appscript_secret,
        "to": to,
        "subject": subject,
        "html": html,
        "from_name": from_name or settings.app_name,
        "reply_to": reply_to,
        "logo_base64": _logo_b64(),
        "message_id": message_id,
        "in_reply_to": in_reply_to,
        "references": references,
        # Tells mail clients and our own email poller that this is an automatic system notification,
        # not a human-written email. is_automatic() in inbound.py checks this header so the email
        # is never re-ingested as a ticket when a support member's address happens to be monitored.
        "extra_headers": {"Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All"},
    }
    if attachments:
        payload["attachments"] = [
            {"base64": base64.b64encode(data).decode(), "filename": filename, "content_type": content_type}
            for data, filename, content_type in attachments
        ]
    payload = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        settings.appscript_url, data=payload, method="POST", headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=settings.appscript_timeout) as resp:  # nosec B310 — URL is from server config, not user input
        body = resp.read().decode("utf-8", "replace")
    try:
        result = json.loads(body)
    except ValueError:
        raise RuntimeError(
            "Apps Script did not return JSON. Check that the deployment is 'Execute as: Me', 'Who has access: Anyone', "
            f"and that APPSCRIPT_URL ends with /exec. Response started with: {body[:120]!r}"
        )
    if not result.get("ok"):
        raise RuntimeError(f"Apps Script refused the email: {result.get('error')}")
    remaining = result.get("remaining")
    if isinstance(remaining, int) and remaining < 10:
        log.warning("Apps Script daily email quota is almost used up (%s left)", remaining)


def send_email(
    to: str, subject: str, body_html: str, from_name: str | None = None, reply_to: str | None = None,
    thread_key: str | None = None, attachments: list[tuple[bytes, str, str]] | None = None,
) -> None:
    """
    thread_key: pass the same value (e.g. "AF-1023-assignee") on every email about one ticket, to one recipient,
    to keep them all in one mail thread instead of each landing as a separate, unrelated email. For this to
    actually thread in Gmail, `subject` must also stay the same across every call sharing one thread_key - see
    ticket_subject() and the module docstring.
    attachments: [(bytes, filename, content_type), ...] to attach the real files, not just mention them in the
    text. Any single file over MAX_EMAIL_ATTACHMENT_MB is dropped (logged); once the combined size of what is
    left would exceed MAX_EMAIL_ATTACHMENTS_TOTAL_MB, the rest are dropped too (logged) - the email always goes
    out, just with fewer (or no) files attached.
    """
    html = _wrap(body_html)
    message_id = make_msgid(domain=settings.mail_thread_domain)
    in_reply_to = references = _root_message_id(thread_key) if thread_key else None
    kept: list[tuple[bytes, str, str]] = []
    total = 0
    for data, filename, content_type in (attachments or []):
        size = len(data)
        if size > MAX_EMAIL_ATTACHMENT_MB * 1024 * 1024:
            log.warning("Attachment %s is over %s MB, leaving it out of the email", filename, MAX_EMAIL_ATTACHMENT_MB)
            continue
        if total + size > MAX_EMAIL_ATTACHMENTS_TOTAL_MB * 1024 * 1024:
            log.warning("Attachment %s would push this email's attachments over %s MB combined, leaving it out",
                        filename, MAX_EMAIL_ATTACHMENTS_TOTAL_MB)
            continue
        kept.append((data, filename, content_type))
        total += size
    try:
        from app.database import SessionLocal
        from app.services.app_settings import get_value

        with SessionLocal() as db:
            if not get_value(db, "email_notifications"):
                log.info("[email not sent - turned off in Settings] to=%s subject=%s", to, subject)
                return
        if settings.appscript_url:
            _send_appscript(to, subject, html, from_name, reply_to, message_id, in_reply_to, references, kept)
        else:
            log.info("[email not sent - APPSCRIPT_URL is not set] to=%s subject=%s", to, subject)
    except Exception:  # noqa: BLE001
        log.exception("Failed to send email to %s", to)


# ---------------------------------------------------------------- templates
def notify_profile_decision(to: str, name: str, approved: bool, remarks: str | None) -> None:
    verdict = "approved" if approved else "not approved"
    extra = f"<p>Remarks: {escape(remarks)}</p>" if remarks else ""
    send_email(
        to,
        f"Your profile change was {verdict}",
        f"<p>Hello {escape(name)},</p><p>Your request to change your profile details was <b>{verdict}</b>.</p>{extra}",
    )


def notify_email_changed(to_old: str, name: str, new_email: str) -> None:
    """Tells the OLD address that the sign-in email was changed (a basic safety net)."""
    send_email(
        to_old,
        "Your sign-in email was changed",
        f"<p>Hello {escape(name)},</p><p>The email on your {escape(settings.app_name)} account was changed to "
        f"<b>{escape(new_email)}</b>. If you did not expect this, contact the IT team.</p>",
    )


def notify_password_reset(to: str, name: str) -> None:
    send_email(
        to,
        "Your password was reset",
        f"<p>Hello {escape(name)},</p><p>The IT administrator has set a new password for your "
        f"{escape(settings.app_name)} account. They will give it to you directly. "
        "After signing in, please change it under <b>Profile</b>.</p>"
        "<p style='color:#666;font-size:13px'>If you did not ask for this, please tell the administrator.</p>",
    )


def notify_account_decision(to: str, name: str, approved: bool) -> None:
    if approved:
        send_email(
            to,
            "Your account has been approved",
            f"<p>Hello {escape(name)},</p><p>Your account has been <b>approved</b>. "
            f"You can now sign in to the {escape(settings.app_name)} portal.</p>",
        )
    else:
        send_email(
            to,
            "Your account request was not approved",
            f"<p>Hello {escape(name)},</p><p>Your account request was <b>rejected</b>. "
            "Please contact the IT administrator if you think this is a mistake.</p>",
        )


def notify_ticket_assigned(
    to: str, name: str, code: str, title: str, priority: str,
    requester_name: str, requester_email: str, requester_department: str, category: str, description: str,
    device: list[tuple[str, str]] | None = None, thread_key: str | None = None,
) -> None:
    """
    Goes to the person the ticket is assigned to. It is shown as coming from the person who raised it
    ("Ravi Patil (via IT Helpdesk)") and Reply goes to them. The From ADDRESS is still the helpdesk mailbox:
    Google Apps Script cannot send as another person.
    """
    short = description if len(description) <= 1500 else description[:1500] + "…"
    rows = [
        ("Raised by", f"{escape(requester_name)} ({escape(requester_department)})"),
        ("Email", escape(requester_email)),
        ("Category", escape(category)),
        ("Priority", escape(priority)),
    ] + [(k, escape(v)) for k, v in (device or [])]
    table = "".join(f"<tr><td style='padding:2px 14px 2px 0;color:#666'>{k}</td><td>{v}</td></tr>" for k, v in rows)
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p><p>{escape(requester_name)} raised ticket <b>{code}</b> and it is assigned to you.</p>"
        f"<p><b>{escape(title)}</b></p><table>{table}</table>"
        f"<p style='white-space:pre-wrap;background:#f4f6fa;padding:10px;border-radius:6px'>{escape(short)}</p>"
        f"<p style='color:#666;font-size:13px'>Reply to this email to write to {escape(requester_name)} directly. "
        "Update the ticket in the helpdesk portal.</p>",
        from_name=f"{requester_name} (via {settings.app_name})",
        reply_to=requester_email,
        thread_key=thread_key,
    )


def notify_ticket_created(to: str, name: str, code: str, title: str, status: str, category: str, priority: str, thread_key: str | None = None) -> None:
    """Goes to the person who raised the ticket, right after they submit it: confirms the ID and current status."""
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p><p>Your ticket has been created.</p>"
        f"<table>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Ticket ID</td><td><b>{escape(code)}</b></td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Title</td><td>{escape(title)}</td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Category</td><td>{escape(category)}</td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Priority</td><td>{escape(priority)}</td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Status</td><td><b>{escape(status)}</b></td></tr>"
        f"</table>"
        "<p style='color:#666;font-size:13px'>Every later update on this ticket will be added to this same email. "
        "Track it any time in the helpdesk portal.</p>",
        thread_key=thread_key,
    )


def notify_attachment_added(
    to: str, name: str, code: str, title: str, by: str, filenames: list[str], note: str | None, thread_key: str | None = None,
    attachments: list[tuple[bytes, str, str]] | None = None,
) -> None:
    """
    filenames: name(s) of every file sent, for the text (one or several in one go).
    attachments: [(bytes, filename, content_type), ...] of the actual files, so they arrive attached to the
    email, not just named in the text.
    """
    names_html = ", ".join(f"<b>{escape(n)}</b>" for n in filenames)
    what = "a file" if len(filenames) == 1 else f"{len(filenames)} files"
    extra = f"<p style='white-space:pre-wrap;background:#f4f6fa;padding:10px;border-radius:6px'>{escape(note)}</p>" if note else ""
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p><p>{escape(by)} attached {what} to your ticket <b>{code}</b> - "
        f"<i>{escape(title)}</i> - to explain the problem: {names_html}.</p>{extra}<p>Open the ticket in the helpdesk portal to view it.</p>",
        thread_key=thread_key,
        attachments=attachments,
    )


def notify_ticket_closed(to: str, name: str, code: str, title: str, thread_key: str | None = None) -> None:
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p><p>Your ticket <b>{code}</b> - <i>{escape(title)}</i> - has been closed. "
        "If the problem is not solved, please raise a new ticket.</p>",
        thread_key=thread_key,
    )


def notify_ticket_in_progress(to: str, name: str, code: str, title: str, thread_key: str | None = None) -> None:
    """Goes to the person who raised the ticket as soon as support/admin marks it In Progress."""
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p><p>Your ticket <b>{code}</b> - <i>{escape(title)}</i> - is now "
        "<b>In Progress</b>. Someone is working on it.</p>",
        thread_key=thread_key,
    )


def notify_ticket_reopened(to: str, name: str, code: str, title: str, thread_key: str | None = None) -> None:
    """Goes to the person who raised the ticket if support/admin moves it back to Open."""
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p><p>Your ticket <b>{code}</b> - <i>{escape(title)}</i> - has been reopened "
        "and is now <b>Open</b> again.</p>",
        thread_key=thread_key,
    )


def notify_ticket_reopened_support(
    to: str, name: str, code: str, title: str,
    requester_name: str, thread_key: str | None = None,
) -> None:
    """Goes to the assigned support member when the ticket raiser reopens a closed ticket."""
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p>"
        f"<p>Ticket <b>{code}</b> - <i>{escape(title)}</i> - has been <b>reopened</b> by "
        f"{escape(requester_name)} and is now <b>Open</b> again. Please follow up.</p>",
        thread_key=thread_key,
    )


def notify_similar_solutions(to: str, name: str, code: str, title: str, matches: list[tuple[str, str, str]],
                             thread_key: str | None = None) -> None:
    """Sent right after someone raises a ticket for something we have already solved: each match is
    (ticket code, its title, its written solution). It goes into the same thread as the ticket's
    confirmation mail, so it reads as a quick follow-up rather than a new message."""
    items = "".join(
        f"<li style='margin-bottom:10px'><b>{escape(mc)}</b> - <i>{escape(mt)}</i><br>"
        f"<span style='white-space:pre-wrap'>{escape(ms)}</span></li>"
        for mc, mt, ms in matches
    )
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p>"
        f"<p>We have already solved something very similar to your ticket <b>{code}</b>. "
        "These fixes may sort it out right away:</p>"
        f"<ol>{items}</ol>"
        "<p>If one of them works, you can simply tell support and they will close your ticket. "
        "If not, nothing changes - your ticket is already with the team.</p>",
        thread_key=thread_key,
    )


def notify_ticket_due_soon(to: str, name: str, code: str, title: str, target_date_s: str, thread_key: str | None = None) -> None:
    """Goes to the assigned support member when the ticket's target date is about to pass and it is still open."""
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p><p>Ticket <b>{code}</b> - <i>{escape(title)}</i> - is due on "
        f"<b>{escape(target_date_s)}</b> and is still open. It will be marked overdue once that date passes.</p>"
        "<p>Please update its status in the helpdesk portal, or ask the admin to move the target date if more "
        "time is needed.</p>",
        thread_key=thread_key,
    )


def notify_unassigned(admin_emails: list[str], code: str, title: str, category: str) -> None:
    for to in admin_emails:
        send_email(
            to,
            f"Ticket {code} is unassigned",
            f"<p>No available <b>{escape(category)}</b> support member was found for ticket <b>{code}</b> "
            f"(<i>{escape(title)}</i>). Please assign it manually.</p>",
        )


def notify_new_booking(to: str, name: str, hall: str, who: str, department: str, when: str, purpose: str, repeat: str | None) -> None:
    """Tells a hall manager that someone asked for a hall."""
    send_email(
        to,
        f"Hall booking request: {hall}",
        f"<p>Hello {escape(name)},</p><p><b>{escape(who)}</b> ({escape(department)}) asked to book <b>{escape(hall)}</b>:</p>"
        f"<p>{escape(when)}" + (f"<br>{escape(repeat)}" if repeat else "") + f"<br>Purpose: {escape(purpose)}</p>"
        "<p>Open <b>Booking Requests</b> in the helpdesk portal to approve or reject it.</p>",
        reply_to=None,
    )


def notify_booking_decision(
    to: str, name: str, hall: str, date_s: str, start_s: str, end_s: str, approved: bool, remarks: str | None,
    repeat: str | None = None,
) -> None:
    verdict = "approved" if approved else "rejected"
    extra = f"<p>Remarks: {escape(remarks)}</p>" if remarks else ""
    send_email(
        to,
        f"Hall booking {verdict}",
        f"<p>Hello {escape(name)},</p><p>Your booking for <b>{escape(hall)}</b> on <b>{date_s}</b> "
        f"({start_s} - {end_s}) was <b>{verdict}</b>.</p>"
        + (f"<p>{escape(repeat)}.</p>" if repeat else "")
        + extra,
    )


def notify_remote_request(to: str, name: str, code: str, support_name: str) -> None:
    send_email(
        to,
        f"Remote assistance request for {code}",
        f"<p>Hello {escape(name)},</p><p>{escape(support_name)} would like to connect to your computer to "
        f"help with ticket <b>{code}</b>. Open the ticket in the portal to allow or decline. "
        "Nothing happens unless you give consent.</p>",
    )


def notify_ticket_approval_needed(
    to: str, name: str, code: str, title: str, category: str, priority: str,
    requester_name: str, requester_department: str, description: str, thread_key: str | None = None,
) -> None:
    """Goes to the HOD whose sign-off is needed before this ticket can be acted on."""
    short = description if len(description) <= 800 else description[:800] + "…"
    send_email(
        to,
        ticket_subject(code, title),
        f"<p>Hello {escape(name)},</p>"
        f"<p>A ticket raised by <b>{escape(requester_name)}</b> ({escape(requester_department)}) needs your approval "
        f"before it can be assigned to the IT team.</p>"
        f"<table>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Ticket</td><td><b>{escape(code)}</b></td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Title</td><td>{escape(title)}</td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Category</td><td>{escape(category)}</td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Priority</td><td>{escape(priority)}</td></tr>"
        f"</table>"
        f"<p style='white-space:pre-wrap;background:#f4f6fa;padding:10px;border-radius:6px'>{escape(short)}</p>"
        "<p>Please open the helpdesk portal and go to <b>Department Approvals</b> to approve or reject it.</p>",
        thread_key=thread_key,
    )


def notify_asset_revoked(to: str, name: str, tag: str, asset_type: str, brand: str | None, model: str | None, revoked_by: str) -> None:
    """Goes to the person whose asset assignment was just removed."""
    what = asset_type + (f" ({brand}{' ' + model if model else ''})" if brand else "")
    send_email(
        to,
        f"Asset removed from your assignment: {tag}",
        f"<p>Hello {escape(name)},</p><p>The following asset has been removed from your assignment by "
        f"<b>{escape(revoked_by)}</b>:</p>"
        f"<table>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Tag</td><td><b>{escape(tag)}</b></td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Type</td><td>{escape(what)}</td></tr>"
        f"</table>"
        "<p>If you think this is a mistake, please contact the IT team or your department head.</p>",
    )


def notify_asset_assigned(to: str, name: str, tag: str, asset_type: str, brand: str | None, model: str | None) -> None:
    """Goes to the person a physical/logical IT asset was just assigned (or reassigned) to."""
    what = asset_type + (f" ({brand}{' ' + model if model else ''})" if brand else "")
    send_email(
        to,
        f"Asset assigned to you: {tag}",
        f"<p>Hello {escape(name)},</p><p>An asset has been assigned to you:</p>"
        f"<table>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Tag</td><td><b>{escape(tag)}</b></td></tr>"
        f"<tr><td style='padding:2px 14px 2px 0;color:#666'>Type</td><td>{escape(what)}</td></tr>"
        f"</table>"
        "<p>See it any time under <b>My Assets</b> in the helpdesk portal.</p>",
    )


def notify_amc_coverage(to: str, name: str, code: str, title: str, vendor_name: str, end_date_s: str, asset_tags: list[str]) -> None:
    """Goes to someone whose own asset just came under a new (or renewed) AMC contract."""
    tags = ", ".join(f"<b>{escape(t)}</b>" for t in asset_tags)
    send_email(
        to,
        f"AMC coverage added for your asset: {code}",
        f"<p>Hello {escape(name)},</p>"
        f"<p>AMC contract <b>{escape(code)}</b> - <i>{escape(title)}</i> ({escape(vendor_name)}) now covers your "
        f"asset{'s' if len(asset_tags) > 1 else ''}: {tags}.</p>"
        f"<p>Coverage runs until <b>{escape(end_date_s)}</b>.</p>"
        "<p>See it any time under <b>My Assets</b> in the helpdesk portal.</p>",
    )


def notify_amc_expiring(
    to: str, name: str, code: str, title: str, vendor_name: str, end_date_s: str, days_left: int,
    asset_tags: list[str] | None = None,
) -> None:
    """
    AMC expiry reminder - sent to whichever of these apply: the contract's own reminder_emails (vendor/admin
    contacts), the person each covered asset is assigned to, and their department HOD. `asset_tags` is only
    passed for the latter two (so their email names the asset(s) that affects them); it is left out for the
    plain reminder_emails recipients, who already see every covered asset on the contract itself.
    """
    when = "today" if days_left <= 0 else ("tomorrow" if days_left == 1 else f"in {days_left} days")
    assets_line = (
        f"<p>Covering your asset{'s' if len(asset_tags) > 1 else ''}: "
        + ", ".join(f"<b>{escape(t)}</b>" for t in asset_tags) + "</p>"
    ) if asset_tags else ""
    send_email(
        to,
        f"AMC expiring {when}: {code}",
        f"<p>Hello {escape(name)},</p>"
        f"<p>AMC contract <b>{escape(code)}</b> - <i>{escape(title)}</i> ({escape(vendor_name)}) is expiring "
        f"<b>{when}</b> (on {escape(end_date_s)}).</p>"
        f"{assets_line}"
        "<p>Please arrange a renewal if coverage needs to continue.</p>",
    )


def notify_warranty_expiring(
    to: str, name: str, asset_tag: str, asset_type: str, brand: str, model: str,
    end_date_s: str, days_left: int, assigned_to_name: str | None = None,
) -> None:
    """Warranty expiry reminder — sent to admin and optionally to the user the asset is assigned to."""
    when = "today" if days_left <= 0 else ("tomorrow" if days_left == 1 else f"in {days_left} days")
    assigned_line = (
        f"<p>Currently assigned to: <b>{escape(assigned_to_name)}</b></p>" if assigned_to_name else ""
    )
    send_email(
        to,
        f"Warranty expiring {when}: {asset_tag}",
        f"<p>Hello {escape(name)},</p>"
        f"<p>The warranty for asset <b>{escape(asset_tag)}</b> — {escape(asset_type)}"
        + (f" ({escape(brand)} {escape(model)})" if brand or model else "")
        + f" — is expiring <b>{when}</b> (on {escape(end_date_s)}).</p>"
        f"{assigned_line}"
        "<p>Please arrange an extended warranty or service contract if continued coverage is needed.</p>",
    )


def notify_license_expiring(
    to: str, name: str, code: str, product_name: str, publisher: str, end_date_s: str, days_left: int,
    total_seats: int, assigned_seats: int,
) -> None:
    """License expiry reminder - sent to the addresses configured on the license pool."""
    when = "today" if days_left <= 0 else ("tomorrow" if days_left == 1 else f"in {days_left} days")
    send_email(
        to,
        f"License expiring {when}: {code}",
        f"<p>Hello {escape(name)},</p>"
        f"<p>Software license <b>{escape(code)}</b> - <i>{escape(product_name)}</i> ({escape(publisher)}) is expiring "
        f"<b>{when}</b> (on {escape(end_date_s)}).</p>"
        f"<p>Seats: <b>{assigned_seats} of {total_seats}</b> currently assigned.</p>"
        "<p>Please arrange a renewal to avoid disruption for your users.</p>",
    )


def notify_license_assigned(to: str, name: str, code: str, product_name: str, publisher: str) -> None:
    """Tells a user that a software license seat has been assigned to them."""
    send_email(
        to,
        f"Software license assigned to you: {product_name}",
        f"<p>Hello {escape(name)},</p>"
        f"<p>A seat for <b>{escape(product_name)}</b> ({escape(publisher)}) has been assigned to you "
        f"[<b>{escape(code)}</b>].</p>"
        "<p>See it any time under <b>My Assets → My Licenses</b> in the helpdesk portal.</p>",
    )
