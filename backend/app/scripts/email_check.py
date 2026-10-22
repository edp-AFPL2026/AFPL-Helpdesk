"""
Sends one test email through the Google Apps Script set in .env and shows any error.

    python -m app.scripts.email_check someone@yourcompany.com
"""
import sys

from app.config import settings
from app.services import email as mail


def main() -> None:
    if len(sys.argv) != 2 or "@" not in sys.argv[1]:
        sys.exit("Usage: python -m app.scripts.email_check someone@yourcompany.com")
    to = sys.argv[1]
    html = mail._wrap("<p>This is a test email from the Aakar Foundry IT Helpdesk. If you can read it, email works.</p>")

    try:
        if not settings.appscript_url:
            sys.exit("APPSCRIPT_URL is not set in .env, so no email can be sent (see docs/EMAIL-APPS-SCRIPT-SETUP.md).")
        print("Sending through the Google Apps Script web app...")
        mail._send_appscript(to, "Helpdesk test email", html)
    except Exception as exc:  # noqa: BLE001
        sys.exit(f"FAILED: {exc}")

    print(f"OK: handed over for delivery to {to}. Check the inbox (and the spam folder).")


if __name__ == "__main__":
    main()
