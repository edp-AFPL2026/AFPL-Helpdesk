"""
The Service log: what the BACKEND ITSELF did in the background, as opposed to the Audit log, which is what a
PERSON did (signed in, changed a setting, opened a remote session). Kept light on purpose: a routine run that
found nothing to do is not written here, only ones that did something or went wrong - otherwise, polling a
mailbox every couple of minutes would flood the log with empty rows nobody needs to read.

Like audit.log(), this only adds the row to the current transaction; the caller commits it (usually together
with whatever the row is about, so the log entry never gets saved without the thing it describes, or the other
way around).
"""
import logging

from sqlalchemy.orm import Session

from app.models import ServiceLog

log = logging.getLogger("helpdesk.service")
_PY_LEVEL = {"info": logging.INFO, "warn": logging.WARNING, "error": logging.ERROR}


def add(db: Session, source: str, message: str, level: str = "info", detail: str = "") -> None:
    db.add(ServiceLog(source=source[:40], message=message[:300], level=level if level in _PY_LEVEL else "info", detail=(detail or "")[:500]))
    log.log(_PY_LEVEL.get(level, logging.INFO), "%s: %s%s", source, message, f" ({detail})" if detail else "")
