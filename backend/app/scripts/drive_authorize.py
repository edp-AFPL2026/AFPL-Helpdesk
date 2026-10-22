"""
One-time setup for storing ticket images in Google Drive.

    python -m app.scripts.drive_authorize

Before running: put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (OAuth client of type "Desktop app")
in .env. See docs/GOOGLE-DRIVE-SETUP.md.

What it does:
  1. Opens your browser so you can sign in with the Google account whose Drive will hold the images.
  2. Creates a folder (default "Aakar Helpdesk Images") in that Drive.
  3. Prints GOOGLE_REFRESH_TOKEN and DRIVE_FOLDER_ID to paste into .env.

The folder is created by this app on purpose: with the limited "drive.file" permission the app can only
reach files and folders it created itself, so it cannot see anything else in your Drive.
Run this on a PC that has a browser (not on a server without one). Do not share the printed token.
"""
import sys

from app.config import settings

SCOPES = ["https://www.googleapis.com/auth/drive.file"]
FOLDER_NAME = "Aakar Helpdesk Images"


def main() -> None:
    if not (settings.google_client_id and settings.google_client_secret):
        sys.exit("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first (see docs/GOOGLE-DRIVE-SETUP.md).")

    from google_auth_oauthlib.flow import InstalledAppFlow
    from googleapiclient.discovery import build

    flow = InstalledAppFlow.from_client_config(
        {
            "installed": {
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                "token_uri": "https://oauth2.googleapis.com/token",
                "redirect_uris": ["http://localhost"],
            }
        },
        scopes=SCOPES,
    )
    # prompt=consent forces Google to issue a refresh token even if you authorised this app before
    creds = flow.run_local_server(port=0, access_type="offline", prompt="consent")
    if not creds.refresh_token:
        sys.exit(
            "Google did not return a refresh token. Remove the app at https://myaccount.google.com/permissions "
            "and run this script again."
        )

    drive = build("drive", "v3", credentials=creds, cache_discovery=False)

    folder = None
    if settings.drive_folder_id:
        # Renewing an expired login: keep using the same folder so old images stay where they are.
        try:
            existing = drive.files().get(fileId=settings.drive_folder_id, fields="id, webViewLink, trashed").execute()
            if not existing.get("trashed"):
                folder = existing
                print("Reusing the existing image folder from DRIVE_FOLDER_ID.")
        except Exception:  # noqa: BLE001
            print("The folder in DRIVE_FOLDER_ID is not reachable; creating a new one.")
    if folder is None:
        folder = drive.files().create(
            body={"name": FOLDER_NAME, "mimeType": "application/vnd.google-apps.folder"},
            fields="id, webViewLink",
        ).execute()

    print("\nDone. Add these lines to backend/.env (keep them secret):\n")
    print("STORAGE_BACKEND=drive")
    print(f"GOOGLE_REFRESH_TOKEN={creds.refresh_token}")
    print(f"DRIVE_FOLDER_ID={folder['id']}")
    print(f"\nImages will appear in this Drive folder: {folder.get('webViewLink')}")
    print("Then check the setup with:  python -m app.scripts.storage_check")


if __name__ == "__main__":
    main()
