"""
Rate limiting and login lock-out (in memory, per server process).

Why in memory: this app runs as one process behind IIS, so a shared store is not needed. If you ever run several
workers, each keeps its own counts (limits become per worker) - switch to Redis then.
The caller's address comes from services.device.client_ip, which only trusts X-Forwarded-For from the local proxy,
so it cannot be faked from outside to dodge a limit.
"""
import threading
import time
from collections import defaultdict, deque

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.config import settings
from app.services.device import client_ip

# (method, path prefix) -> (max requests, window seconds); the first match wins
RULES: list[tuple[str, str, int, int]] = [
    ("POST", "/api/auth/login", 10, 60),
    ("GET", "/api/auth/username-check", 30, 60),
    ("GET", "/api/search", 120, 60),
    ("POST", "/api/tickets", 30, 60),  # new tickets and attachments
    ("POST", "/api/bookings", 30, 60),
    ("POST", "/api/remote", 20, 60),
    ("POST", "/api/admin/mailboxes", 20, 60),  # add / test mailbox: stops password guessing through the portal
]
WRITE_LIMIT = (120, 60)  # any other POST / PATCH / PUT / DELETE
ANY_LIMIT = (600, 60)  # everything else, per address

_lock = threading.Lock()
_hits: dict[str, deque] = defaultdict(deque)
_fails: dict[str, deque] = defaultdict(deque)
_last_prune = 0.0


def _prune(now: float) -> None:
    global _last_prune
    if now - _last_prune < 300:
        return
    _last_prune = now
    for store in (_hits, _fails):
        for k in [k for k, d in store.items() if not d or now - d[-1] > 3700]:
            del store[k]


def hit(key: str, limit: int, window: int) -> int:
    """Counts one request. Returns 0 when allowed, else the seconds to wait."""
    now = time.monotonic()
    with _lock:
        _prune(now)
        d = _hits[key]
        while d and now - d[0] > window:
            d.popleft()
        if len(d) >= limit:
            return max(1, int(window - (now - d[0])) + 1)
        d.append(now)
        return 0


def _rule(method: str, path: str) -> tuple[str, int, int]:
    for m, prefix, n, w in RULES:
        if method == m and path.startswith(prefix):
            return f"{m} {prefix}", n, w
    if method in ("POST", "PATCH", "PUT", "DELETE"):
        return "write", *WRITE_LIMIT
    return "any", *ANY_LIMIT


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        if settings.rate_limit_enabled and request.method != "OPTIONS" and request.url.path.startswith("/api/") and request.url.path != "/api/health":
            ip = client_ip(request) or "unknown"
            name, n, w = _rule(request.method, request.url.path)
            wait = hit(f"{ip}|{name}", n, w)
            if not wait and name != "any":
                wait = hit(f"{ip}|any", *ANY_LIMIT)
            if wait:
                return JSONResponse(
                    {"detail": f"Too many requests. Please wait {wait} seconds and try again."},
                    status_code=429,
                    headers={"Retry-After": str(wait)},
                )
        return await call_next(request)


# ---- login lock-out: DB-backed so lockouts survive backend restarts ----

def lock_remaining(ip: str, who: str, db) -> int:
    """Seconds this address is still locked out of this account (0 = not locked)."""
    if not settings.rate_limit_enabled:
        return 0
    from app.models import LoginAttempt
    from datetime import datetime, timedelta
    window = settings.login_lock_minutes * 60
    cutoff = datetime.utcnow() - timedelta(seconds=window)
    attempts = (
        db.query(LoginAttempt)
        .filter(LoginAttempt.ip == ip, LoginAttempt.username_key == who, LoginAttempt.attempted_at > cutoff)
        .order_by(LoginAttempt.attempted_at.asc())
        .all()
    )
    if len(attempts) >= settings.login_max_failures:
        oldest = attempts[0].attempted_at
        expires = oldest + timedelta(seconds=window)
        remaining = (expires - datetime.utcnow()).total_seconds()
        return max(1, int(remaining))
    return 0


def record_failure(ip: str, who: str, db) -> None:
    from app.models import LoginAttempt
    db.add(LoginAttempt(ip=ip, username_key=who))


def clear_failures(ip: str, who: str, db) -> None:
    from app.models import LoginAttempt
    db.query(LoginAttempt).filter(LoginAttempt.ip == ip, LoginAttempt.username_key == who).delete()


def reset_all() -> None:
    with _lock:
        _hits.clear()


def cleanup_old_attempts(db) -> None:
    """Prune attempts older than the lockout window — call periodically."""
    from app.models import LoginAttempt
    from datetime import datetime, timedelta
    cutoff = datetime.utcnow() - timedelta(minutes=settings.login_lock_minutes)
    db.query(LoginAttempt).filter(LoginAttempt.attempted_at < cutoff).delete()
    db.commit()
