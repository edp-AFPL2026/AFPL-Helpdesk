import io

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import brand
from app.database import get_db
from app.deps import get_current_user, require_admin
from app.models import User
from app.services import audit
from app.services.app_settings import RANGES, REMOTE_TOOLS, all_values, set_value

router = APIRouter(prefix="/api/settings", tags=["Settings"])

_LOGO_MIME = {"image/png", "image/jpeg", "image/webp"}
_LOGO_MAX_MB = 2
_LOGO_MAX_PX = 600


class SettingsOut(BaseModel):
    hall_management: bool
    hall_max_days_ahead: int
    email_notifications: bool
    remote_assist: bool
    auto_assign: bool
    email_to_ticket: bool
    remote_tool: str
    reopen_window_days: int
    logo_url: str | None = None


class SettingsIn(BaseModel):
    hall_management: bool | None = None
    hall_max_days_ahead: int | None = None
    email_notifications: bool | None = None
    remote_assist: bool | None = None
    auto_assign: bool | None = None
    email_to_ticket: bool | None = None
    remote_tool: str | None = None
    reopen_window_days: int | None = None


def _logo_url() -> str | None:
    if not brand.LOGO_PATH.exists():
        return None
    mtime = int(brand.LOGO_PATH.stat().st_mtime)
    return f"/api/settings/logo?v={mtime}"


@router.get("/logo")
def get_logo():
    if not brand.LOGO_PATH.exists():
        raise HTTPException(404, "No logo uploaded")
    return FileResponse(str(brand.LOGO_PATH), media_type="image/png")


@router.post("/logo")
def upload_logo(file: UploadFile, _: User = Depends(require_admin)):
    if file.content_type not in _LOGO_MIME:
        raise HTTPException(400, "Only PNG, JPEG or WebP images are accepted")
    data = file.file.read(_LOGO_MAX_MB * 1024 * 1024 + 1)
    if len(data) > _LOGO_MAX_MB * 1024 * 1024:
        raise HTTPException(413, f"Logo must be under {_LOGO_MAX_MB} MB")
    if not data:
        raise HTTPException(400, "File is empty")
    # Always store a real, reasonably sized PNG: the file is served and emailed as image/png, and a
    # mislabelled or oversized image makes Gmail list it as a "logo.png" attachment.
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except Exception:
        raise HTTPException(400, "This file is not a valid image")
    img = img.convert("RGBA")
    img.thumbnail((_LOGO_MAX_PX, _LOGO_MAX_PX))
    brand.LOGO_PATH.parent.mkdir(parents=True, exist_ok=True)
    img.save(brand.LOGO_PATH, format="PNG", optimize=True)
    return {"logo_url": _logo_url()}


@router.get("", response_model=SettingsOut)
def read_settings(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return SettingsOut(**all_values(db), logo_url=_logo_url())


@router.put("", response_model=SettingsOut)
def update_settings(data: SettingsIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    for key, value in data.model_dump(exclude_none=True).items():
        if key in RANGES and not RANGES[key][0] <= value <= RANGES[key][1]:
            raise HTTPException(400, f"{key} must be between {RANGES[key][0]} and {RANGES[key][1]}")
        if key == "remote_tool" and value not in REMOTE_TOOLS:
            raise HTTPException(400, "Unknown remote tool")
        set_value(db, key, value)
        audit.log(db, admin, "setting_changed", f"{key} = {value}")
    db.commit()
    return SettingsOut(**all_values(db), logo_url=_logo_url())
