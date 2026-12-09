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

    # Clock used for "has this booking already passed?" (booking times are wall-clock times in this zone)
    timezone: str = "Asia/Kolkata"

    # Database
    database_url: str

    # Auth
    jwt_secret: str = "change-me-in-production"
    jwt_expire_minutes: int
    refresh_token_expire_days: int
    refresh_grace_seconds: int
    cookie_secure: bool = False  # set True only when serving over HTTPS
    remote_secret_key: str = ""  # encrypts saved remote-tool passwords; if empty, JWT_SECRET is used

    # Abuse protection
    rate_limit_enabled: bool = True
    login_max_failures: int
    login_lock_minutes: int
    max_request_mb: int

    # Storage
    storage_backend: str = "local"  # "drive" | "local"
    max_image_mb: int = 5
    max_attachment_mb: int = 10  # PDF / image sent by support or admin
    local_upload_dir: str = "./uploads"
    # Google Drive (free). Values come from: python -m app.scripts.drive_authorize
    google_client_id: str = ""
    google_client_secret: str = ""
    google_refresh_token: str = ""
    drive_folder_id: str = ""

    # Email via a Google Apps Script web app. If APPSCRIPT_URL is empty, emails are only written to the log.
    appscript_url: str
    appscript_secret: str
    appscript_timeout: int = 30
    # Used only to build the Message-ID/References headers that keep every email about one ticket in a single
    # mail thread. Never needs to be a real, resolvable domain - any stable text works.
    mail_thread_domain: str = "helpdesk.aakarfoundry.local"
    # How many days before the target (due) date to warn the assigned support member it is about to be overdue.
    # target_date has no time of day, so this is whole days: 1 = the morning the ticket is due tomorrow.
    due_reminder_days_before: int = 1

    # Remote access
    # email -> ticket: the portal reads this mailbox itself (IMAP), so Google never needs to reach the portal
    inbound_imap_host: str = "imap.gmail.com"
    inbound_imap_user: str
    inbound_imap_password: str
    # IMAP servers a mailbox may use (stops the portal being pointed at internal machines). Comma separated; add yours if needed.
    inbound_allowed_hosts: str = "imap.gmail.com"  # Gmail / Google Workspace only
    inbound_verify_sender: bool = True  # for the .env mailbox: require SPF/DKIM/DMARC pass before auto-creating a ticket
    inbound_max_mailboxes: int
    inbound_poll_seconds: int
    inbound_max_per_poll: int
    inbound_max_per_sender_hour: int
    embed_cache_dir: str = ""  # where the small offline model is kept (default: the library's own folder)
    remote_tool: str = "rustdesk"  # rustdesk | quickassist (the default; support can pick either per session)

    # Seed admin
    admin_name: str
    admin_email: str
    admin_password: str
    # Sign-ups the admin has not approved or rejected are approved automatically after this many days (0 = never)
    # in-app notifications: removed this many hours after the person has seen them (24 = the next day);
    # ones never opened are removed after notification_max_days
    notification_keep_hours: int = 24
    notification_max_days: int = 30

    # Web Push: desktop notifications that arrive even when the browser is closed.
    # Requires HTTPS. Generate a key pair once and put both values in .env.
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = "mailto:it@aakarfoundry.com"

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
