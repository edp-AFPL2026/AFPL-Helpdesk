"""
Checks that image storage works with the current .env (drive or local):
uploads a small test image, reads it back, deletes it.

    python -m app.scripts.storage_check
"""
import io
import sys

from fastapi import UploadFile
from PIL import Image
from starlette.datastructures import Headers

from app.config import settings
from app.services.storage import delete_image, image_bytes, upload_ticket_image


def main() -> None:
    print(f"Storage backend: {settings.storage_backend}")

    buf = io.BytesIO()
    Image.new("RGB", (800, 500), (58, 96, 156)).save(buf, format="PNG")
    buf.seek(0)
    upload = UploadFile(file=buf, filename="check.png", headers=Headers({"content-type": "image/png"}))

    ref = upload_ticket_image(upload, "Storage check", "Helpdesk test", "AF-0000")
    print(f"Uploaded: {ref}")

    data = image_bytes(ref)
    if not data or data[:4] != b"RIFF":
        sys.exit("FAILED: the image was uploaded but could not be read back.")
    print(f"Read back {len(data)} bytes (WebP).")

    delete_image(ref)
    print("Deleted the test image.\nOK: image storage works.")


if __name__ == "__main__":
    main()
