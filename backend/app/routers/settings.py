from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, require_admin
from app.models import User
from app.services import audit
from app.services.app_settings import RANGES, REMOTE_TOOLS, all_values, set_value

router = APIRouter(prefix="/api/settings", tags=["Settings"])


class SettingsOut(BaseModel):
    hall_management: bool
    hall_max_days_ahead: int
    email_notifications: bool
    remote_assist: bool
    auto_assign: bool
    email_to_ticket: bool
    remote_tool: str
    reopen_window_days: int


class SettingsIn(BaseModel):
    hall_management: bool | None = None
    hall_max_days_ahead: int | None = None
    email_notifications: bool | None = None
    remote_assist: bool | None = None
    auto_assign: bool | None = None
    email_to_ticket: bool | None = None
    remote_tool: str | None = None
    reopen_window_days: int | None = None


@router.get("", response_model=SettingsOut)
def read_settings(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return SettingsOut(**all_values(db))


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
    return SettingsOut(**all_values(db))
