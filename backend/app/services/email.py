"""
Email notifications.

All notify_* functions take plain values (not ORM objects) so they are safe to run
as FastAPI background tasks. A mail failure is logged and never breaks the API.

How mail is sent:
  APPSCRIPT_URL set  -> a Google Apps Script web app sends it (integrations/apps-script/Code.gs)
  not set            -> only written to the log (handy while building)
"""
import base64
import json
import logging
import urllib.request
from html import escape

from app import brand
from app.config import settings

log = logging.getLogger("helpdesk.email")


def _wrap(body_html: str) -> str:
    return f"""
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222">
      <div style="border-bottom:3px solid {brand.ACCENT};padding:12px 0">
        <img src="cid:companylogo" height="48" alt="{escape(brand.COMPANY_NAME)}">
      </div>
      <div style="padding:16px 0;line-height:1.5">{body_html}</div>
      <p style="color:#888;font-size:12px">{escape(brand.COMPANY_NAME)} &middot; {escape(settings.app_name)}</p>
    </div>"""


def _logo_b64() -> str | None:
    return base64.b64encode(brand.LOGO_PATH.read_bytes()).decode() if brand.LOGO_PATH.exists() else None


def _send_appscript(to: str, subject: str, html: str) -> None:
    """
    POST to the Google Apps Script web app (see docs/EMAIL-APPS-SCRIPT-SETUP.md). The script sends the mail
    from the Google account that owns it. Apps Script answers a POST with a redirect to the result page;
    urllib follows it with a GET, which is what Apps Script expects.
    """
    payload = json.dumps(
        {
            "secret": settings.appscript_secret,
            "to": to,
            "subject": subject,
            "html": html,
            "from_name": settings.app_name,
            "logo_base64": _logo_b64(),
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        settings.appscript_url, data=payload, method="POST", headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=settings.appscript_timeout) as resp:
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


def send_email(to: str, subject: str, body_html: str) -> None:
    html = _wrap(body_html)
    try:
        if settings.appscript_url:
            _send_appscript(to, subject, html)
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


def notify_ticket_assigned(to: str, name: str, code: str, title: str, priority: str) -> None:
    send_email(
        to,
        f"Ticket {code} assigned to you",
        f"<p>Hello {escape(name)},</p><p>Ticket <b>{code}</b> ({escape(priority)}) has been assigned to you:</p>"
        f"<p><i>{escape(title)}</i></p>",
    )


def notify_ticket_closed(to: str, name: str, code: str, title: str) -> None:
    send_email(
        to,
        f"Ticket {code} has been closed",
        f"<p>Hello {escape(name)},</p><p>Your ticket <b>{code}</b> - <i>{escape(title)}</i> - has been closed. "
        "If the problem is not solved, please raise a new ticket.</p>",
    )


def notify_unassigned(admin_emails: list[str], code: str, title: str, category: str) -> None:
    for to in admin_emails:
        send_email(
            to,
            f"Ticket {code} is unassigned",
            f"<p>No available <b>{escape(category)}</b> support member was found for ticket <b>{code}</b> "
            f"(<i>{escape(title)}</i>). Please assign it manually.</p>",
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
