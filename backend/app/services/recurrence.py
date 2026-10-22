"""Turns "every weekday until 31 Dec" into a list of dates."""
import calendar
from datetime import date, timedelta

MAX_OCCURRENCES = 366


def occurrence_dates(start: date, recurrence: str, until: date | None) -> list[date]:
    """
    recurrence: none | daily | weekdays | weekly | monthly
      daily    every calendar day
      weekdays Monday to Friday only
      weekly   same weekday every week
      monthly  same day of the month (the 31st becomes the last day in shorter months)
    The start date is always included. Raises ValueError if the series would be too long.
    """
    if recurrence == "none" or until is None:
        return [start]

    dates: list[date] = []
    if recurrence in ("daily", "weekdays", "weekly"):
        step = timedelta(days=7 if recurrence == "weekly" else 1)
        d = start
        while d <= until:
            if recurrence != "weekdays" or d.weekday() < 5:
                dates.append(d)
            if len(dates) > MAX_OCCURRENCES:
                break
            d += step
    elif recurrence == "monthly":
        i = 0
        while True:
            month_index = start.month - 1 + i
            year, month = start.year + month_index // 12, month_index % 12 + 1
            d = date(year, month, min(start.day, calendar.monthrange(year, month)[1]))
            if d > until:
                break
            dates.append(d)
            i += 1
            if len(dates) > MAX_OCCURRENCES:
                break
    else:
        raise ValueError(f"Unknown recurrence '{recurrence}'")

    if len(dates) > MAX_OCCURRENCES:
        raise ValueError(f"A repeating booking can have at most {MAX_OCCURRENCES} dates. Choose an earlier end date.")
    if not dates:
        raise ValueError("No dates fall between the start date and the end date")
    return dates
