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
import re
import threading
import uuid
from pathlib import Path
from urllib.parse import quote

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

try:  # iPhone photos (HEIC) can be read when the optional package is installed: pip install pillow-heif
    from pillow_heif import register_heif_opener

    register_heif_opener()
except Exception:  # noqa: BLE001
    pass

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


# ---------------------------------------------------------------- folders: <Department>/<User name>/<file>
def safe_part(text: str | None, fallback: str = "Unknown") -> str:
    """Make a department / person name safe to use as a folder or file name."""
    t = re.sub(r'[\\/:*?"<>|\x00-\x1f]', " ", text or "")
    t = re.sub(r"\s+", " ", t).strip(" .")[:60].strip(" .")
    return t or fallback


_folder_cache: dict[tuple, str] = {}
_folder_lock = threading.Lock()


def _drive_folder(service, parts: tuple[str, ...]) -> str:
    """Find or create Department/User folders under DRIVE_FOLDER_ID and return the last folder's id."""
    parent = settings.drive_folder_id
    with _folder_lock:  # avoids two uploads creating the same folder twice
        for i in range(len(parts)):
            key = (settings.drive_folder_id, *parts[: i + 1])
            if key in _folder_cache:
                parent = _folder_cache[key]
                continue
            esc = parts[i].replace("\\", "\\\\").replace("'", "\\'")
            found = service.files().list(
                q=f"name = '{esc}' and '{parent}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
                fields="files(id)", pageSize=1,
            ).execute().get("files", [])
            if found:
                parent = found[0]["id"]
            else:
                parent = service.files().create(
                    body={"name": parts[i], "mimeType": "application/vnd.google-apps.folder", "parents": [parent]},
                    fields="id",
                ).execute()["id"]
            _folder_cache[key] = parent
    return parent


def _drive_upload(data: bytes, name: str, mimetype: str = "image/webp", folders: tuple[str, ...] = ()) -> str:
    from googleapiclient.http import MediaIoBaseUpload

    if not settings.drive_folder_id:
        raise RuntimeError("DRIVE_FOLDER_ID is not set")
    media = MediaIoBaseUpload(io.BytesIO(data), mimetype=mimetype, resumable=False)
    service = _drive_service()
    try:
        parent = _drive_folder(service, folders) if folders else settings.drive_folder_id
    except Exception:  # a folder that was deleted by hand: forget the cache and try once more
        _folder_cache.clear()
        parent = _drive_folder(service, folders)
    meta = {"name": name, "parents": [parent]}
    created = service.files().create(body=meta, media_body=media, fields="id").execute()
    return DRIVE_PREFIX + created["id"]


# ---------------------------------------------------------------- public API
def _folders(department: str | None, username: str | None) -> tuple[str, str]:
    return safe_part(department, "No department"), safe_part(username, "Unknown user")


def upload_ticket_image(upload: UploadFile, department: str | None = None, username: str | None = None, label: str = "") -> str:
    """
    Validate, compress and store the image. Returns the storage reference.
    Stored as <Department>/<User name>/<label>_<id>.webp (for example Production/Ravi Patil/AF-1001_screenshot_ab12cd34.webp).
    """
    compressed = compress_image(read_and_validate(upload))
    folders = _folders(department, username)
    name = f"{safe_part(label, 'ticket')}_screenshot_{uuid.uuid4().hex[:8]}.webp"

    if settings.storage_backend == "drive":
        try:
            return _drive_upload(compressed, name, folders=folders)
        except Exception:  # noqa: BLE001
            log.exception("Google Drive upload failed")
            raise HTTPException(
                502, "The image could not be saved right now. Please try again, or submit the ticket without the image."
            )

    path = "/".join([*folders, name])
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
    return f"{settings.public_base_url.rstrip('/')}/media/{quote(path)}"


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


# ---------------------------------------------------------------- support / admin attachments (PDF or image)
ATTACHMENT_TYPES = {"image/jpeg", "image/png", "image/webp", "application/pdf"}


