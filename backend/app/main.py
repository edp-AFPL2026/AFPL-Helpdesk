import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app import brand
from app.config import settings
from app.database import Base, add_missing_columns, engine
from app.routers import admin_users, auth, bookings, dashboard, halls, remote, tickets

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    import app.models  # noqa: F401  (register tables)

    Base.metadata.create_all(bind=engine)  # for production schema changes, add Alembic migrations
    add_missing_columns()
    if settings.jwt_secret.startswith("change-me") and settings.env != "development":
        logging.getLogger("helpdesk").warning("JWT_SECRET is the default value - set a strong secret!")
    yield


app = FastAPI(
    title=f"{brand.COMPANY_NAME} - IT Support & Facility Management",
    description="Helpdesk ticketing, auto-assignment, remote-assist consent logging and conference hall booking.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for r in (auth, admin_users, tickets, dashboard, halls, bookings, remote):
    app.include_router(r.router)

# Local image storage is for development only; use STORAGE_BACKEND=drive in production
if settings.storage_backend == "local":
    Path(settings.local_upload_dir).mkdir(parents=True, exist_ok=True)
    app.mount("/media", StaticFiles(directory=settings.local_upload_dir), name="media")


@app.get("/api/health", tags=["Health"])
def health():
    return {"status": "ok", "app": settings.app_name}
