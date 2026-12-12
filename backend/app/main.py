import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app import brand
from app.config import settings
from app.database import Base, SessionLocal, add_missing_columns, backfill_hod_actions, engine, unarchive_everything, upgrade_users
from app.services.categories import seed_categories
from app.services.inbound import inbound_loop
from app.services.departments import seed_departments
from app.enums import asset_group_for_type
from app.services.notifications import notification_cleanup_loop
from app.services.ticket_reminders import due_soon_reminder_loop
from app.services.amc_reminders import amc_expiry_reminder_loop
from app.services.license_reminders import license_expiry_reminder_loop
from app.services.asset_warranty_reminders import asset_warranty_reminder_loop
from app.services.ratelimit import RateLimitMiddleware
from app.routers import admin_users, amc, asset_brands, asset_specs, assets, auth, bookings, categories, dashboard, departments, halls, inbox, it_support, licenses, mailboxes, nav, notices, notifications, push, remote, search, settings as settings_router, tickets, vendors

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def _backfill_asset_groups(db) -> None:
    """Backfill/correct asset_group, category, asset_class on every Asset row."""
    from app.models import Asset
    from app.enums import ASSET_GROUPS as _AG
    from sqlalchemy import select

    rows = db.scalars(select(Asset)).all()
    if not rows:
        return
    updated = 0
    for a in rows:
        grp, cat, cls = asset_group_for_type(a.type)
        if grp is None:
            # Type not in registry — keep existing group if already set, else default to non_it_machine
            if a.asset_group:
                grp = a.asset_group
                _gv = _AG.get(grp, {})
                cat = _gv.get('category', 'non_it')
                cls = _gv.get('asset_class', 'major')
            else:
                grp, cat, cls = 'non_it_machine', 'non_it', 'major'
        if a.asset_group == grp and a.category == cat and a.asset_class == cls:
            continue
        a.asset_group = grp
        a.category = cat
        a.asset_class = cls
        updated += 1
    if updated:
        db.commit()
        logging.getLogger("helpdesk").info("Backfilled asset group on %s asset row(s)", updated)


async def _refresh_token_cleanup_loop() -> None:
    """Delete expired/revoked refresh tokens once a day to keep the table tidy."""
    import asyncio as _aio
    from app.models import RefreshToken as _RT
    log = logging.getLogger("helpdesk")
    while True:
        try:
            await _aio.sleep(86400)   # run every 24 hours
            with SessionLocal() as db:
                now = __import__("datetime").datetime.now(__import__("datetime").timezone.utc)
                deleted = db.query(_RT).filter(
                    (_RT.expires_at < now) | (_RT.revoked == True)  # noqa: E712
                ).delete()
                db.commit()
                if deleted:
                    log.info("Refresh token cleanup: removed %s expired/revoked rows", deleted)
                from app.services.ratelimit import cleanup_old_attempts
                cleanup_old_attempts(db)
        except Exception:  # noqa: BLE001
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    import app.models  # noqa: F401  (register all tables)

    Base.metadata.create_all(bind=engine)  # creates any new tables on first run
    add_missing_columns()                  # adds new nullable columns to existing tables
    # One-time cleanup: drop removed tables (safe; engine.dialect.has_table guards against missing tables)
    with engine.connect() as _conn:
        from sqlalchemy import text as _text
        for _tbl in ("profile_change_requests",):
            if engine.dialect.has_table(_conn, _tbl):
                _conn.execute(_text(f"DROP TABLE `{_tbl}`"))
                _conn.commit()
                logging.getLogger("helpdesk").info("Dropped removed table: %s", _tbl)
    unarchive_everything()
    upgrade_users()
    backfill_hod_actions()                 # flags existing HOD approval/rejection history entries
    with SessionLocal() as db:
        seed_categories(db)
        seed_departments(db)
        _backfill_asset_groups(db)
    if settings.jwt_secret.startswith("change-me") or len(settings.jwt_secret) < 32:
        raise RuntimeError("JWT_SECRET must be a random string of at least 32 characters (see .env.example).")
    from app.services import inbound as _inbound, service_log

    with SessionLocal() as db:
        service_log.add(db, "Backend", "Backend started", detail=f"rules {_inbound.RULES_VERSION}")
        db.commit()
    tasks = [
        asyncio.create_task(notification_cleanup_loop()),
        asyncio.create_task(inbound_loop()),
        asyncio.create_task(due_soon_reminder_loop()),
        asyncio.create_task(amc_expiry_reminder_loop()),
        asyncio.create_task(license_expiry_reminder_loop()),
        asyncio.create_task(asset_warranty_reminder_loop()),
        asyncio.create_task(_refresh_token_cleanup_loop()),
    ]
    yield
    for t in tasks:
        t.cancel()
    try:
        with SessionLocal() as db:
            service_log.add(db, "Backend", "Backend stopping")
            db.commit()
    except Exception:  # noqa: BLE001
        pass


app = FastAPI(
    title=f"{brand.COMPANY_NAME} - IT Support & Facility Management",
    description="Helpdesk ticketing, auto-assignment, remote-assist consent logging and conference hall booking.",
    version="1.0.0",
    lifespan=lifespan,
    # the API documentation pages are for development only
    docs_url="/docs" if settings.env == "development" else None,
    redoc_url="/redoc" if settings.env == "development" else None,
    openapi_url="/openapi.json" if settings.env == "development" else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.add_middleware(RateLimitMiddleware)


@app.middleware("http")
async def protect(request: Request, call_next):
    """Refuses oversized bodies up front and adds browser security headers to every response."""
    size = request.headers.get("content-length", "")
    if size.isdigit() and int(size) > settings.max_request_mb * 1024 * 1024:
        return JSONResponse({"detail": f"Request too large (limit {settings.max_request_mb} MB)"}, status_code=413)
    response = await call_next(request)
    h = response.headers
    h["X-Content-Type-Options"] = "nosniff"
    h["X-Frame-Options"] = "DENY"
    h["Referrer-Policy"] = "same-origin"
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if request.url.path.startswith("/api/"):
        h["Cache-Control"] = "no-store"  # personal data must not sit in a shared cache
    if settings.env != "development":
        h["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"  # API answers are data, never pages
    if settings.cookie_secure:  # only meaningful over HTTPS
        h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if "server" in response.headers:
        del response.headers["server"]
    return response

for r in (auth, admin_users, it_support, notices, categories, tickets, dashboard, halls, bookings, remote, notifications, push, departments, settings_router, search, inbox, mailboxes, nav, vendors, assets, amc, licenses, asset_specs, asset_brands):
    app.include_router(r.router)

# Local image storage is for development only; use STORAGE_BACKEND=drive in production
if settings.storage_backend == "local":
    Path(settings.local_upload_dir).mkdir(parents=True, exist_ok=True)
    app.mount("/media", StaticFiles(directory=settings.local_upload_dir), name="media")


@app.get("/api/health", tags=["Health"])
def health():
    return {"status": "ok", "app": settings.app_name}
