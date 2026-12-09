"""What we learn about the device a ticket was raised from."""
import re

from fastapi import Request

from app.models import Ticket

_MOBILE = re.compile(r"Android|iPhone|iPad|iPod|Mobile|Windows Phone|BlackBerry|Opera Mini", re.I)
_LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def client_ip(request: Request) -> str | None:
    """
    The address the request came from. Behind IIS the browser's address arrives in X-Forwarded-For; it is only
    believed when the request really came from this machine's own proxy (so a user cannot fake it).
    """
    peer = request.client.host if request.client else None
    fwd = request.headers.get("x-forwarded-for", "")
    if peer in _LOOPBACK and fwd:
        return fwd.split(",")[0].strip()[:45] or peer
    return peer[:45] if peer else None


def is_mobile(user_agent: str) -> bool:
    return bool(_MOBILE.search(user_agent or ""))


def read_device(request: Request, computer_name: str | None, os_username: str | None) -> dict:
    """
    Works out the device type from the browser itself (a user cannot choose 'mobile' to skip the questions).
    The computer name and Windows username are optional (on a PC and on a phone); they are stored when given.
    The IP address is always taken from the connection.
    """
    ua = request.headers.get("user-agent", "")[:300]
    mobile = is_mobile(ua)
    name = (computer_name or "").strip()[:100] or None
    login = (os_username or "").strip()[:100] or None
    return {
        "device_type": "mobile" if mobile else "pc",
        "client_ip": client_ip(request),
        "computer_name": name,
        "os_username": login,
        "user_agent": ua or None,
    }


def device_rows(t: Ticket) -> list[tuple[str, str]]:
    """Label / value pairs for emails and the PDF. Only what is known."""
    rows = []
    if t.device_type:
        rows.append(("Device", "Mobile / tablet" if t.device_type == "mobile" else "PC"))
    if t.computer_name:
        rows.append(("Computer name", t.computer_name))
    if t.os_username:
        rows.append(("Windows username", t.os_username))
    if t.client_ip:
        rows.append(("IP address", t.client_ip))
    return rows
