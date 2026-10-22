from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # App
    app_name: str = "Aakar Foundry IT Helpdesk"
    env: str = "development"
    public_base_url: str = "http://localhost:8000"
    cors_origins: str = "http://localhost:3000,http://localhost:5173"

    # Database
    database_url: str = "sqlite:///./helpdesk.db"

    # Auth
    jwt_secret: str = "change-me-in-production"
    jwt_expire_minutes: int = 480

    # Storage
    storage_backend: str = "local"  # "drive" | "local"
    max_image_mb: int = 5
    local_upload_dir: str = "./uploads"
    # Google Drive (free). Values come from: python -m app.scripts.drive_authorize
    google_client_id: str = ""
    google_client_secret: str = ""
    google_refresh_token: str = ""
    drive_folder_id: str = ""

    # Email via a Google Apps Script web app. If APPSCRIPT_URL is empty, emails are only written to the log.
    appscript_url: str = ""  # the web app URL (ends in /exec) from docs/EMAIL-APPS-SCRIPT-SETUP.md
    appscript_secret: str = ""  # must match the MAIL_SECRET script property in Apps Script
    appscript_timeout: int = 30

    # Remote access
    remote_tool: str = "rustdesk"

    # Seed admin
    admin_name: str = "System Admin"
    admin_email: str = "admin@example.com"
    admin_password: str = "ChangeMe@123"

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
