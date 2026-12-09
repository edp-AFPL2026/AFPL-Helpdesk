"""
Software license expiry reminders — same pattern as app/services/amc_reminders.py.

Each License pool stores its own `reminder_days` (e.g. "60,30,15,7") and `reminder_emails`.
This sweep, run once an hour, checks every active license that has an expiry date and, for
each configured threshold that today's days-to-expiry exactly matches, emails the configured
addresses. `reminder_sent_days` tracks which thresholds have already been sent so we never
double-send the same threshold for the same pool.
"""
import asyncio
import logging
from datetime import date, datetime, timezone

from sqlalchemy import select

from app.database import SessionLocal
from app.models import License
from app.services import email as mail, service_log

log = logging.getLogger("helpdesk.license_reminders")


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _parse_days(s: str | None) -> list[int]:
    if not s:
        return []
    out = []
    for p in s.split(","):
        p = p.strip()
        if p.lstrip("-").isdigit():
            out.append(int(p))
    return out


def _parse_emails(s: str | None) -> list[str]:
    return [p.strip() for p in (s or "").split(",") if p.strip()]


def send_license_expiry_reminders(db) -> list[License]:
    """Sends the expiry reminder for every active license whose days-to-expiry matches a configured
    threshold that has not yet been sent. Safe to call any time."""
    today = _today()
    warned: list[License] = []
    licenses = db.scalars(
        select(License).where(
            License.status == "active",
            License.expiry_date.is_not(None),
            License.reminder_days.is_not(None),
        )
    ).unique().all()

    for lic in licenses:
        thresholds = _parse_days(lic.reminder_days)
        if not thresholds:
            continue
        days_left = (lic.expiry_date - today).days
        if days_left not in thresholds:
            continue
        already_sent = set(_parse_days(lic.reminder_sent_days))
        if days_left in already_sent:
            continue

        end_s = lic.expiry_date.strftime("%d %b %Y")
        for to in _parse_emails(lic.reminder_emails):
            mail.notify_license_expiring(
                to, "Team", lic.code, lic.name, lic.publisher, end_s, days_left,
                lic.total_seats, lic.assigned_seats,
            )

        already_sent.add(days_left)
        lic.reminder_sent_days = ",".join(str(d) for d in sorted(already_sent))
        warned.append(lic)

    if warned:
        service_log.add(
            db, "Licenses", f"Sent expiry reminder(s) for {len(warned)} license(s)",
            detail=", ".join(lic.code for lic in warned[:10]),
        )
        db.commit()
        log.info("Sent license expiry reminders for %d license(s)", len(warned))
    return warned


async def license_expiry_reminder_loop() -> None:
    """Runs for as long as the app runs: checks once an hour (and once at start-up)."""
    while True:
        try:
            def sweep():
                with SessionLocal() as db:
                    send_license_expiry_reminders(db)
            await asyncio.to_thread(sweep)
        except Exception:  # noqa: BLE001
            log.exception("License expiry reminder check failed")
        await asyncio.sleep(3600)
