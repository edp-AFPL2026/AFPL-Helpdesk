"""
AMC expiry reminders.

Every AMC contract stores its own `reminder_days` (e.g. "30,15,7,1" - how many days before expiry to warn,
set at creation/edit time on the contract form) and `reminder_emails` (who to tell - the vendor/admin
contacts chosen for that contract). This sweep, run once an hour (and once at start-up, the same pattern as
app/services/ticket_reminders.py), checks every active contract and, for each configured threshold that
today's days-to-expiry exactly matches, emails:
  - every address in the contract's own `reminder_emails`
  - whoever each covered asset is currently assigned to
  - that person's department HOD

AMCContract.reminder_sent_days remembers which thresholds have already gone out for a contract, so one
already warned at 30 days is not warned again at 30 days tomorrow - only when a *different* configured
threshold (15, 7, 1, ...) is reached.
"""
import asyncio
import logging
from datetime import date, datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.brand import asset_tag
from app.database import SessionLocal
from app.models import AMCContract, User
from app.services import email as mail, service_log

log = logging.getLogger("helpdesk.amc_reminders")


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


def send_amc_expiry_reminders(db: Session) -> list[AMCContract]:
    """Sends the expiry reminder for every active contract whose days-to-expiry exactly matches one of its
    configured reminder_days thresholds today, and has not already been sent for that threshold. Safe to
    call any time (e.g. from a test or the admin tools)."""
    today = _today()
    warned: list[AMCContract] = []
    contracts = db.scalars(
        select(AMCContract).where(AMCContract.status == "active", AMCContract.reminder_days.is_not(None))
    ).unique().all()
    for c in contracts:
        thresholds = _parse_days(c.reminder_days)
        if not thresholds:
            continue
        days_left = (c.end_date - today).days
        if days_left not in thresholds:
            continue
        already_sent = set(_parse_days(c.reminder_sent_days))
        if days_left in already_sent:
            continue

        end_s = c.end_date.strftime("%d %b %Y")
        vendor_name = c.vendor.name if c.vendor else ""

        for to in _parse_emails(c.reminder_emails):
            mail.notify_amc_expiring(to, "Team", c.code, c.title, vendor_name, end_s, days_left)

        by_user: dict[int, list] = {}
        by_dept: dict[str, list[str]] = {}
        for a in c.assets:
            if not a.assigned_to_id:
                continue
            by_user.setdefault(a.assigned_to_id, []).append(a)
            dept = (a.assigned_to.department or "").strip()
            if dept:
                by_dept.setdefault(dept, []).append(asset_tag(a.id))

        for assets_for_user in by_user.values():
            owner = assets_for_user[0].assigned_to
            mail.notify_amc_expiring(
                owner.email, owner.name, c.code, c.title, vendor_name, end_s, days_left,
                [asset_tag(a.id) for a in assets_for_user],
            )

        for dept, tags in by_dept.items():
            hods = db.scalars(
                select(User).where(
                    User.role == "hod", User.account_status == "approved",
                    func.lower(User.department) == dept.lower(),
                )
            ).all()
            for hod in hods:
                mail.notify_amc_expiring(hod.email, hod.name, c.code, c.title, vendor_name, end_s, days_left, tags)

        already_sent.add(days_left)
        c.reminder_sent_days = ",".join(str(d) for d in sorted(already_sent))
        warned.append(c)

    if warned:
        service_log.add(
            db, "AMC", f"Sent expiry reminder(s) for {len(warned)} contract(s)",
            detail=", ".join(c.code for c in warned[:10]),
        )
        db.commit()
        log.info("Sent AMC expiry reminders for %d contract(s)", len(warned))
    return warned


async def amc_expiry_reminder_loop() -> None:
    """Runs for as long as the app runs: checks once an hour (and once at start-up)."""
    while True:
        try:
            def sweep():
                with SessionLocal() as db:
                    send_amc_expiry_reminders(db)
            await asyncio.to_thread(sweep)
        except Exception:  # noqa: BLE001
            log.exception("AMC expiry reminder check failed")
        await asyncio.sleep(3600)
