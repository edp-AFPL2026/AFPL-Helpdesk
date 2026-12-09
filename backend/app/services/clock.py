from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.config import settings


def local_now() -> datetime:
    """Now, as a naive wall-clock time in the company time zone (TIMEZONE in .env)."""
    try:
        return datetime.now(ZoneInfo(settings.timezone)).replace(tzinfo=None)
    except ZoneInfoNotFoundError:
        return datetime.now()
