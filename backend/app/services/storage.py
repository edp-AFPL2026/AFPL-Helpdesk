"""
Ticket image storage.

Flow: validate -> compress (Pillow, WebP, max 1280px wide) -> upload.
Only a storage *reference* is saved in the database (`tickets.image_path`):

    STORAGE_BACKEND=drive     Google Drive folder (free). Reference = "drive:<fileId>".
                              Files stay private. The API streams them to signed-in users
                              who may see the ticket (GET /api/tickets/{id}/image).
    STORAGE_BACKEND=local     ./uploads folder, served at /media (development / simple setups).

A reference is read according to its own prefix, so tickets keep working if you change the backend
later (old "drive:" images still open as long as the Drive credentials stay in .env).
"""
import io
import logging
import uuid
from pathlib import Path

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from app.config import settings

log = logging.getLogger("helpdesk.storage")

ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_WIDTH = 1280
WEBP_QUALITY = 75

DRIVE_PREFIX = "drive:"
DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"]  # only files this app creates


# ---------------------------------------------------------------- compression
def compress_image(data: bytes) -> bytes:
    try:
        img = Image.open(io.BytesIO(data))
        img.verify()  # detects corrupt / fake images
        img = Image.open(io.BytesIO(data))  # verify() invalidates the object; reopen
    except (UnidentifiedImageError, OSError):
        raise HTTPException(400, "Uploaded file is not a valid image")

    img = ImageOps.exif_transpose(img)
    if img.width > MAX_WIDTH:
        ratio = MAX_WIDTH / img.width
        img = img.resize((MAX_WIDTH, int(img.height * ratio)), Image.LANCZOS)
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGB")

    out = io.BytesIO()
    img.save(out, format="WEBP", quality=WEBP_QUALITY, method=6)
    return out.getvalue()


def read_and_validate(upload: UploadFile) -> bytes:
    if upload.content_type not in ALLOWED_TYPES:
        raise HTTPException(400, "Only JPEG, PNG or WebP images are allowed")
    limit = settings.max_image_mb * 1024 * 1024
    data = upload.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"Image is larger than {settings.max_image_mb} MB")
    if not data:
        raise HTTPException(400, "Uploaded image is empty")
    return data


# ---------------------------------------------------------------- Google Drive
def _drive_service():
    """
    Drive client that acts as the Google account that ran drive_authorize.
    (A service account cannot be used: it has no Drive storage quota of its own.)
    A new client is built per call because the client objects are not thread-safe.
    """
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build

    if not (settings.google_client_id and settings.google_client_secret and settings.google_refresh_token):
        raise RuntimeError("Google Drive is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN)")
    creds = Credentials(
        token=None,
        refresh_token=settings.google_refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=settings.google_client_id,
        client_secret=settings.google_client_secret,
        scopes=DRIVE_SCOPES,
    )
    return build("drive", "v3", credentials=creds, cache_discovery=False)


def _drive_upload(data: bytes, name: str) -> str:
    from googleapiclient.http import MediaIoBaseUpload

    if not settings.drive_folder_id:
        raise RuntimeError("DRIVE_FOLDER_ID is not set")
    media = MediaIoBaseUpload(io.BytesIO(data), mimetype="image/webp", resumable=False)
    meta = {"name": name, "parents": [settings.drive_folder_id]}
    created = _drive_service().files().create(body=meta, media_body=media, fields="id").execute()
    return DRIVE_PREFIX + created["id"]


# ---------------------------------------------------------------- public API
def upload_ticket_image(upload: UploadFile) -> str:
    """Validate, compress and store the image. Returns the storage reference."""
    compressed = compress_image(read_and_validate(upload))
    name = f"{uuid.uuid4().hex}.webp"

    if settings.storage_backend == "drive":
        try:
            return _drive_upload(compressed, name)
        except Exception:  # noqa: BLE001
            log.exception("Google Drive upload failed")
            raise HTTPException(
                502, "The image could not be saved right now. Please try again, or submit the ticket without the image."
            )

    path = f"tickets/{name}"
    target = Path(settings.local_upload_dir) / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(compressed)
    return path


def image_url(path: str | None, ticket_id: int | None = None) -> str | None:
    """URL the browser uses. Drive images go through the authenticated API endpoint."""
    if not path:
        return None
    if path.startswith(DRIVE_PREFIX):
        return f"/api/tickets/{ticket_id}/image"
    return f"{settings.public_base_url.rstrip('/')}/media/{path}"


def image_bytes(path: str | None) -> bytes | None:
    """Raw image bytes (ticket image endpoint and the PDF summary). None if it cannot be read."""
    if not path:
        return None
    try:
        if path.startswith(DRIVE_PREFIX):
            return _drive_service().files().get_media(fileId=path[len(DRIVE_PREFIX):]).execute()
        return (Path(settings.local_upload_dir) / path).read_bytes()
    except Exception:  # noqa: BLE001
        log.exception("Could not read stored image %s", path)
        return None


def delete_image(path: str | None) -> None:
    """Remove a stored image (used by the storage check script)."""
    if not path:
        return
    if path.startswith(DRIVE_PREFIX):
        _drive_service().files().delete(fileId=path[len(DRIVE_PREFIX):]).execute()
    else:
        (Path(settings.local_upload_dir) / path).unlink(missing_ok=True)
