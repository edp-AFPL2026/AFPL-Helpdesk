"""
"This ticket is about to go overdue" email, sent to the assigned support member DUE_REMINDER_DAYS_BEFORE
days before the target (due) date, while the ticket is still open.

Runs as a background loop started in main.py, the same way auto_approve_loop and notification_cleanup_loop
do. Checked once an hour so a ticket created or re-dated at any time of day is still caught well before its
target date; Ticket.due_reminder_sent_at makes sure each ticket is only warned about once per target date.
"""
import asyncio
import logging
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import SessionLocal
from app.models import Ticket, utcnow
from app.services import email as mail, service_log

log = logging.getLogger("helpdesk.ticket_reminders")


def send_due_soon_reminders(db: Session) -> list[Ticket]:
    """Emails the assignee of every open, assigned ticket whose target date is the configured number of days
    away and has not already been warned about. Safe to call any time (e.g. from a test or the admin tools)."""
    if settings.due_reminder_days_before <= 0:
        return []
    warn_date = (utcnow() + timedelta(days=settings.due_reminder_days_before)).date()
    tickets = list(db.scalars(
        select(Ticket).where(
            Ticket.target_date == warn_date,
            Ticket.status != "Closed",
            Ticket.assigned_to_id.is_not(None),
            Ticket.due_reminder_sent_at.is_(None),
        )
    ).unique().all())
    for t in tickets:
        mail.notify_ticket_due_soon(
            t.assigned_to.email, t.assigned_to.name, t.code, t.title, t.target_date.isoformat(),
            thread_key=f"{t.code}-assignee",
        )
        t.due_reminder_sent_at = utcnow()
    if tickets:
        service_log.add(
            db, "Tickets", f"Sent {len(tickets)} due-soon reminder(s) for tickets due {warn_date.isoformat()}",
            detail=", ".join(t.code for t in tickets[:10]),
        )
        db.commit()
        log.info("Sent %d due-soon reminder(s) for tickets due %s", len(tickets), warn_date.isoformat())
    return tickets


async def due_soon_reminder_loop() -> None:
    """Runs for as long as the app runs: checks once an hour (and once at start-up)."""
    while True:
        try:
            def sweep():
                with SessionLocal() as db:
                    send_due_soon_reminders(db)
            await asyncio.to_thread(sweep)
        except Exception:  # noqa: BLE001
            log.exception("Due-soon reminder check failed")
        await asyncio.sleep(3600)