def upload_attachment(upload: UploadFile, department: str | None = None, username: str | None = None, label: str = "") -> dict:
    """
    Validate and store a PDF or image sent by support/admin to explain a problem.
    Images are compressed to WebP; PDFs are stored as they are (checked for the %PDF header).
    Returns {ref, filename, content_type, size}.
    """
    limit = settings.max_attachment_mb * 1024 * 1024
    data = upload.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"The file is larger than {settings.max_attachment_mb} MB")
    if not data:
        raise HTTPException(400, "The file is empty")
    if upload.content_type not in ATTACHMENT_TYPES:
        raise HTTPException(400, "Only a PDF or a JPEG, PNG or WebP image can be attached")

    return store_file(data, upload.content_type, upload.filename or "file", department, username, label)


def _validate_pdf(data: bytes) -> None:
    if not data.startswith(b"%PDF"):
        raise HTTPException(400, "This file is not a valid PDF")
    try:
        import fitz  # PyMuPDF
        doc = fitz.open(stream=data, filetype="pdf")
        if doc.page_count < 1:
            raise HTTPException(400, "The PDF has no pages")
        doc.close()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "This file is not a valid PDF")


def _store_in_folders(data: bytes, content_type: str, filename: str, folders: tuple[str, ...], label: str = "") -> dict:
    """Shared by store_file() and upload_amc_bill(): validates, compresses, and writes under the given folder path."""
    base = Path(filename or "file").stem[:80] or "file"
    if content_type == "application/pdf":
        _validate_pdf(data)
        content_type, ext, filename = "application/pdf", "pdf", f"{base}.pdf"
    else:
        data = compress_image(data)
        content_type, ext, filename = "image/webp", "webp", f"{base}.webp"

    name = f"{safe_part(label, 'file')}_{base}_{uuid.uuid4().hex[:8]}.{ext}"
    if settings.storage_backend == "drive":
        try:
            ref = _drive_upload(data, name, content_type, folders)
        except Exception:  # noqa: BLE001
            log.exception("Google Drive upload failed")
            raise HTTPException(502, "The file could not be saved right now. Please try again.")
    else:
        ref = "/".join([*folders, name])
        target = Path(settings.local_upload_dir) / ref
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    return {"ref": ref, "filename": filename, "content_type": content_type, "size": len(data)}


def store_file(data: bytes, content_type: str, filename: str, department: str | None = None, username: str | None = None,
               label: str = "") -> dict:
    """Stores a PDF or an image (compressed to WebP). Raises HTTPException 400 when the file is not what it claims to be."""
    return _store_in_folders(data, content_type, filename, _folders(department, username), label)


def upload_amc_bill(upload: UploadFile, vendor_name: str | None = None, label: str = "") -> dict:
    """
    Validates and stores an AMC contract's bill/invoice (PDF or image).
    Same Drive root as everything else, under its own "AMC Bills/<Vendor name>" subfolder.
    """
    limit = settings.max_attachment_mb * 1024 * 1024
    data = upload.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"The file is larger than {settings.max_attachment_mb} MB")
    if not data:
        raise HTTPException(400, "The file is empty")
    if upload.content_type not in ATTACHMENT_TYPES:
        raise HTTPException(400, "Only a PDF or a JPEG, PNG or WebP image can be attached")

    folders = ("AMC Bills", safe_part(vendor_name, "Unknown vendor"))
    return _store_in_folders(data, upload.content_type, upload.filename or "bill", folders, label)


def upload_asset_file(upload: UploadFile, asset_tag: str | None = None, label: str = "") -> dict:
    """
    Validates and stores an asset's invoice or warranty card (PDF or image).
    Same Drive root as everything else, under its own "Asset Attachments/<Asset tag>" subfolder.
    """
    limit = settings.max_attachment_mb * 1024 * 1024
    data = upload.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"The file is larger than {settings.max_attachment_mb} MB")
    if not data:
        raise HTTPException(400, "The file is empty")
    if upload.content_type not in ATTACHMENT_TYPES:
        raise HTTPException(400, "Only a PDF or a JPEG, PNG or WebP image can be attached")

    folders = ("Asset Attachments", safe_part(asset_tag, "Unknown asset"))
    return _store_in_folders(data, upload.content_type, upload.filename or "file", folders, label)
