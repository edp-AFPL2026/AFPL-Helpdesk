"""
Asset warranty expiry reminders.

Runs once an hour (same pattern as amc_reminders.py / license_reminders.py).

For each asset whose warranty_end is set and warranty_reminder_days is configured
(comma-separated days, e.g. "60,30,7"), it emails:
  - every admin user
  - the person the asset is currently assigned to (if any)

warranty_reminder_sent_days tracks which thresholds have already been sent so the
hourly sweep never fires twice for the same threshold on the same asset.
"""
import asyncio
import logging
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.brand import asset_tag
from app.database import SessionLocal
from app.models import Asset, User
from app.services import email as mail, service_log

log = logging.getLogger("helpdesk.warranty_reminders")


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _parse_days_str(s: str | None) -> list[str]:
    """Split a comma-separated email list, stripping blanks."""
    if not s:
        return []
    return [e.strip() for e in s.split(",") if e.strip()]


def _parse_days(s: str | None) -> list[int]:
    if not s:
        return []
    out = []
    for p in s.split(","):
        p = p.strip()
        if p.lstrip("-").isdigit():
            out.append(int(p))
    return out


def send_warranty_reminders(db: Session) -> list[Asset]:
    """
    Emails warranty expiry reminders for every asset whose days-to-expiry exactly matches
    one of its configured reminder_days thresholds. Safe to call any time.
    """
    today = _today()
    warned: list[Asset] = []

    assets = db.scalars(
        select(Asset).where(
            Asset.warranty_end.is_not(None),
            Asset.warranty_reminder_days.is_not(None),
            Asset.is_archived.is_(False),
        )
    ).all()

    admins = db.scalars(
        select(User).where(User.role == "admin", User.account_status == "approved")
    ).all()

    for a in assets:
        thresholds = _parse_days(a.warranty_reminder_days)
        if not thresholds:
            continue
        days_left = (a.warranty_end - today).days
        if days_left not in thresholds:
            continue
        already_sent = set(_parse_days(a.warranty_reminder_sent_days))
        if days_left in already_sent:
            continue

        tag = asset_tag(a.id)
        end_s = a.warranty_end.strftime("%d %b %Y")
        assigned_name = a.assigned_to.name if a.assigned_to else None

        for admin in admins:
            mail.notify_warranty_expiring(
                admin.email, admin.name, tag,
                a.type, a.brand or "", a.model or "",
                end_s, days_left, assigned_name,
            )

        already_notified = {ad.email for ad in admins}
        if a.assigned_to and a.assigned_to.email not in already_notified:
            mail.notify_warranty_expiring(
                a.assigned_to.email, a.assigned_to.name, tag,
                a.type, a.brand or "", a.model or "",
                end_s, days_left,
            )
            already_notified.add(a.assigned_to.email)

        for extra_email in _parse_days_str(a.warranty_reminder_emails):
            if extra_email not in already_notified:
                mail.notify_warranty_expiring(
                    extra_email, extra_email, tag,
                    a.type, a.brand or "", a.model or "",
                    end_s, days_left,
                )
                already_notified.add(extra_email)

        already_sent.add(days_left)
        a.warranty_reminder_sent_days = ",".join(str(d) for d in sorted(already_sent))
        warned.append(a)

    if warned:
        service_log.add(
            db, "Assets", f"Sent warranty expiry reminder(s) for {len(warned)} asset(s)",
            detail=", ".join(asset_tag(a.id) for a in warned[:10]),
        )
        db.commit()
        log.info("Sent warranty expiry reminders for %d asset(s)", len(warned))
    return warned


async def asset_warranty_reminder_loop() -> None:
    """Runs for as long as the app runs: checks once an hour (and once at start-up)."""
    while True:
        try:
            def sweep():
                with SessionLocal() as db:
                    send_warranty_reminders(db)
            await asyncio.to_thread(sweep)
        except Exception:  # noqa: BLE001
            log.exception("Asset warranty reminder check failed")
        await asyncio.sleep(3600)
