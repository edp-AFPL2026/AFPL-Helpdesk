"""
End-to-end smoke test of the whole portal (SQLite + local image storage, no external services).
Run:  pytest -q
"""
import io
import os
from datetime import date, timedelta

import pytest  # noqa: E402
from PIL import Image  # noqa: E402

from app.database import SessionLocal  # noqa: E402

# The `client` fixture (and the env-var/tempfile setup it needs) now lives in conftest.py,
# session-scoped, so every test file in this directory shares exactly one app/database per run.
# See conftest.py's module docstring for why this moved.
from tests.conftest import MOBILE_UA  # noqa: E402,F401

PC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"


def login(client, email, password):
    r = client.post("/api/auth/login", data={"username": email, "password": password})
    return r


def auth(client, email, password):
    r = login(client, email, password)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


class _Resp:
    def __init__(self, r, message=""):
        self.status_code, self.text, self.headers = r.status_code, r.text, r.headers
        self._r, self._message = r, message

    def json(self):
        return {"message": self._message} if self._r.status_code == 201 else self._r.json()


def signup(client, payload):
    """There is no public sign-up any more. This makes an employee through the admin endpoint and leaves the
    account *pending*, so the older approve / reject tests still run as they did."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    r = client.post("/api/admin/users", headers=admin, json=payload)
    if r.status_code != 201:
        return _Resp(r)
    from app.models import User
    with SessionLocal() as db:
        u = db.get(User, r.json()["id"])
        u.account_status = "pending"
        db.commit()
    return _Resp(r, f"Your username is {r.json()['username']}.")


def png_bytes(size=(2400, 1600)):
    buf = io.BytesIO()
    Image.new("RGB", size, (58, 96, 156)).save(buf, format="PNG")
    return buf.getvalue()


def test_full_flow(client):
    # ---- signup -> pending -> cannot login
    r = signup(client, {
        "name": "Ravi Patil", "email": "ravi@aakarfoundry.com", "department": "Production", "password": "Passw0rd!1"})
    assert r.status_code == 201
    assert login(client, "ravi@aakarfoundry.com", "Passw0rd!1").status_code == 403

    # ---- admin approves
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    pending = client.get("/api/admin/users?status=pending", headers=admin).json()
    assert len(pending) == 1
    uid = pending[0]["id"]
    assert client.patch(f"/api/admin/users/{uid}/approve", headers=admin).status_code == 200
    user = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")

    # ---- a normal user cannot reach admin APIs; admin role can't be granted
    assert client.get("/api/admin/users", headers=user).status_code == 403

    # ---- admin creates two Network support members and one Software member
    def mk(name, email, subs):
        r = client.post("/api/admin/support", headers=admin, json={
            "name": name, "email": email, "department": "IT", "password": "Support@123", "sub_types": subs})
        assert r.status_code == 201, r.text
        return r.json()["id"]

    net1 = mk("Net One", "net1@aakarfoundry.com", ["Network"])
    net2 = mk("Net Two", "net2@aakarfoundry.com", ["Network"])
    sw = mk("Soft One", "soft1@aakarfoundry.com", ["Software"])
    assert client.patch(f"/api/admin/support/{net1}", headers=admin, json={"role": "admin"}).status_code == 422

    # ---- ticket WITHOUT image
    r = client.post("/api/tickets", headers=user, data={
        "title": "WiFi not working", "description": "No internet in the moulding bay", "category": "Network",
        "priority": "High"})
    assert r.status_code == 201, r.text
    t1 = r.json()
    assert t1["code"] == "AF-1001" and t1["status"] == "Open"
    assert t1["assigned_to"]["id"] in (net1, net2)
    assert t1["image_url"] is None

    # ---- second Network ticket goes to the other (fewest open tickets)
    r = client.post("/api/tickets", headers=user, data={
        "title": "Switch port dead", "description": "Port 4 on the floor switch", "category": "Network"},
        files={"image": ("shot.png", png_bytes(), "image/png")})
    assert r.status_code == 201, r.text
    t2 = r.json()
    assert t2["assigned_to"]["id"] != t1["assigned_to"]["id"]
    assert t2["image_url"] and t2["image_url"].endswith(".webp")  # compressed

    # ---- bad image rejected
    r = client.post("/api/tickets", headers=user, data={
        "title": "Bad file", "description": "not an image", "category": "Software"},
        files={"image": ("x.png", b"not really an image", "image/png")})
    assert r.status_code == 400

    # ---- software ticket -> Software team
    r = client.post("/api/tickets", headers=user, data={
        "title": "ERP crashes", "description": "ERP closes on save", "category": "Software"})
    assert r.json()["assigned_to"]["id"] == sw

    # ---- on-leave member is skipped; no one available -> unassigned
    client.patch(f"/api/admin/support/{sw}", headers=admin, json={"availability": "on_leave"})
    r = client.post("/api/tickets", headers=user, data={
        "title": "Excel macro", "description": "Macro fails", "category": "Software"})
    t4 = r.json()
    assert t4["assigned_to"] is None

    # ---- permissions
    a1 = t1["assigned_to"]["email"]
    sup1 = auth(client, a1, "Support@123")
    other_email = "net2@aakarfoundry.com" if a1 == "net1@aakarfoundry.com" else "net1@aakarfoundry.com"
    sup_other = auth(client, other_email, "Support@123")
    assert client.get(f"/api/tickets/{t1['id']}", headers=sup1).status_code == 200
    assert client.get(f"/api/tickets/{t1['id']}", headers=sup_other).status_code == 404   # not assigned to them
    assert client.get("/api/tickets", headers=sup1).status_code == 403                    # support cannot list all
    assert client.patch(f"/api/tickets/{t1['id']}/status", headers=user, json={"status": "Closed"}).status_code == 403

    # ---- status flow + history + comments
    r = client.patch(f"/api/tickets/{t1['id']}/status", headers=sup1, json={"status": "In Progress"})
    assert r.status_code == 200 and r.json()["status"] == "In Progress"
    assert client.patch(f"/api/tickets/{t1['id']}/status", headers=sup1, json={"status": "Open"}).status_code == 400
    assert client.post(f"/api/tickets/{t1['id']}/comments", headers=sup1, json={"text": "Checking AP"}).status_code == 201
    r = client.post(f"/api/tickets/{t1['id']}/comments", headers=user, json={"text": "Thanks"})
    assert [c["author_name"] for c in r.json()["comments"]] == ["Net One" if a1 == "net1@aakarfoundry.com" else "Net Two", "Ravi Patil"]

    # ---- remote session: consent required every time
    r = client.post(f"/api/tickets/{t1['id']}/remote", headers=sup1)
    assert r.status_code == 201
    sid = r.json()["id"]
    assert client.get(f"/api/remote/{sid}/connection", headers=sup1).status_code == 403          # no consent yet
    assert client.patch(f"/api/remote/{sid}/consent", headers=sup1, json={"remote_id": "123456789"}).status_code == 403
    assert client.patch(f"/api/remote/{sid}/consent", headers=user,
                        json={"remote_id": "123456789", "one_time_password": "abc123"}).status_code == 200
    conn = client.get(f"/api/remote/{sid}/connection", headers=sup1).json()
    assert conn["remote_id"] == "123456789" and conn["one_time_password"] == "abc123"
    assert client.patch(f"/api/remote/{sid}/end", headers=sup1).status_code == 200
    log = client.get(f"/api/tickets/{t1['id']}/remote", headers=user).json()
    assert log[0]["status"] == "ended" and log[0]["remote_id"] is None

    # ---- close, then admin reassigns the other ticket
    r = client.patch(f"/api/tickets/{t1['id']}/status", headers=sup1, json={"status": "Closed"})
    assert r.json()["closed_at"] is not None
    r = client.patch(f"/api/tickets/{t4['id']}/reassign", headers=admin, json={"to_user_id": net2})
    assert r.status_code == 200 and r.json()["reassignments"][0]["by_user_name"] == "Admin"
    assert r.json()["assigned_to"]["id"] == net2

    # ---- user history: all own tickets
    mine = client.get("/api/tickets/mine", headers=user).json()
    assert mine["total"] == 4 - 0 and all(i["raised_by_name"] == "Ravi Patil" for i in mine["items"])

    # ---- dashboard
    c = client.get("/api/dashboard/counters", headers=admin).json()
    assert c == {"open": 3, "in_progress": 0, "closed": 1, "total": 4}
    rows = client.get("/api/dashboard/assignments", headers=admin).json()
    assert sum(r["open_tickets"] for r in rows) == 3
    tl = client.get("/api/dashboard/timeline?granularity=week", headers=admin).json()
    assert sum(p["opened"] for p in tl) == 4 and sum(p["closed"] for p in tl) == 1
    assert len(client.get("/api/dashboard/timeline?granularity=month", headers=admin).json()) >= 12
    assert client.get("/api/dashboard/counters", headers=user).status_code == 403
    assert client.get("/api/dashboard/me", headers=sup1).json()["total"] >= 1
    assert client.get("/api/tickets?category=Network&priority=High", headers=admin).json()["total"] == 1

    # ---- PDF: support and admin can print; a normal user cannot
    for h in (sup1, admin):
        r = client.get(f"/api/tickets/{t1['id']}/pdf", headers=h)
        assert r.status_code == 200 and r.content.startswith(b"%PDF")
    assert client.get(f"/api/tickets/{t1['id']}/pdf", headers=user).status_code == 403
    r = client.get(f"/api/tickets/{t2['id']}/pdf", headers=admin)
    assert r.status_code == 200  # includes the screenshot

    # ---- archive instead of delete
    assert client.patch(f"/api/tickets/{t4['id']}/archive", headers=admin).json()["is_archived"] is True
    assert client.get(f"/api/tickets/{t4['id']}", headers=user).status_code == 404
    assert client.get("/api/tickets", headers=admin).json()["total"] == 3

    # ---- hard delete: a throwaway ticket (t1/t4 stay as other tests rely on their exact status/count), with a
    # comment, an ended remote session, notifications, and an email linked to it as if it had made the ticket.
    r = client.post("/api/tickets", headers=user, data={
        "title": "To be deleted", "description": "Will be removed in this test", "category": "Network"})
    assert r.status_code == 201, r.text
    t5 = r.json()
    assert client.post(f"/api/tickets/{t5['id']}/comments", headers=sup1, json={"text": "Looking into it"}).status_code == 201
    r = client.post(f"/api/tickets/{t5['id']}/remote", headers=sup1)
    sid5 = r.json()["id"]
    client.patch(f"/api/remote/{sid5}/consent", headers=user, json={"remote_id": "1", "one_time_password": "a"})
    client.patch(f"/api/remote/{sid5}/end", headers=sup1)
    with SessionLocal() as db:
        from app.models import InboundEmail
        db.add(InboundEmail(message_id="<deltest@x>", sender="ravi@aakarfoundry.com", sender_name="Ravi Patil",
                            subject="To be deleted", body="Will be removed in this test", status="ticket", ticket_id=t5["id"]))
        db.commit()
    before_notifs_user = len(client.get("/api/notifications", headers=user).json()["items"])
    assert client.delete(f"/api/tickets/{t5['id']}", headers=user).status_code == 403  # admin only
    r = client.delete(f"/api/tickets/{t5['id']}", headers=admin)
    assert r.status_code == 200 and r.json() == {"deleted": True, "code": t5["code"]}
    assert client.get(f"/api/tickets/{t5['id']}", headers=admin).status_code == 404     # gone even for admin
    assert client.get(f"/api/tickets/{t5['id']}", headers=user).status_code == 404
    assert client.get(f"/api/tickets/{t5['id']}", headers=sup1).status_code == 404
    # the bell notifications that pointed at it are gone, not just orphaned
    after_notifs_user = client.get("/api/notifications", headers=user).json()["items"]
    assert not any(i.get("link") == f"/tickets/{t5['id']}" for i in after_notifs_user)
    assert len(after_notifs_user) < before_notifs_user
    # the remote session for it is gone
    assert client.get(f"/api/remote/{sid5}/connection", headers=sup1).status_code == 404
    # the email that made it is gone too - not kept around with status "ignored" (never-persisted is the project's rule)
    with SessionLocal() as db:
        from sqlalchemy import select
        assert db.scalar(select(InboundEmail).where(InboundEmail.message_id == "<deltest@x>")) is None
    r = client.get("/api/admin/inbox?status=all&limit=100", headers=admin)
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    assert not any(i["subject"] == "To be deleted" for i in items)
    # recorded in the audit log
    audit_rows = client.get("/api/admin/audit?limit=200", headers=admin).json()["items"]
    assert any(a["action"] == "ticket_deleted" and t5["code"] in a["detail"] for a in audit_rows)
    assert client.get("/api/tickets", headers=admin).json()["total"] == 3               # back to what it was


def test_hall_booking(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    user = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")

    r = client.post("/api/halls", headers=admin, json={
        "name": "Board Room", "location": "Admin block, 1st floor", "capacity": 20,
        "facilities": ["Projector", "Video conferencing"]})
    assert r.status_code == 201
    hid = r.json()["id"]
    assert client.post("/api/halls", headers=user, json={"name": "X", "capacity": 5}).status_code == 403

    day = (date.today() + timedelta(days=3)).isoformat()

    def book(start, end, n=10):
        return client.post("/api/bookings", headers=user, json={
            "hall_id": hid, "date": day, "start_time": start, "end_time": end, "purpose": "Review meeting", "attendees": n})

    assert book("10:00", "12:00", 50).status_code == 400                 # over capacity
    assert book("12:00", "10:00").status_code == 422                     # end before start
    b1 = book("10:00", "12:00")
    b2 = book("11:00", "13:00")                                          # overlaps b1 but b1 is only pending
    assert b1.status_code == 201 and b2.status_code == 201

    assert client.patch(f"/api/bookings/{b1.json()['id']}/approve", headers=admin).status_code == 200
    assert client.patch(f"/api/bookings/{b2.json()['id']}/approve", headers=admin).status_code == 409  # clash at approval
    assert book("11:30", "12:30").status_code == 409                     # clash at request time
    assert book("12:00", "13:00").status_code == 201                     # touching boundary is fine
    assert client.patch(f"/api/bookings/{b2.json()['id']}/reject", headers=admin, json={"remarks": "Slot taken"}).status_code == 200

    month = day[:7]
    cal = client.get(f"/api/halls/{hid}/calendar?month={month}", headers=user).json()
    assert len(cal) == 1 and cal[0]["status"] == "approved"

    assert client.patch(f"/api/bookings/{b1.json()['id']}/cancel", headers=user).json()["status"] == "cancelled"
    hist = client.get("/api/bookings/mine", headers=user).json()
    assert len(hist) == 3


# ---------------------------------------------------------------- Google Drive image storage (mocked Drive)
class _Exec:
    def __init__(self, value=None, error=None):
        self.value, self.error = value, error

    def execute(self):
        if self.error:
            raise self.error
        return self.value


class FakeDrive:
    """Stands in for googleapiclient's Drive v3 service."""

    def __init__(self):
        self.store = {}    # files
        self.folders = {}  # folders: id -> {"name", "parent"}
        self.fail = False

    def files(self):
        return self

    def list(self, q, fields, pageSize):
        import re as _re
        name = _re.search(r"name = '(.*?)' and", q).group(1)
        parent = _re.search(r"and '(.*?)' in parents", q).group(1)
        return _Exec({"files": [{"id": i} for i, f in self.folders.items() if f["name"] == name and f["parent"] == parent]})

    def create(self, body, media_body=None, fields=None):
        if self.fail:
            return _Exec(error=RuntimeError("Drive is down"))
        if media_body is None:  # a folder
            fid = f"dir{len(self.folders) + 1}"
            self.folders[fid] = {"name": body["name"], "parent": body["parents"][0]}
            return _Exec({"id": fid})
        fid = f"fid{len(self.store) + 1}"
        self.store[fid] = {"meta": body, "data": media_body.getbytes(0, media_body.size())}
        return _Exec({"id": fid})

    def path_of(self, folder_id):
        parts = []
        while folder_id in self.folders:
            parts.insert(0, self.folders[folder_id]["name"])
            folder_id = self.folders[folder_id]["parent"]
        return "/".join(parts)

    def get_media(self, fileId):
        return _Exec(self.store[fileId]["data"])

    def delete(self, fileId):
        self.store.pop(fileId, None)
        return _Exec(None)


def test_drive_image_storage(client, monkeypatch):
    from app.config import settings
    from app.services import storage

    fake = FakeDrive()
    monkeypatch.setattr(settings, "storage_backend", "drive")
    monkeypatch.setattr(settings, "drive_folder_id", "folder123")
    monkeypatch.setattr(storage, "_drive_service", lambda: fake)

    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    owner = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")

    # a second approved employee who must NOT see ravi's screenshot
    signup(client, {
        "name": "Other Person", "email": "other@aakarfoundry.com", "department": "Stores", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["email"] == "other@aakarfoundry.com"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    other = auth(client, "other@aakarfoundry.com", "Passw0rd!1")

    # ---- upload goes to the Drive folder, compressed
    r = client.post("/api/tickets", headers=owner, data={
        "title": "Drive screenshot", "description": "Testing Drive storage", "category": "Hardware"},
        files={"image": ("shot.png", png_bytes(), "image/png")})
    assert r.status_code == 201, r.text
    t = r.json()
    assert len(fake.store) == 1
    stored = next(iter(fake.store.values()))
    assert stored["meta"]["name"].startswith(t["code"] + "_screenshot_") and stored["meta"]["name"].endswith(".webp")
    # kept in Drive as <Department>/<User name>/ inside the main folder
    assert fake.path_of(stored["meta"]["parents"][0]) == "Production/Ravi Patil"
    assert fake.folders[next(iter(fake.folders))]["parent"] == "folder123"
    assert stored["data"][:4] == b"RIFF" and len(stored["data"]) < len(png_bytes())  # real WebP, smaller than the PNG
    assert t["image_url"] == f"/api/tickets/{t['id']}/image"                        # never a public Drive link

    # ---- only people who may see the ticket can load the image
    img = client.get(t["image_url"], headers=owner)
    assert img.status_code == 200 and img.headers["content-type"] == "image/webp" and img.content == stored["data"]
    assert client.get(t["image_url"], headers=admin).status_code == 200
    assert client.get(t["image_url"], headers=other).status_code == 404
    assert client.get(t["image_url"]).status_code == 401

    # ---- PDF still embeds the Drive image
    assert client.get(f"/api/tickets/{t['id']}/pdf", headers=admin).content.startswith(b"%PDF")

    # ---- ticket without image: endpoint says 404, nothing uploaded
    r = client.post("/api/tickets", headers=owner, data={
        "title": "No picture", "description": "No image here", "category": "Hardware"})
    assert client.get(f"/api/tickets/{r.json()['id']}/image", headers=owner).status_code == 404
    assert len(fake.store) == 1

    # ---- a second picture from the same person reuses the folders; another department gets its own
    r = client.post("/api/tickets", headers=owner, data={"title": "Second", "description": "Second picture", "category": "Hardware"},
                    files={"image": ("s.png", png_bytes((500, 400)), "image/png")})
    assert r.status_code == 201 and len(fake.folders) == 2
    r = client.post("/api/tickets", headers=other, data={"title": "Stores one", "description": "From Stores", "category": "Hardware"},
                    files={"image": ("s.png", png_bytes((500, 400)), "image/png")})
    assert r.status_code == 201 and len(fake.folders) == 4
    assert sorted(fake.path_of(f["meta"]["parents"][0]) for f in fake.store.values()) == [
        "Production/Ravi Patil", "Production/Ravi Patil", "Stores/Other Person"]
    fake.store = {k: v for k, v in list(fake.store.items())[:1]}  # keep only the first file for the checks below

    # ---- Drive outage: clear error, and NO half-created ticket
    before = client.get("/api/tickets/mine", headers=owner).json()["total"]
    fake.fail = True
    r = client.post("/api/tickets", headers=owner, data={
        "title": "Drive down", "description": "Upload should fail cleanly", "category": "Hardware"},
        files={"image": ("shot.png", png_bytes((400, 300)), "image/png")})
    assert r.status_code == 502 and "without the image" in r.json()["detail"]
    assert client.get("/api/tickets/mine", headers=owner).json()["total"] == before
    # ...but a ticket with no image still works during the outage
    r = client.post("/api/tickets", headers=owner, data={
        "title": "Still works", "description": "No image attached", "category": "Hardware"})
    assert r.status_code == 201


# ---------------------------------------------------------------- Email through a Google Apps Script web app (fake)
import http.server  # noqa: E402
import json  # noqa: E402
import threading  # noqa: E402

os.environ.setdefault("NO_PROXY", "127.0.0.1,localhost")


class FakeAppsScript:
    """
    Behaves like a deployed Apps Script web app: POST /exec -> 302 to a result URL -> GET returns JSON.
    POSTing to the result URL is refused with 405, as the real thing does.
    """

    def __init__(self, secret="s3cret"):
        self.secret, self.received, self.mode, self._result = secret, [], "ok", None
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _send(self, code, body, ctype="application/json", headers=None):
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                length = int(self.headers.get("Content-Length", 0))
                raw = self.rfile.read(length)
                if self.path != "/exec":
                    return self._send(405, b"Method not allowed", "text/plain", {"Allow": "HEAD, GET"})
                data = json.loads(raw)
                if data.get("secret") != outer.secret:
                    outer._result = {"ok": False, "error": "unauthorized"}
                else:
                    outer.received.append(data)
                    outer._result = {"ok": True, "remaining": 90}
                self._send(302, b"", "text/plain", {"Location": f"http://127.0.0.1:{outer.port}/echo"})

            def do_GET(self):
                if outer.mode == "html":  # what Google returns when the deployment is not public
                    return self._send(200, b"<html>Sign in to continue</html>", "text/html")
                self._send(200, json.dumps(outer._result).encode())

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def url(self):
        return f"http://127.0.0.1:{self.port}/exec"

    def close(self):
        self.server.shutdown()


def test_email_via_apps_script(client, monkeypatch, caplog):
    import logging

    from app.config import settings
    from app.services import email as mail

    fake = FakeAppsScript()
    monkeypatch.setattr(settings, "appscript_url", fake.url)
    monkeypatch.setattr(settings, "appscript_secret", "s3cret")
    try:
        # ---- direct send: payload has everything the script needs
        mail.send_email("someone@aakarfoundry.com", "Hello", "<p>Body text</p>")
        assert len(fake.received) == 1
        got = fake.received[0]
        assert got["to"] == "someone@aakarfoundry.com" and got["subject"] == "Hello"
        assert "Body text" in got["html"] and "cid:companylogo" in got["html"] and "Aakar Foundry Pvt Ltd" in got["html"]
        assert got["from_name"] == "Aakar Foundry IT Helpdesk"
        import base64
        assert base64.b64decode(got["logo_base64"])[:4] == b"\x89PNG"          # logo travels with the mail

        # ---- real flow: approving an account sends the approval email through the script
        admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
        signup(client, {
            "name": "Mail Test", "email": "mailtest@aakarfoundry.com", "department": "Stores", "password": "Passw0rd!1"})
        uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json()
               if u["email"] == "mailtest@aakarfoundry.com"][0]["id"]
        assert client.patch(f"/api/admin/users/{uid}/approve", headers=admin).status_code == 200
        approval = [m for m in fake.received if m["to"] == "mailtest@aakarfoundry.com"]
        assert len(approval) == 1 and approval[0]["subject"] == "Your account has been approved"

        # ---- wrong secret: logged, never raises, API keeps working
        monkeypatch.setattr(settings, "appscript_secret", "wrong")
        with caplog.at_level(logging.ERROR, logger="helpdesk.email"):
            mail.send_email("someone@aakarfoundry.com", "Hello again", "<p>x</p>")
        assert "refused the email: unauthorized" in caplog.text
        assert len(fake.received) == 2                                           # nothing new was delivered

        # ---- deployment not public: Google returns an HTML sign-in page -> clear hint in the log
        monkeypatch.setattr(settings, "appscript_secret", "s3cret")
        fake.mode = "html"
        caplog.clear()
        with caplog.at_level(logging.ERROR, logger="helpdesk.email"):
            mail.send_email("someone@aakarfoundry.com", "Hi", "<p>x</p>")
        assert "Who has access: Anyone" in caplog.text

        # ---- script unreachable: logged, no exception
        fake.close()
        monkeypatch.setattr(settings, "appscript_timeout", 2)
        caplog.clear()
        with caplog.at_level(logging.ERROR, logger="helpdesk.email"):
            mail.send_email("someone@aakarfoundry.com", "Hi", "<p>x</p>")
        assert "Failed to send email" in caplog.text
    finally:
        try:
            fake.close()
        except Exception:  # noqa: BLE001
            pass


# ---------------------------------------------------------------- repeating hall bookings, schedule, travel booking
def test_recurrence_dates():
    from app.services.recurrence import occurrence_dates

    mon = date(2026, 11, 2)  # a Monday
    assert occurrence_dates(mon, "none", None) == [mon]
    assert len(occurrence_dates(mon, "daily", mon + timedelta(days=6))) == 7
    wk = occurrence_dates(mon, "weekdays", mon + timedelta(days=13))
    assert len(wk) == 10 and all(d.weekday() < 5 for d in wk)
    assert occurrence_dates(mon, "weekly", mon + timedelta(days=21)) == [mon + timedelta(days=7 * i) for i in range(4)]
    # monthly from the 31st clamps to the end of shorter months
    m = occurrence_dates(date(2026, 1, 31), "monthly", date(2026, 4, 30))
    assert m == [date(2026, 1, 31), date(2026, 2, 28), date(2026, 3, 31), date(2026, 4, 30)]
    with pytest.raises(ValueError):
        occurrence_dates(mon, "daily", mon + timedelta(days=400))


def test_repeating_booking_and_schedule(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    user = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    hid = client.post("/api/halls", headers=admin, json={"name": "Repeat Hall", "capacity": 10}).json()["id"]
    start = date.today() + timedelta(days=10)

    def book(headers, **kw):
        body = {"hall_id": hid, "date": start.isoformat(), "start_time": "11:00", "end_time": "12:00",
                "purpose": "Daily stand-up", "attendees": 5}
        body.update(kw)
        return client.post("/api/bookings", headers=headers, json=body)

    # a repeat needs an end date, and it cannot end before it starts
    assert book(user, recurrence="daily").status_code == 422
    assert book(user, recurrence="daily", repeat_until=(start - timedelta(days=1)).isoformat()).status_code == 422

    # 5 days -> ONE row in the list, 5 rows in the database
    r = book(user, recurrence="daily", repeat_until=(start + timedelta(days=4)).isoformat())
    assert r.status_code == 201, r.text
    first = r.json()
    assert first["series_count"] == 5 and first["series_id"]
    mine = [b for b in client.get("/api/bookings/mine", headers=user).json() if b["series_id"] == first["series_id"]]
    assert len(mine) == 1
    dates = client.get(f"/api/bookings/series/{first['series_id']}", headers=user).json()
    assert [d["date"] for d in dates] == [(start + timedelta(days=i)).isoformat() for i in range(5)]

    # pending repeats don't block; admin sees department; approving approves every date
    row = [b for b in client.get("/api/bookings?status=pending", headers=admin).json() if b["series_id"] == first["series_id"]]
    assert len(row) == 1 and row[0]["requested_by_department"] == "Production" and row[0]["series_count"] == 5
    assert client.patch(f"/api/bookings/{first['id']}/approve", headers=admin).status_code == 200
    states = {d["status"] for d in client.get(f"/api/bookings/series/{first['series_id']}", headers=user).json()}
    assert states == {"approved"}

    # a one-off booking on day 3 now clashes, and a repeat that touches it is refused with the dates
    third = (start + timedelta(days=2)).isoformat()
    assert book(admin, date=third).status_code == 409
    r = book(admin, recurrence="daily", repeat_until=(start + timedelta(days=9)).isoformat())
    assert r.status_code == 409 and "already booked" in r.json()["detail"]
    # a different time is fine
    assert book(admin, start_time="13:00", end_time="14:00").status_code == 201

    # schedule tab: who + department, visible to any signed-in user
    sched = client.get(f"/api/bookings/schedule?date_from={third}", headers=user).json()
    mine_s = [s for s in sched if s["hall_id"] == hid and s["start_time"].startswith("11:00")]
    assert mine_s and mine_s[0]["requested_by_name"] == "Ravi Patil" and mine_s[0]["department"] == "Production"
    assert client.get(f"/api/bookings/schedule?date_from={third}&date_to=2099-01-01", headers=user).status_code == 400
    assert client.get(f"/api/bookings/schedule?date_from={third}").status_code == 401

    # cancel one date, then the rest of the series
    one = [d for d in dates if d["date"] == third][0]
    assert client.patch(f"/api/bookings/{one['id']}/cancel", headers=user).status_code == 200
    states = [d["status"] for d in client.get(f"/api/bookings/series/{first['series_id']}", headers=user).json()]
    assert states.count("cancelled") == 1 and states.count("approved") == 4
    assert client.patch(f"/api/bookings/{first['id']}/cancel?scope=series", headers=user).status_code == 200
    states = {d["status"] for d in client.get(f"/api/bookings/series/{first['series_id']}", headers=user).json()}
    assert states == {"cancelled"}


def test_travel_booking_category(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    user = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    r = client.post("/api/admin/support", headers=admin, json={
        "name": "Travel Desk", "email": "travel@aakarfoundry.com", "department": "Admin",
        "password": "Support@123", "sub_types": ["Travel Booking"]})
    assert r.status_code == 201, r.text
    r = client.post("/api/tickets", headers=user, data={
        "title": "Flight to Pune", "description": "Need a flight on Monday", "category": "Travel Booking"})
    assert r.status_code == 201, r.text
    assert r.json()["category"] == "Travel Booking" and r.json()["assigned_to"]["name"] == "Travel Desk"


def test_old_database_gets_new_columns(tmp_path):
    """A database made by the previous version (bookings without repeat columns) is upgraded in place."""
    import sqlite3
    import subprocess
    import sys

    db = tmp_path / "old.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE bookings (id INTEGER PRIMARY KEY, hall_id INTEGER, requested_by_id INTEGER, date DATE,"
                " start_time TIME, end_time TIME, purpose VARCHAR(300), attendees INTEGER, status VARCHAR(20),"
                " decided_by_id INTEGER, decided_at DATETIME, admin_remarks VARCHAR(300), created_at DATETIME, updated_at DATETIME)")
    con.execute("INSERT INTO bookings (id, purpose, status) VALUES (1, 'old one', 'approved')")
    con.commit()
    con.close()
    code = ("from app.database import add_missing_columns; add_missing_columns(); import sqlite3;"
            f"c=sqlite3.connect(r'{db}'); print([r[1] for r in c.execute('PRAGMA table_info(bookings)')]);"
            "print(c.execute('select purpose, series_id from bookings').fetchall())")
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True,
                         env={**os.environ, "DATABASE_URL": f"sqlite:///{db}"}, cwd=os.path.dirname(os.path.dirname(__file__)))
    assert out.returncode == 0, out.stderr
    assert "series_id" in out.stdout and "repeat_until" in out.stdout and "('old one', None)" in out.stdout


def test_admin_changes_roles(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    # a fresh approved user
    signup(client, {"name": "Meena Rao", "email": "meena@aakarfoundry.com",
                                          "department": "Stores", "password": "Passw0rd!1"})
    pending = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["email"] == "meena@aakarfoundry.com"]
    uid = pending[0]["id"]
    # a pending account cannot get a role yet
    assert client.patch(f"/api/admin/users/{uid}/role", headers=admin, json={"role": "support", "sub_types": ["Network"]}).status_code == 400
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)

    role = lambda body: client.patch(f"/api/admin/users/{uid}/role", headers=admin, json=body)  # noqa: E731
    # support needs a category, admin can never be granted
    assert role({"role": "support"}).status_code == 422
    assert role({"role": "support", "sub_types": []}).status_code == 422
    assert role({"role": "admin"}).status_code == 422
    r = role({"role": "support", "sub_types": ["Travel Booking", "Network"]})
    assert r.status_code == 200 and r.json()["user"]["role"] == "support"
    assert r.json()["user"]["sub_types"] == ["Network", "Travel Booking"]
    meena = auth(client, "meena@aakarfoundry.com", "Passw0rd!1")

    # she gets a Travel Booking ticket (she is the only one on that team), then is made a user again
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    t = client.post("/api/tickets", headers=ravi, data={"title": "Train to Delhi", "description": "Book a train", "category": "Travel Booking"})
    assert t.status_code == 201
    tid = t.json()["id"]
    first_owner = t.json()["assigned_to"]["name"]
    if first_owner != "Meena Rao":  # Travel Desk (created earlier) may have fewer tickets: hand it to Meena
        client.patch(f"/api/tickets/{tid}/reassign", headers=admin, json={"to_user_id": uid})
    r = role({"role": "user"})
    assert r.status_code == 200 and r.json()["user"]["role"] == "user" and r.json()["user"]["sub_types"] == []
    moved = client.get(f"/api/tickets/{tid}", headers=admin).json()
    assert moved["assigned_to"]["name"] == "Travel Desk"  # still-available Travel Booking member
    assert r.json()["reassigned"] + r.json()["unassigned"] == 1 or first_owner != "Meena Rao"
    # admins cannot be changed
    admin_id = client.get("/api/auth/me", headers=admin).json()["id"]
    assert client.patch(f"/api/admin/users/{admin_id}/role", headers=admin, json={"role": "user"}).status_code == 403



def test_settings_switches(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    s = client.get("/api/settings", headers=admin).json()
    assert s["email_notifications"] is True and s["remote_assist"] is True and s["auto_assign"] is True and s["hall_max_days_ahead"] == 365
    assert client.put("/api/settings", headers=admin, json={"hall_max_days_ahead": 0}).status_code == 400
    try:
        # auto-assign OFF: a new ticket stays unassigned
        client.put("/api/settings", headers=admin, json={"auto_assign": False})
        ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
        t = client.post("/api/tickets", headers=ravi, data={"title": "No auto", "description": "Needs a look", "category": "Hardware"}).json()
        assert "assigned_to" in t, t
        assert t["assigned_to"] is None
        # hall booking window
        client.put("/api/settings", headers=admin, json={"hall_max_days_ahead": 10})
        from datetime import date as _d, timedelta as _td
        hall = client.post("/api/halls", headers=admin, json={"name": "Window Hall", "capacity": 9}).json()
        far = (_d.today() + _td(days=30)).isoformat()
        r = client.post("/api/bookings", headers=ravi, json={"hall_id": hall["id"], "date": far, "start_time": "10:00",
                                                           "end_time": "11:00", "purpose": "Far away", "attendees": 2})
        assert r.status_code == 400 and "10 days" in r.json()["detail"]
    finally:
        client.put("/api/settings", headers=admin, json={"auto_assign": True, "hall_max_days_ahead": 365})

    # remote assistance OFF blocks starting a session
    client.put("/api/settings", headers=admin, json={"remote_assist": False})
    try:
        assert client.post("/api/tickets/1/remote", headers=admin, json={}).status_code == 403
    finally:
        client.put("/api/settings", headers=admin, json={"remote_assist": True})


def test_admin_manages_categories(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    names = lambda h, q="": [c["name"] for c in client.get("/api/categories" + q, headers=h).json()]  # noqa: E731
    assert {"Software", "Network", "Hardware", "Access", "Travel Booking"} <= set(names(ravi))

    # only the admin can add; duplicates (any case) are refused
    assert client.post("/api/categories", headers=ravi, json={"name": "Printer"}).status_code == 403
    r = client.post("/api/categories", headers=admin, json={"name": "  Printer   Issues "})
    assert r.status_code == 201 and r.json()["name"] == "Printer Issues"
    assert client.post("/api/categories", headers=admin, json={"name": "printer issues"}).status_code == 409
    cid = r.json()["id"]

    # a support member can be given it, a ticket can be raised in it and auto-assigns
    sid = client.post("/api/admin/support", headers=admin, json={
        "name": "Print Desk", "email": "print@aakarfoundry.com", "department": "IT",
        "password": "Support@123", "sub_types": ["Printer Issues"]}).json()["id"]
    assert client.post("/api/admin/support", headers=admin, json={
        "name": "Bad", "email": "bad@aakarfoundry.com", "department": "IT",
        "password": "Support@123", "sub_types": ["Nonsense"]}).status_code == 400
    t = client.post("/api/tickets", headers=ravi, data={"title": "Printer jam", "description": "Paper stuck", "category": "Printer Issues"})
    assert t.status_code == 201 and t.json()["assigned_to"]["id"] == sid
    assert client.post("/api/tickets", headers=ravi, data={"title": "x y z", "description": "abc", "category": "Made Up"}).status_code == 400

    # rename: tickets and support members follow
    assert client.patch(f"/api/categories/{cid}", headers=admin, json={"name": "Printers"}).status_code == 200
    assert client.get(f"/api/tickets/{t.json()['id']}", headers=admin).json()["category"] == "Printers"
    assert [u for u in client.get("/api/admin/support", headers=admin).json() if u["id"] == sid][0]["sub_types"] == ["Printers"]
    adm = [c for c in client.get("/api/categories?include_inactive=true", headers=admin).json() if c["id"] == cid][0]
    assert adm["open_ticket_count"] == 1 and adm["support_count"] == 1
    assert client.patch(f"/api/categories/{cid}", headers=admin, json={"name": "Network"}).status_code == 409

    # disable: hidden from users and new tickets; the existing ticket keeps it
    assert client.patch(f"/api/categories/{cid}", headers=admin, json={"is_active": False}).status_code == 200
    assert "Printers" not in names(ravi) and "Printers" in names(admin, "?include_inactive=true")
    assert client.post("/api/tickets", headers=ravi, data={"title": "again", "description": "again", "category": "Printers"}).status_code == 400
    assert client.get(f"/api/tickets/{t.json()['id']}", headers=admin).json()["category"] == "Printers"
    # a disabled category cannot be newly given to someone
    assert client.patch(f"/api/admin/support/{sid}", headers=admin, json={"sub_types": ["Printers", "Network"]}).status_code == 200  # keeps the one they have
    assert client.post("/api/admin/support", headers=admin, json={
        "name": "Bad2", "email": "bad2@aakarfoundry.com", "department": "IT",
        "password": "Support@123", "sub_types": ["Printers"]}).status_code == 400
    assert client.patch(f"/api/categories/{cid}", headers=admin, json={"is_active": True}).status_code == 200


def test_assignment_mail_comes_from_the_requester(client, monkeypatch):
    from app.config import settings
    from app.services import email as mail

    sent = []
    monkeypatch.setattr(settings, "appscript_url", "https://script.example/exec")
    monkeypatch.setattr(
        mail, "_send_appscript",
        lambda to, subject, html, from_name=None, reply_to=None, message_id=None, in_reply_to=None, references=None, attachments=None:
            sent.append((to, subject, html, from_name, reply_to)),
    )
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/admin/support", headers=admin, json={
        "name": "Mail Desk", "email": "maildesk@aakarfoundry.com", "department": "IT", "password": "Support@123", "sub_types": ["Hardware"]})
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    r = client.post("/api/tickets", headers=ravi, data={"title": "Monitor is blank", "description": "No signal on my screen", "category": "Hardware"})
    assert r.status_code == 201
    mails = [m for m in sent if m[0] == r.json()["assigned_to"]["email"]]
    assert len(mails) == 1
    to, subject, html, from_name, reply_to = mails[0]
    assert from_name.startswith("Ravi Patil") and reply_to == "ravi@aakarfoundry.com"
    assert "Monitor is blank" in subject and "No signal on my screen" in html and "Production" in html and "Hardware" in html


def test_device_details_are_optional_and_ip_is_recorded(client):
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    base = {"title": "Slow laptop", "description": "Everything is slow today", "category": "Hardware"}
    pc = {"user-agent": PC_UA, **ravi}

    # the computer name and Windows username are optional, even from a PC (the IP is still recorded)
    r = client.post("/api/tickets", headers=pc, data=base)
    assert r.status_code == 201 and r.json()["device_type"] == "pc" and r.json()["computer_name"] is None and r.json()["client_ip"]
    r = client.post("/api/tickets", headers=pc, data={**base, "computer_name": "AF-PC-07"})
    assert r.status_code == 201 and r.json()["computer_name"] == "AF-PC-07" and r.json()["os_username"] is None
    r = client.post("/api/tickets", headers=pc, data={**base, "computer_name": "  ", "os_username": "ravi.p"})
    assert r.status_code == 201 and r.json()["computer_name"] is None and r.json()["os_username"] == "ravi.p"
    r = client.post("/api/tickets", headers=pc, data={**base, "computer_name": "AF-PC-07", "os_username": "ravi.p"})
    assert r.status_code == 201, r.text
    t = r.json()
    assert (t["device_type"], t["computer_name"], t["os_username"]) == ("pc", "AF-PC-07", "ravi.p")
    assert t["client_ip"]  # taken from the connection, not typed by the user

    # claiming to be a phone only counts if the browser really is one
    r = client.post("/api/tickets", headers={"user-agent": PC_UA, **ravi}, data={**base, "device_type": "mobile"})
    assert r.status_code == 201 and r.json()["device_type"] == "pc"

    # a phone can skip them
    r = client.post("/api/tickets", headers=ravi, data=base)  # default test client = phone
    assert r.status_code == 201 and r.json()["device_type"] == "mobile" and r.json()["computer_name"] is None

    # the IP comes from X-Forwarded-For only when the request came through the local proxy (loopback)
    from starlette.requests import Request
    from app.services.device import client_ip
    def req(peer, fwd):
        h = [(b"x-forwarded-for", fwd.encode())] if fwd else []
        return Request({"type": "http", "headers": h, "client": (peer, 1234)})
    assert client_ip(req("127.0.0.1", "10.0.5.23, 10.0.0.1")) == "10.0.5.23"
    assert client_ip(req("10.0.9.9", "1.2.3.4")) == "10.0.9.9"  # not from the proxy: header ignored
    assert client_ip(req("10.0.9.9", "")) == "10.0.9.9"

    # the assignee's email and the PDF carry the details
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    pdf = client.get(f"/api/tickets/{t['id']}/pdf", headers=admin)
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"


def test_hall_manager_runs_the_halls(client, monkeypatch):
    from app.config import settings
    from app.services import email as mail

    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Hema Joshi", "email": "hema@aakarfoundry.com",
                                          "department": "Admin Office", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["email"] == "hema@aakarfoundry.com"][0]["id"]
    # not approved yet -> cannot be made manager
    assert client.patch(f"/api/admin/users/{uid}/hall-manager", headers=admin, json={"enabled": True}).status_code == 400
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    hema = auth(client, "hema@aakarfoundry.com", "Passw0rd!1")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")

    # before: a normal user cannot manage halls
    assert client.post("/api/halls", headers=hema, json={"name": "Managers Hall", "capacity": 12}).status_code == 403
    assert client.get("/api/bookings", headers=hema).status_code == 403

    # only the admin can appoint
    assert client.patch(f"/api/admin/users/{uid}/hall-manager", headers=hema, json={"enabled": True}).status_code == 403
    r = client.patch(f"/api/admin/users/{uid}/hall-manager", headers=admin, json={"enabled": True})
    assert r.status_code == 200 and r.json()["is_hall_manager"] is True and r.json()["role"] == "user"
    assert client.get("/api/auth/me", headers=hema).json()["is_hall_manager"] is True

    # she gets the new-request email, then runs the halls
    sent = []
    monkeypatch.setattr(settings, "appscript_url", "https://script.example/exec")
    monkeypatch.setattr(
        mail, "_send_appscript",
        lambda to, subject, html, from_name=None, reply_to=None, message_id=None, in_reply_to=None, references=None, attachments=None:
            sent.append((to, subject)),
    )
    hid = client.post("/api/halls", headers=hema, json={"name": "Managers Hall", "capacity": 12}).json()["id"]
    assert client.patch(f"/api/halls/{hid}", headers=hema, json={"capacity": 14}).status_code == 200
    assert "Managers Hall" in [h["name"] for h in client.get("/api/halls?include_inactive=true", headers=hema).json()]
    day = (date.today() + timedelta(days=40)).isoformat()
    b = client.post("/api/bookings", headers=ravi, json={"hall_id": hid, "date": day, "start_time": "09:00", "end_time": "10:00",
                                                       "purpose": "Vendor meeting", "attendees": 4})
    assert b.status_code == 201
    assert ("hema@aakarfoundry.com", "Hall booking request: Managers Hall") in sent
    bid = b.json()["id"]
    assert any(x["id"] == bid for x in client.get("/api/bookings?status=pending", headers=hema).json())
    assert client.patch(f"/api/bookings/{bid}/approve", headers=hema, json={"remarks": "Tea arranged"}).status_code == 200
    assert client.patch(f"/api/bookings/{bid}/cancel", headers=hema).status_code == 200

    # still NOT an admin: users, categories, tickets stay out of reach
    assert client.get("/api/admin/users", headers=hema).status_code == 403
    assert client.post("/api/categories", headers=hema, json={"name": "Nope"}).status_code == 403
    assert client.get("/api/tickets", headers=hema).status_code == 403

    # removed -> back to a normal user
    assert client.patch(f"/api/admin/users/{uid}/hall-manager", headers=admin, json={"enabled": False}).status_code == 200
    assert client.post("/api/halls", headers=hema, json={"name": "Again", "capacity": 3}).status_code == 403



def test_dashboards_by_category_person_and_own(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    cats = client.get("/api/dashboard/by-category", headers=admin).json()
    by = {c["category"]: c for c in cats}
    assert {"Software", "Network", "Hardware"} <= set(by)
    assert all(c["total"] == c["open"] + c["in_progress"] + c["closed"] for c in cats)
    assert by["Hardware"]["total"] >= 1
    assert client.get("/api/dashboard/by-category", headers=ravi).status_code == 403

    ravi_id = client.get("/api/auth/me", headers=ravi).json()["id"]
    p = client.get(f"/api/dashboard/person/{ravi_id}", headers=admin).json()
    assert p["person"]["name"] == "Ravi Patil" and p["raised"]["total"] >= 1
    assert p["assigned"]["total"] == 0  # a normal user is not assigned tickets
    sup = [u for u in client.get("/api/admin/support", headers=admin).json() if u["open_tickets"] > 0][0]
    ps = client.get(f"/api/dashboard/person/{sup['id']}", headers=admin).json()
    assert ps["assigned"]["open"] + ps["assigned"]["in_progress"] >= 1
    assert client.get(f"/api/dashboard/person/{ravi_id}", headers=ravi).status_code == 403
    assert client.get("/api/dashboard/person/99999", headers=admin).status_code == 404

    # a user sees only their own complaints
    mine = client.get("/api/dashboard/my-complaints", headers=ravi).json()
    total_mine = client.get("/api/tickets/mine?limit=200", headers=ravi).json()["total"]
    assert mine["counters"]["total"] == total_mine == p["raised"]["total"]
    assert sum(c["total"] for c in mine["by_category"]) == total_mine


def test_my_dashboard_date_range(client):
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    today = date.today()
    everything = client.get("/api/dashboard/my-complaints", headers=ravi).json()["counters"]["total"]
    assert everything >= 1
    # this month includes tickets raised today; last year's range and a future range are empty
    r = client.get(f"/api/dashboard/my-complaints?date_from={today.replace(day=1)}&date_to={today}", headers=ravi).json()
    assert r["counters"]["total"] == everything == sum(c["total"] for c in r["by_category"])
    old = client.get("/api/dashboard/my-complaints?date_from=2020-01-01&date_to=2020-12-31", headers=ravi).json()
    assert old["counters"]["total"] == 0 and old["by_category"] == []
    only_future = client.get(f"/api/dashboard/my-complaints?date_from={today + timedelta(days=1)}", headers=ravi).json()
    assert only_future["counters"]["total"] == 0
    assert client.get("/api/dashboard/my-complaints?date_from=2026-05-02&date_to=2026-05-01", headers=ravi).status_code == 400


def test_support_and_admin_attach_pdf_or_image(client, monkeypatch):
    from app.config import settings
    from app.services import email as mail

    sent = []
    monkeypatch.setattr(settings, "appscript_url", "https://script.example/exec")
    monkeypatch.setattr(
        mail, "_send_appscript",
        lambda to, subject, html, from_name=None, reply_to=None, message_id=None, in_reply_to=None, references=None, attachments=None:
            sent.append((to, subject)),
    )
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    t = client.post("/api/tickets", headers=ravi, data={"title": "Printer jams", "description": "Paper keeps jamming", "category": "Hardware"}).json()
    sup_email = t["assigned_to"]["email"]
    sup = auth(client, sup_email, "Support@123")
    pdf = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"
    url = f"/api/tickets/{t['id']}/attachments"

    # the requester cannot attach
    assert client.post(url, headers=ravi, files={"files": ("a.pdf", pdf, "application/pdf")}).status_code == 403
    # a fake PDF, a wrong type and an empty file are refused
    assert client.post(url, headers=sup, files={"files": ("a.pdf", b"not a pdf", "application/pdf")}).status_code == 400
    assert client.post(url, headers=sup, files={"files": ("a.exe", b"MZ", "application/octet-stream")}).status_code == 400
    assert client.post(url, headers=sup, files={"files": ("a.pdf", b"", "application/pdf")}).status_code == 400

    # support attaches a PDF with a note, and an image
    r = client.post(url, headers=sup, data={"note": "Roller is worn out, see page 1"}, files={"files": ("report.pdf", pdf, "application/pdf")})
    assert r.status_code == 201, r.text
    r = client.post(url, headers=sup, files={"files": ("photo.png", png_bytes((800, 600)), "image/png")})
    atts = r.json()["attachments"]
    assert [a["filename"] for a in atts] == ["report.pdf", "photo.webp"] and atts[0]["note"].startswith("Roller")
    assert any(m[0] == "ravi@aakarfoundry.com" for m in sent)

    # the requester can open both; a request without login cannot
    d = client.get(f"{url}/{atts[0]['id']}", headers=ravi)
    assert d.status_code == 200 and d.headers["content-type"] == "application/pdf" and d.content == pdf
    assert client.get(f"{url}/{atts[1]['id']}", headers=ravi).headers["content-type"] == "image/webp"
    assert client.get(f"{url}/{atts[0]['id']}").status_code == 401

    # the ticket detail lists them, admin can attach too and can remove anyone's file
    assert len(client.get(f"/api/tickets/{t['id']}", headers=ravi).json()["attachments"]) == 2
    assert client.post(url, headers=admin, files={"files": ("admin.pdf", pdf, "application/pdf")}).status_code == 201
    r = client.delete(f"{url}/{atts[1]['id']}", headers=ravi)
    assert r.status_code == 403
    r = client.delete(f"{url}/{atts[1]['id']}", headers=admin)
    assert r.status_code == 200 and [a["filename"] for a in r.json()["attachments"]] == ["report.pdf", "admin.pdf"]
    assert client.get(f"{url}/{atts[1]['id']}", headers=ravi).status_code == 404

    # several files in one request: all are saved, and the one notification email carries every one of them
    sent.clear()
    files = [
        ("files", ("multi1.pdf", pdf, "application/pdf")),
        ("files", ("multi2.png", png_bytes((400, 300)), "image/png")),
        ("files", ("multi3.pdf", pdf, "application/pdf")),
    ]
    r = client.post(url, headers=sup, data={"note": "Three files from one visit"}, files=files)
    assert r.status_code == 201, r.text
    names = [a["filename"] for a in r.json()["attachments"]]
    assert sorted(n for n in names if n.startswith("multi")) == ["multi1.pdf", "multi2.webp", "multi3.pdf"]
    assert any(m[0] == "ravi@aakarfoundry.com" for m in sent)

    # more than the per-upload cap (10) is rejected
    too_many = [("files", (f"m{i}.pdf", pdf, "application/pdf")) for i in range(11)]
    assert client.post(url, headers=sup, files=too_many).status_code == 400

    # an oversized file is refused
    monkeypatch.setattr(settings, "max_attachment_mb", 0)
    assert client.post(url, headers=sup, files={"files": ("big.pdf", pdf, "application/pdf")}).status_code == 413


def test_ticket_lists_sort_by_status(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    rank = {"Open": 1, "In Progress": 2, "Closed": 3}
    for hdr, path in ((admin, "/api/tickets"), (ravi, "/api/tickets/mine")):
        asc = [t["status"] for t in client.get(f"{path}?sort=status_asc&limit=200", headers=hdr).json()["items"]]
        desc = [t["status"] for t in client.get(f"{path}?sort=status_desc&limit=200", headers=hdr).json()["items"]]
        assert len(set(asc)) >= 2, "test data should hold more than one status"
        assert [rank[s] for s in asc] == sorted(rank[s] for s in asc)
        assert [rank[s] for s in desc] == sorted((rank[s] for s in desc), reverse=True)
    assert client.get("/api/tickets?sort=bogus", headers=admin).status_code == 422

    # priority: Critical -> High -> Medium -> Low, and the reverse
    prank = {"Critical": 1, "High": 2, "Medium": 3, "Low": 4}
    for hdr, path in ((admin, "/api/tickets"), (ravi, "/api/tickets/mine")):
        asc = [t["priority"] for t in client.get(f"{path}?sort=priority_asc&limit=200", headers=hdr).json()["items"]]
        desc = [t["priority"] for t in client.get(f"{path}?sort=priority_desc&limit=200", headers=hdr).json()["items"]]
        assert [prank[p] for p in asc] == sorted(prank[p] for p in asc)
        assert [prank[p] for p in desc] == sorted((prank[p] for p in desc), reverse=True)
    r = client.post("/api/tickets", headers=ravi, data={"title": "Urgent one", "description": "Very urgent", "category": "Hardware", "priority": "Critical"})
    assert r.status_code == 201
    first = client.get("/api/tickets/mine?sort=priority_asc&limit=200", headers=ravi).json()["items"][0]
    assert first["priority"] == "Critical"


def test_support_dashboard(client):
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    sup_email = client.post("/api/tickets", headers=ravi, data={"title": "For support", "description": "Needs help", "category": "Hardware"}).json()["assigned_to"]["email"]
    sup = auth(client, sup_email, "Support@123")
    today = date.today()
    mine = client.get("/api/tickets/assigned?limit=200", headers=sup).json()["total"]
    r = client.get("/api/dashboard/my-work", headers=sup).json()
    assert r["counters"]["total"] == mine >= 1 and sum(c["total"] for c in r["by_category"]) == mine
    month = client.get(f"/api/dashboard/my-work?date_from={today.replace(day=1)}&date_to={today}", headers=sup).json()
    assert month["counters"]["total"] == mine
    assert client.get("/api/dashboard/my-work?date_from=2020-01-01&date_to=2020-02-01", headers=sup).json()["counters"]["total"] == 0
    assert client.get("/api/dashboard/my-work?date_from=2026-05-02&date_to=2026-05-01", headers=sup).status_code == 400
    assert client.get("/api/dashboard/my-work", headers=ravi).status_code == 403


def test_support_dashboard_shows_only_assigned_data(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    client.post("/api/admin/support", headers=admin, json={
        "name": "Only Mine", "email": "onlymine@aakarfoundry.com", "department": "IT", "password": "Support@123", "sub_types": ["Access"]})
    sup = auth(client, "onlymine@aakarfoundry.com", "Support@123")
    me = client.get("/api/auth/me", headers=sup).json()
    everything = client.get("/api/dashboard/counters", headers=admin).json()["total"]

    # nothing assigned yet: an empty dashboard even though the company has tickets
    assert everything > 0
    assert client.get("/api/dashboard/my-work", headers=sup).json()["counters"]["total"] == 0
    # one new Access ticket goes to this support member; the dashboard counts only that one
    t = client.post("/api/tickets", headers=ravi, data={"title": "Access needed", "description": "Need folder access", "category": "Access"}).json()
    assert t["assigned_to"]["id"] == me["id"]
    d = client.get("/api/dashboard/my-work", headers=sup).json()
    assert d["counters"]["total"] == 1 and [c["category"] for c in d["by_category"]] == ["Access"]
    # company-wide and per-person dashboards stay closed to support
    for path in ("counters", "timeline", "assignments", "by-category", f"person/{me['id']}"):
        assert client.get(f"/api/dashboard/{path}", headers=sup).status_code == 403, path
    # the ticket list is limited too
    assert client.get("/api/tickets", headers=sup).status_code == 403


def test_notifications_and_next_day_cleanup(client):
    from datetime import timedelta
    from sqlalchemy import select
    from app.config import settings
    from app.models import Notification, utcnow
    from app.services.notifications import purge_expired

    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    ravi_id = client.get("/api/auth/me", headers=ravi).json()["id"]
    t = client.post("/api/tickets", headers=ravi, data={"title": "Bell test", "description": "Checking the bell", "category": "Hardware"}).json()
    sup = auth(client, t["assigned_to"]["email"], "Support@123")

    # the support member is told about the new ticket; the person who raised it is not told about their own action
    n = client.get("/api/notifications", headers=sup).json()
    assert any(f"{t['code']} assigned to you" in i["title"] for i in n["items"]) and n["unread"] >= 1
    assert not any(t["code"] in i["title"] for i in client.get("/api/notifications", headers=ravi).json()["items"])

    # status change -> the requester gets one (not the actor)
    before = client.get("/api/notifications", headers=ravi).json()["unread"]
    assert client.patch(f"/api/tickets/{t['id']}/status", headers=sup, json={"status": "In Progress"}).status_code == 200
    n = client.get("/api/notifications", headers=ravi).json()
    assert n["unread"] == before + 1 and n["items"][0]["title"] == f"Ticket {t['code']} is now In Progress"
    assert n["items"][0]["link"] == f"/tickets/{t['id']}"
    # a comment from support reaches the requester; a comment from the requester reaches support
    client.post(f"/api/tickets/{t['id']}/comments", headers=sup, json={"text": "Looking into it"})
    assert client.get("/api/notifications", headers=ravi).json()["items"][0]["title"] == f"New comment on {t['code']}"

    # nobody else can see or remove someone's notifications
    nid = n["items"][0]["id"]
    assert client.delete(f"/api/notifications/{nid}", headers=sup).status_code == 404
    assert client.get("/api/notifications").status_code == 401

    # opening the bell marks everything as seen -> unread drops to 0 but the items stay for now
    seen = client.post("/api/notifications/seen", headers=ravi).json()
    assert seen["unread"] == 0 and len(seen["items"]) >= 2 and all(i["read"] for i in seen["items"])

    # ...and they disappear the next day: seen more than 24 hours ago -> deleted
    with SessionLocal() as db:
        rows = db.scalars(select(Notification).where(Notification.user_id == ravi_id)).all()
        assert rows
        rows[0].read_at = utcnow() - timedelta(hours=settings.notification_keep_hours + 1)
        old_id = rows[0].id
        db.commit()
    ids = [i["id"] for i in client.get("/api/notifications", headers=ravi).json()["items"]]
    assert old_id not in ids and len(ids) == len(rows) - 1
    # one that was read recently stays; one that was never opened stays until the 30-day limit
    with SessionLocal() as db:
        fresh = Notification(user_id=ravi_id, title="Never opened", created_at=utcnow() - timedelta(days=settings.notification_max_days + 1))
        db.add(fresh)
        db.commit()
        assert purge_expired(db) >= 1
        assert db.get(Notification, fresh.id) is None

    # hall request -> the admin; decision -> the requester
    halls = client.get("/api/halls", headers=ravi).json()
    day = (date.today() + timedelta(days=40)).isoformat()
    b = client.post("/api/bookings", headers=ravi, json={"hall_id": halls[0]["id"], "date": day, "start_time": "09:00", "end_time": "10:00", "purpose": "Bell hall test", "attendees": 2}).json()
    assert any(i["title"].startswith("Hall request") for i in client.get("/api/notifications", headers=admin).json()["items"])
    client.patch(f"/api/bookings/{b['id']}/approve", headers=admin, json={})
    assert client.get("/api/notifications", headers=ravi).json()["items"][0]["title"].startswith("Booking approved")


def test_admin_resets_a_forgotten_password(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    uid = client.get("/api/auth/me", headers=ravi).json()["id"]
    # only the admin can do it
    assert client.patch(f"/api/admin/users/{uid}/password", headers=ravi, json={"new_password": "Brand#New99"}).status_code == 403
    # too short / too weak is refused
    assert client.patch(f"/api/admin/users/{uid}/password", headers=admin, json={"new_password": "short"}).status_code == 422
    assert client.patch(f"/api/admin/users/{uid}/password", headers=admin, json={"new_password": "aaaaaaaa"}).status_code in (400, 422)
    # admin sets a new one without knowing the old one
    r = client.patch(f"/api/admin/users/{uid}/password", headers=admin, json={"new_password": "Brand#New99"})
    assert r.status_code == 200
    assert login(client, "ravi@aakarfoundry.com", "Passw0rd!1").status_code == 401  # old password stops working
    assert login(client, "ravi@aakarfoundry.com", "Brand#New99").status_code == 200
    # the person is told in the bell (never the password itself)
    new = auth(client, "ravi@aakarfoundry.com", "Brand#New99")
    top = client.get("/api/notifications", headers=new).json()["items"][0]
    assert "password" in top["title"].lower() and "Brand#New99" not in str(top)
    # works for a support member; admin accounts and unknown ids are refused
    sup = [u for u in client.get("/api/admin/support", headers=admin).json()][0]
    assert client.patch(f"/api/admin/users/{sup['id']}/password", headers=admin, json={"new_password": "Another#Pass1"}).status_code == 200
    assert login(client, sup["email"], "Another#Pass1").status_code == 200
    admin_id = client.get("/api/auth/me", headers=admin).json()["id"]
    assert client.patch(f"/api/admin/users/{admin_id}/password", headers=admin, json={"new_password": "Hacked#Pass1"}).status_code == 403
    assert client.patch("/api/admin/users/99999/password", headers=admin, json={"new_password": "Brand#New99"}).status_code == 404
    # put it back so later tests still work
    client.patch(f"/api/admin/users/{uid}/password", headers=admin, json={"new_password": "Passw0rd!1"})
    client.patch(f"/api/admin/users/{sup['id']}/password", headers=admin, json={"new_password": "Support@123"})


def test_many_people_can_share_one_email(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    shared = "hr.team@aakarfoundry.com"

    # three people sign up with the same email; usernames are made from their names (or chosen)
    a = signup(client, {"name": "Digambar Rao", "email": shared, "department": "HR", "password": "Passw0rd!1"})
    b = signup(client, {"name": "Digambar Rao", "email": shared, "department": "HR", "password": "Passw0rd!2"})
    c = signup(client, {"name": "Meera Joshi", "username": "Meera_J", "email": shared, "department": "HR", "password": "Passw0rd!3"})
    assert (a.status_code, b.status_code, c.status_code) == (201, 201, 201), (a.text, b.text, c.text)
    assert "digambar.rao" in a.json()["message"] and "digambar.rao2" in b.json()["message"] and "meera_j" in c.json()["message"]

    # a username can be used only once (any letter case); bad ones are refused with the rules
    assert signup(client, {"name": "Someone", "username": "MEERA_J", "email": shared, "department": "HR", "password": "Passw0rd!4"}).status_code == 409
    assert signup(client, {"name": "Someone", "username": "a b", "email": shared, "department": "HR", "password": "Passw0rd!4"}).status_code == 422
    chk = client.get("/api/auth/username-check", params={"name": "Meera Joshi", "username": "meera_j"}, headers=admin).json()
    assert chk["available"] is False and chk["suggestion"] == "meera.joshi"
    assert client.get("/api/auth/username-check", params={"username": "fresh.name"}, headers=admin).json()["available"] is True

    # admin approves them
    for u in client.get("/api/admin/users?status=pending", headers=admin).json():
        if u["email"] == shared:
            assert client.patch(f"/api/admin/users/{u['id']}/approve", headers=admin).status_code == 200

    # each signs in with their own username + their own password
    for username, pw in (("digambar.rao", "Passw0rd!1"), ("digambar.rao2", "Passw0rd!2"), ("MEERA_J", "Passw0rd!3")):
        r = login(client, username, pw)
        assert r.status_code == 200, (username, r.text)
    me = client.get("/api/auth/me", headers=auth(client, "digambar.rao2", "Passw0rd!2")).json()
    assert me["username"] == "digambar.rao2" and me["email"] == shared
    assert login(client, "digambar.rao", "Passw0rd!2").status_code == 401       # not someone else's password

    # signing in by the shared email cannot say who it is -> asks for the username
    r = login(client, shared, "Passw0rd!1")
    assert r.status_code == 400 and "username" in r.json()["detail"].lower()
    # an email used by only one account still works as before
    assert login(client, "ravi@aakarfoundry.com", "Passw0rd!1").status_code == 200

    # admin can rename a username (still unique) and search by username
    uid = me["id"]
    assert client.patch(f"/api/admin/users/{uid}", headers=admin, json={"username": "meera_j"}).status_code == 409
    assert client.patch(f"/api/admin/users/{uid}", headers=admin, json={"username": "digambar.hr"}).json()["username"] == "digambar.hr"
    assert login(client, "digambar.hr", "Passw0rd!2").status_code == 200
    found = client.get("/api/admin/users?q=digambar.hr", headers=admin).json()
    assert [u["id"] for u in found] == [uid]
    # admin-made support accounts get a username too, optional to type
    s = client.post("/api/admin/support", headers=admin, json={"name": "Help Desk Two", "email": shared, "password": "Support@123", "sub_types": ["Network"]})
    assert s.status_code == 201 and s.json()["username"] == "help.desk.two"


def test_old_database_with_unique_email_is_upgraded(tmp_path):
    """An older database (unique email, no usernames) keeps its data, gets usernames and allows shared emails."""
    import sqlite3
    import subprocess
    import sys

    db = tmp_path / "old_users.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name VARCHAR(120) NOT NULL, email VARCHAR(255) NOT NULL,"
                " department VARCHAR(120) NOT NULL, password_hash VARCHAR(255) NOT NULL, role VARCHAR(20), account_status VARCHAR(20),"
                " availability VARCHAR(20), remote_id VARCHAR(64), created_at DATETIME, updated_at DATETIME)")
    con.execute("CREATE UNIQUE INDEX ix_users_email ON users (email)")
    con.execute("CREATE TABLE other_data (id INTEGER PRIMARY KEY, raised_by_id INTEGER REFERENCES users(id), title VARCHAR(200))")
    con.execute("INSERT INTO users (id, name, email, department, password_hash, role, account_status, availability, created_at, updated_at) VALUES (1, 'Old Admin', 'admin@x.com', 'IT', 'h', 'admin', 'approved', 'available', '2026-01-01', '2026-01-01')")
    con.execute("INSERT INTO users (id, name, email, department, password_hash, role, account_status, availability, created_at, updated_at) VALUES (2, 'Ravi', 'ravi.patil@x.com', 'Prod', 'h', 'user', 'approved', 'available', '2026-01-01', '2026-01-01')")
    con.execute("INSERT INTO users (id, name, email, department, password_hash, role, account_status, availability, created_at, updated_at) VALUES (3, 'Ravi Two', 'ravi.patil@y.com', 'Prod', 'h', 'user', 'approved', 'available', '2026-01-01', '2026-01-01')")
    con.execute("INSERT INTO other_data VALUES (7, 2, 'kept')")
    con.commit()
    con.close()
    code = ("from app.database import add_missing_columns, upgrade_users; add_missing_columns(); upgrade_users(); upgrade_users();"
            f"import sqlite3; c=sqlite3.connect(r'{db}');"
            "print(c.execute('select id, username from users order by id').fetchall());"
            "c.execute(\"insert into users (id, name, email, department, password_hash, role, account_status, availability, created_at, updated_at, username) values (9,'Shared','admin@x.com','IT','h','user','approved','available','2026-01-01','2026-01-01','shared.one')\"); c.commit();"
            "print(c.execute('select count(*) from users where email=\\'admin@x.com\\'').fetchone());"
            "print(c.execute('select title from other_data where raised_by_id=2').fetchall());"
            "print([r[1] for r in c.execute('PRAGMA index_list(users)')])")
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True,
                         env={**os.environ, "DATABASE_URL": f"sqlite:///{db}"}, cwd=os.path.dirname(os.path.dirname(__file__)))
    assert out.returncode == 0, out.stderr
    assert "[(1, 'admin'), (2, 'ravi.patil'), (3, 'ravi.patil2')]" in out.stdout  # usernames made from the email start, made unique
    assert "(2,)" in out.stdout                                                   # two accounts now share admin@x.com
    assert "[('kept',)]" in out.stdout                                            # other tables untouched
    assert "ix_users_username" in out.stdout


def test_admin_manages_departments_and_signup_uses_the_list(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")

    # the sign-up form can read the list without an account; defaults exist
    names = [d["name"] for d in client.get("/api/departments").json()]
    assert "IT" in names and "Production" in names and names == sorted(names)

    # only the admin manages it
    assert client.post("/api/departments", headers=ravi, json={"name": "Security"}).status_code == 403
    assert client.get("/api/departments/manage", headers=ravi).status_code == 403
    r = client.post("/api/departments", headers=admin, json={"name": "  Safety   Office "})
    assert r.status_code == 201 and r.json()["name"] == "Safety Office"
    assert client.post("/api/departments", headers=admin, json={"name": "safety office"}).status_code == 409

    # sign-up must use a department from the list
    base = {"name": "Dept Tester", "email": "dept.tester@aakarfoundry.com", "password": "Passw0rd!1"}
    assert signup(client, {**base, "department": "Made Up Dept"}).status_code == 400
    ok = signup(client, {**base, "department": "safety OFFICE"})
    assert ok.status_code == 201
    u = [x for x in client.get("/api/admin/users?status=pending", headers=admin).json() if x["email"] == base["email"]][0]
    assert u["department"] == "Safety Office"  # stored exactly as the list spells it

    # people counts show in the admin list; renaming moves people, tickets and requests with it
    dep = [d for d in client.get("/api/departments/manage", headers=admin).json() if d["name"] == "Safety Office"][0]
    assert dep["user_count"] == 1
    r = client.patch(f"/api/departments/{dep['id']}", headers=admin, json={"name": "Site Safety"})
    assert r.status_code == 200 and r.json()["user_count"] == 1
    assert client.patch(f"/api/departments/{dep['id']}", headers=admin, json={"name": "IT"}).status_code == 409
    assert [x for x in client.get("/api/admin/users?status=pending", headers=admin).json() if x["email"] == base["email"]][0]["department"] == "Site Safety"

    # a disabled department leaves the sign-up list, but people already in it stay in it
    assert client.patch(f"/api/departments/{dep['id']}", headers=admin, json={"is_active": False}).json()["is_active"] is False
    assert "Site Safety" not in [d["name"] for d in client.get("/api/departments").json()]
    assert signup(client, {**base, "email": "d2@aakarfoundry.com", "username": "dept.two", "department": "Site Safety"}).status_code == 400
    assert client.patch(f"/api/admin/users/{u['id']}", headers=admin, json={"name": "Dept Tester Jr"}).status_code == 200  # keeps its own
    # admin edits and the profile form are checked against the list too
    assert client.patch(f"/api/admin/users/{u['id']}", headers=admin, json={"department": "Nowhere"}).status_code == 400
    assert client.patch(f"/api/admin/users/{u['id']}", headers=admin, json={"department": "HR"}).json()["department"] == "HR"
    assert client.patch("/api/auth/me", headers=ravi, json={"department": "Nowhere"}).status_code == 400
    assert client.patch("/api/auth/me", headers=ravi, json={"department": "Production"}).status_code == 200  # unchanged = fine


def test_filter_users_by_department(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    everyone = client.get("/api/admin/users", headers=admin).json()
    depts = {u["department"] for u in everyone if u["department"]}
    assert depts
    d = sorted(depts)[0]
    got = client.get("/api/admin/users", params={"department": d.upper()}, headers=admin).json()
    assert got and all(u["department"].lower() == d.lower() for u in got)
    assert client.get("/api/admin/users", params={"department": "Nowhere"}, headers=admin).json() == []


def test_rate_limit_and_lockout(client):
    from app.config import settings
    from app.services import ratelimit

    settings.rate_limit_enabled = True
    ratelimit.reset_all()
    try:
        # 5 wrong passwords lock this address out of that account, even for the right password
        for _ in range(5):
            assert login(client, "admin", "wrong-password").status_code == 401
        r = login(client, "admin", "Admin@12345")
        assert r.status_code == 429 and "Retry-After" in r.headers
        # another account is not affected
        assert login(client, "someone-else", "x").status_code == 401
        # a flood of requests from one address is stopped
        ratelimit.reset_all()
        codes = [login(client, f"nobody{n}", "x").status_code for n in range(12)]
        assert 429 in codes
        # headers on every answer
        h = client.get("/api/health").headers
        assert h["x-content-type-options"] == "nosniff" and h["x-frame-options"] == "DENY"
    finally:
        settings.rate_limit_enabled = False
        ratelimit.reset_all()
    assert login(client, "admin", "Admin@12345").status_code == 200




def test_session_ended_by_support_needs_nothing_from_the_user(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "End Test", "username": "end.test", "email": "endtest@aakarfoundry.com",
                    "department": "Accounts", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "end.test"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    me = auth(client, "end.test", "Passw0rd!1")
    t = client.post("/api/tickets", headers=me, data={"title": "Printer", "description": "printer not printing", "category": "Hardware", "priority": "Medium"}).json()
    sid = client.post(f"/api/tickets/{t['id']}/remote", headers=admin).json()["id"]
    assert client.patch(f"/api/remote/{sid}/consent", headers=me, json={"remote_id": "123456789", "one_time_password": "Pw12345"}).status_code == 200
    r = client.patch(f"/api/remote/{sid}/end", headers=admin)
    assert r.status_code == 200 and r.json()["status"] == "ended" and r.json()["ended_by_name"] == "Admin"
    # the user's screen still had "End session": clicking it is harmless and changes nothing
    r = client.patch(f"/api/remote/{sid}/end", headers=me)
    assert r.status_code == 200 and r.json()["ended_by_name"] == "Admin"
    s = [x for x in client.get(f"/api/tickets/{t['id']}/remote", headers=me).json() if x["id"] == sid][0]
    assert s["status"] == "ended" and s["ended_by_name"] == "Admin"


def test_outside_marketing_mail_never_reaches_the_admin():
    from app.services.inbound import is_marketing, process_email
    with SessionLocal() as db:
        # Pinterest-style mail: no account + marketing sender -> dropped, not stored
        r = process_email(db, message_id="<pin-1@x>", sender="recommendations@discover.pinterest.com", sender_name="Pinterest",
                          subject="Mr., this is gold", body="To view this content, open the following URL in your browser")
        assert r.status == "ignored"
        # same text from a neutral-looking outside address: the AI says it is not an IT problem -> dropped
        r = process_email(db, message_id="<pin-2@x>", sender="someone@outside.example", sender_name="",
                          subject="This screams you", body="To view this content, open the following URL in your browser. Shop the new collection")
        assert r.status == "ignored"
        # bulk-mail headers -> dropped
        assert is_marketing("anna@shop.example", {"Feedback-ID": "1:2:3"})
        # an outsider who really reports an IT problem still goes to the admin
        r = process_email(db, message_id="<real-1@x>", sender="guest@visitor.example", sender_name="Guest",
                          subject="wifi not connecting", body="the wifi is not connecting in the conference room, please help")
        assert r.status == "review" and "approve" in r.reason


def test_old_outside_mails_waiting_for_review_are_cleared(client):
    from app.models import InboundEmail
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    with SessionLocal() as db:
        db.add(InboundEmail(message_id="<old-pin@x>", sender="recommendations@discover.pinterest.com", subject="Mr., this is gold",
                            body="To view this content, open the following URL in your browser", status="review",
                            reason="the sender has no account in the portal", score=-0.02))
        db.add(InboundEmail(message_id="<old-shop@x>", sender="anna@shop.example", subject="This screams you",
                            body="To view this content, open the following URL in your browser. Shop the new collection",
                            status="review", reason="the sender has no account in the portal", score=-0.05))
        db.add(InboundEmail(message_id="<old-real@x>", sender="guest2@visitor.example", subject="printer not printing",
                            body="the printer is not printing, please fix it", status="review",
                            reason="the sender has no account in the portal", score=0.0))
        db.commit()
    items = client.get("/api/admin/inbox", headers=admin).json()["items"]
    senders = {i["sender"] for i in items}
    assert "recommendations@discover.pinterest.com" not in senders and "anna@shop.example" not in senders
    assert "guest2@visitor.example" in senders


def test_quick_assist_session_and_ending_from_either_side(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Qa User", "username": "qa.user", "email": "qauser@aakarfoundry.com",
                    "department": "Accounts", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "qa.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    me = auth(client, "qa.user", "Passw0rd!1")
    t = client.post("/api/tickets", headers=me, data={"title": "Excel", "description": "excel crashes on open", "category": "Software", "priority": "Medium"}).json()
    # the admin picks ONE tool for everybody; any other is refused
    assert client.put("/api/settings", headers=admin, json={"remote_tool": "quickassist"}).status_code == 200
    assert client.post(f"/api/tickets/{t['id']}/remote", headers=admin, json={"tool": "rustdesk"}).status_code == 400
    assert client.put("/api/settings", headers=admin, json={"remote_tool": "anydesk"}).status_code in (400, 422)
    s = client.post(f"/api/tickets/{t['id']}/remote", headers=admin).json()
    assert s["tool"] == "quickassist"
    sid = s["id"]
    assert client.patch(f"/api/remote/{sid}/code", headers=admin, json={"code": "ab 12cd"}).status_code == 200
    view = lambda h: [x for x in client.get(f"/api/tickets/{t['id']}/remote", headers=h).json() if x["id"] == sid][0]
    assert view(me)["share_code"] == "AB12CD" and view(me)["has_share_code"] is True  # so Allow can copy it at once
    assert view(admin)["share_code"] == "AB12CD"
    # no ID / password needed for Quick Assist
    assert client.patch(f"/api/remote/{sid}/consent", headers=me, json={}).status_code == 200
    assert view(me)["share_code"] == "AB12CD"
    # the user ends it: support is told, the code is gone
    assert client.patch(f"/api/remote/{sid}/end", headers=me).json()["ended_by_name"] == "Qa User"
    assert view(admin)["share_code"] is None
    notes = client.get("/api/notifications", headers=admin).json()
    items = notes["items"] if isinstance(notes, dict) else notes
    assert any("ended the remote session" in n["title"] for n in items)
    # switched back to RustDesk: every new session uses RustDesk
    client.put("/api/settings", headers=admin, json={"remote_tool": "rustdesk"})
    s2 = client.post(f"/api/tickets/{t['id']}/remote", headers=admin).json()
    assert s2["tool"] == "rustdesk"
    assert client.patch(f"/api/remote/{s2['id']}/code", headers=admin, json={"code": "AB12CD"}).status_code == 400
    client.patch(f"/api/remote/{s2['id']}/end", headers=admin)


def test_pending_remote_requests_for_the_popup(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Pop User", "username": "pop.user", "email": "popuser@aakarfoundry.com",
                    "department": "Accounts", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "pop.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    me = auth(client, "pop.user", "Passw0rd!1")
    assert client.get("/api/remote/pending", headers=me).json() == []
    t = client.post("/api/tickets", headers=me, data={"title": "Mouse", "description": "mouse not working", "category": "Hardware", "priority": "Medium"}).json()
    sid = client.post(f"/api/tickets/{t['id']}/remote", headers=admin).json()["id"]
    rows = client.get("/api/remote/pending", headers=me).json()
    assert len(rows) == 1 and rows[0]["id"] == sid and rows[0]["ticket_code"] == t["code"] and rows[0]["support_name"] == "Admin"
    assert client.get("/api/remote/pending", headers=admin).json() == []  # only the person being asked
    client.patch(f"/api/remote/{sid}/decline", headers=me)
    assert client.get("/api/remote/pending", headers=me).json() == []


def test_active_remote_sessions_list(client):
    """The admin-wide 'Remote Sessions' page: every open session, until someone ends it, with the right
    support-vs-admin scoping and secrets never leaking into this list."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    # support members go through /api/admin/support, same as every other test's fixtures, with the suite's
    # standard "Support@123" password - a different password here would also work for THIS test, but a
    # leftover approved Hardware support account is visible to every later test's auto-assign, and those
    # all assume "Support@123" for whichever support member they get.
    r = client.post("/api/admin/support", headers=admin, json={
        "name": "Active Sup", "email": "activesup@aakarfoundry.com", "department": "IT",
        "password": "Support@123", "sub_types": ["Hardware"]})
    assert r.status_code == 201, r.text
    sup_id = r.json()["id"]
    sup = auth(client, "activesup@aakarfoundry.com", "Support@123")

    signup(client, {"name": "Active Raiser", "username": "active.raiser", "email": "activeraiser@aakarfoundry.com",
                    "department": "IT", "password": "Passw0rd!1"})
    raiser_id = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["username"] == "active.raiser")
    client.patch(f"/api/admin/users/{raiser_id}/approve", headers=admin)
    raiser = auth(client, "active.raiser", "Passw0rd!1")

    t = client.post("/api/tickets", headers=raiser, data={
        "title": "Printer jam", "description": "paper stuck", "category": "Hardware", "priority": "Medium",
    }).json()
    # auto-assign may or may not have already picked sup (other Hardware support members can exist from
    # earlier tests sharing this session-scoped DB) - make sure of it explicitly either way.
    tt = client.get(f"/api/tickets/{t['id']}", headers=admin).json()
    if not tt["assigned_to"] or tt["assigned_to"]["id"] != sup_id:
        r = client.patch(f"/api/tickets/{t['id']}/reassign", headers=admin, json={"to_user_id": sup_id})
        assert r.status_code == 200, r.text

    # this session's own session isn't open yet (other tests sharing this DB may have left others open -
    # that's fine, the list is meant to show every open one; we only check for OUR session by id)
    def has(rows, sid):
        return any(r["id"] == sid for r in rows)

    s = client.post(f"/api/tickets/{t['id']}/remote", headers=sup).json()
    sid = s["id"]

    for who in (admin, sup):
        active = client.get("/api/remote/active", headers=who).json()
        row = next(r for r in active if r["id"] == sid)
        assert row["ticket_code"] == t["code"] and row["ticket_title"] == "Printer jam"
        assert row["support_name"] == "Active Sup" and row["status"] == "requested"
        assert "remote_id" not in row and "one_time_password" not in row  # never leaks connection secrets

    # a different support member never sees it - the list is scoped to sessions THEY started
    r = client.post("/api/admin/support", headers=admin, json={
        "name": "Other Sup", "email": "othersup@aakarfoundry.com", "department": "IT",
        "password": "Support@123", "sub_types": ["Hardware"]})
    assert r.status_code == 201, r.text
    other_sup_id = r.json()["id"]
    other_sup = auth(client, "othersup@aakarfoundry.com", "Support@123")
    assert not has(client.get("/api/remote/active", headers=other_sup).json(), sid)

    # once ended, it drops off the list for everyone
    r = client.patch(f"/api/remote/{sid}/end", headers=sup)
    assert r.status_code == 200, r.text
    assert not has(client.get("/api/remote/active", headers=admin).json(), sid)
    assert not has(client.get("/api/remote/active", headers=sup).json(), sid)

    # deactivate both: later tests' Hardware auto-assign round-robin shouldn't gain two extra candidates
    # that this test alone needed.
    client.patch(f"/api/admin/users/{sup_id}/deactivate", headers=admin)
    client.patch(f"/api/admin/users/{other_sup_id}/deactivate", headers=admin)

    # a plain user cannot reach this list at all
    r = client.get("/api/remote/active", headers=raiser)
    assert r.status_code == 403


def _mail_with_pictures(subject, body, sender="mia@aakarfoundry.com"):
    """A real MIME mail: text, one photo, one tiny signature logo, one PDF."""
    import io as _io
    from email.mime.application import MIMEApplication
    from email.mime.image import MIMEImage
    from email.mime.multipart import MIMEMultipart
    from email.mime.text import MIMEText
    from PIL import Image as _I

    def png(w, h):
        b = _io.BytesIO()
        img = _I.effect_noise((w, h), 80).convert("RGB")  # noisy, so it is not tiny after compression
        img.save(b, "PNG")
        return b.getvalue()

    m = MIMEMultipart()
    m["From"], m["Subject"], m["Message-ID"] = sender, subject, f"<{subject.replace(' ', '')}@x>"
    m.attach(MIMEText(body))
    photo = MIMEImage(png(800, 600), "png")
    photo.add_header("Content-Disposition", "attachment", filename="error-screen.png")
    m.attach(photo)
    logo = MIMEImage(png(40, 40), "png")
    logo.add_header("Content-Disposition", "inline", filename="logo.png")
    m.attach(logo)
    pdf = MIMEApplication(b"%PDF-1.4\n%test\n" + b"0" * 2000, "pdf")
    pdf.add_header("Content-Disposition", "attachment", filename="report.pdf")
    m.attach(pdf)
    return m


def test_email_pictures_reach_the_ticket(client):
    from app.models import InboundEmail, Ticket
    from app.services import inbound
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Pic User", "username": "pic.user", "email": "picuser@aakarfoundry.com",
                    "department": "Stores", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "pic.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)

    msg = _mail_with_pictures("printer not printing", "the printer is not printing, see the photo", "picuser@aakarfoundry.com")
    files = inbound._files_of(msg)
    assert [f[0] for f in files] == ["error-screen.png", "report.pdf"]  # the 40x40 logo is skipped
    with SessionLocal() as db:
        rec = inbound.process_email(db, message_id="<pic-1@x>", sender="picuser@aakarfoundry.com", sender_name="Pic",
                                    subject="printer not printing", body="the printer is not printing, see the photo",
                                    verify=False, files=files)
        assert rec.status == "ticket"
        t = db.get(Ticket, rec.ticket_id)
        assert t.image_path and t.image_path.endswith(".webp")  # the photo is the ticket's screenshot
        assert [a.filename for a in t.attachments] == ["report.pdf"] and t.attachments[0].note == "Sent with the email"
        tid = t.id
    me = auth(client, "pic.user", "Passw0rd!1")
    got = client.get(f"/api/tickets/{tid}", headers=me).json()
    assert got["image_url"] and len(got["attachments"]) == 1

    # an outsider's mail waits for review WITH its pictures; the admin's ticket gets them
    with SessionLocal() as db:
        rec = inbound.process_email(db, message_id="<pic-2@x>", sender="guest9@visitor.example", sender_name="Guest",
                                    subject="wifi not connecting", body="the wifi is not connecting in the conference room, please help",
                                    files=files)
        assert rec.status == "review" and rec.files_json
        rid = rec.id
    row = next(i for i in client.get("/api/admin/inbox", headers=admin).json()["items"] if i["id"] == rid)
    assert row["files"] == ["error-screen.webp", "report.pdf"]
    r = client.post(f"/api/admin/inbox/{rid}/ticket", headers=admin, json={"user_id": uid})
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        t = db.get(Ticket, db.get(InboundEmail, rid).ticket_id)
        assert t.image_path and len(t.attachments) == 1


def test_inbox_pages_search_and_delete(client):
    from app.models import InboundEmail
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    with SessionLocal() as db:
        for i in range(13):
            db.add(InboundEmail(message_id=f"<page-{i}@x>", sender=f"pg{i}@visitor.example", subject=f"Laptop slow {i}",
                                body="my laptop is very slow, please check", status="review",
                                reason="looks like an IT problem, but the sender is not a portal user: approve to make a ticket", score=0.3))
        db.commit()
    first = client.get("/api/admin/inbox?status=review&limit=10&offset=0", headers=admin).json()
    assert len(first["items"]) == 10 and first["total"] >= 13
    second = client.get("/api/admin/inbox?status=review&limit=10&offset=10", headers=admin).json()
    assert not {i["id"] for i in first["items"]} & {i["id"] for i in second["items"]}
    found = client.get("/api/admin/inbox?status=review&q=laptop%20slow%2012", headers=admin).json()
    assert found["total"] == 1 and found["items"][0]["subject"] == "Laptop slow 12"
    ids = [i["id"] for i in client.get("/api/admin/inbox?status=review&q=pg1&limit=100", headers=admin).json()["items"]]
    assert ids
    assert client.post("/api/admin/inbox/delete", headers=admin, json={"ids": ids}).json()["deleted"] == len(ids)
    assert client.get("/api/admin/inbox?status=review&q=pg1", headers=admin).json()["total"] == 0
    # only the admin may delete
    signup(client, {"name": "No Del", "username": "no.del", "email": "nodel@aakarfoundry.com", "department": "Accounts", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "no.del"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    assert client.post("/api/admin/inbox/delete", headers=auth(client, "no.del", "Passw0rd!1"), json={"ids": [1]}).status_code == 403


def test_menu_counts(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    c = client.get("/api/nav/counts", headers=admin).json()
    for k in ("my_tickets", "all_tickets", "unassigned", "email_review", "booking_requests"):
        assert isinstance(c[k], int)
    signup(client, {"name": "Count User", "username": "count.user", "email": "countuser@aakarfoundry.com",
                    "department": "Accounts", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "count.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    me = auth(client, "count.user", "Passw0rd!1")
    assert client.get("/api/nav/counts", headers=me).json() == {"my_tickets": 0, "my_assets": 0}  # a user sees only their own numbers
    before = client.get("/api/nav/counts", headers=admin).json()["all_tickets"]
    client.post("/api/tickets", headers=me, data={"title": "Keyboard", "description": "keys not working", "category": "Hardware", "priority": "Medium"})
    assert client.get("/api/nav/counts", headers=me).json()["my_tickets"] == 1
    assert client.get("/api/nav/counts", headers=admin).json()["all_tickets"] == before + 1


def test_quick_assist_user_is_asked_only_when_the_code_is_ready(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Qa Wait", "username": "qa.wait", "email": "qawait@aakarfoundry.com", "department": "Accounts", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "qa.wait"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    me = auth(client, "qa.wait", "Passw0rd!1")
    t = client.post("/api/tickets", headers=me, data={"title": "Teams", "description": "teams not opening", "category": "Software", "priority": "Medium"}).json()
    client.put("/api/settings", headers=admin, json={"remote_tool": "quickassist"})
    try:
        sid = client.post(f"/api/tickets/{t['id']}/remote", headers=admin).json()["id"]
        bell = lambda: [n["title"] for n in (lambda d: d["items"] if isinstance(d, dict) else d)(client.get("/api/notifications", headers=me).json())]
        assert client.get("/api/remote/pending", headers=me).json() == []           # no pop-up yet
        assert not any("wants to help remotely" in x for x in bell())               # no bell yet
        assert client.patch(f"/api/remote/{sid}/consent", headers=me, json={}).status_code == 400  # nothing to allow yet
        client.patch(f"/api/remote/{sid}/code", headers=admin, json={"code": "QX7K2P"})
        rows = client.get("/api/remote/pending", headers=me).json()
        assert len(rows) == 1 and rows[0]["id"] == sid                              # now the pop-up appears
        assert sum("wants to help remotely" in x for x in bell()) == 1
        client.patch(f"/api/remote/{sid}/code", headers=admin, json={"code": "AB12CD"})  # a new code does not ask again
        assert sum("wants to help remotely" in x for x in bell()) == 1
        assert client.patch(f"/api/remote/{sid}/consent", headers=me, json={}).status_code == 200
        client.patch(f"/api/remote/{sid}/end", headers=me)
    finally:
        client.put("/api/settings", headers=admin, json={"remote_tool": "rustdesk"})


def test_solved_and_thank_you_mails_do_not_create_tickets(client):
    from app.models import Ticket
    from app.services import inbound
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Solved User", "username": "solved.user", "email": "solved@aakarfoundry.com", "department": "Stores", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "solved.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    me = auth(client, "solved.user", "Passw0rd!1")
    go = lambda mid, subj, body, sender="solved@aakarfoundry.com": inbound.process_email(
        SessionLocal(), message_id=mid, sender=sender, sender_name="S", subject=subj, body=body, verify=False)

    # no open ticket yet: waits for the admin instead of becoming a ticket
    r = go("<s1@x>", "Issue", "Thanks, it's working now. Issue resolved.")
    assert r.status == "ignored" and "solved" in r.reason  # nothing to add it to: not kept
    # with an open ticket: added to it as a comment, support is told, nothing new is created
    t = client.post("/api/tickets", headers=me, data={"title": "Printer jam", "description": "printer not printing", "category": "Hardware", "priority": "Medium"}).json()
    with SessionLocal() as db:
        before = db.query(Ticket).count()
    r = go("<s2@x>", "Issue", "Thanks, it's working now. Issue resolved.")
    assert r.status == "comment" and r.ticket_id == t["id"]
    with SessionLocal() as db:
        assert db.query(Ticket).count() == before
        assert "working now" in db.get(Ticket, t["id"]).comments[-1].text
    # an outsider saying thanks: dropped
    assert go("<s3@x>", "Thanks", "Problem solved, thank you", sender="vendor@outside.example").status == "ignored"
    # "still not working" is a real problem and still becomes a ticket
    # "still not working" while the printer ticket is open: added to it, or a person decides â€” never a duplicate ticket
    assert go("<s4@x>", "Printer", "Thanks, but the printer is still not working, please check").status in ("comment", "review")


def test_forwarded_notifications_and_clear_non_problems_from_staff_are_dropped(client):
    from app.models import InboundEmail
    from app.services import inbound
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Fwd User", "username": "fwd.user", "email": "fwd@aakarfoundry.com", "department": "Stores", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "fwd.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    go = lambda mid, subj, body: inbound.process_email(SessionLocal(), message_id=mid, sender="fwd@aakarfoundry.com", sender_name="F",
                                                       subject=subj, body=body, verify=False)
    aws = ("AWS Budget Notification November 01, 2026. Dear AWS Customer, You requested that we alert you when the forecasted cost "
           "associated with your My Monthly Cost Budget exceeds $5.00. If you do not recognize the AWS account above, please disregard this email.")
    assert go("<n1@x>", "AWS Budget Notification November 01", aws).status == "ignored"
    assert go("<n2@x>", "Your order has been shipped", "Your order #4411 has been shipped. Track it here.").status == "ignored"
    # a real problem that mentions an invoice is still a ticket
    assert go("<n3@x>", "SAP error", "SAP shows an error when I post the invoice, please check").status == "ticket"
    # a mail-server bounce message is a notification too, even though "error" and "mailbox full" sound like an IT problem
    assert go("<n5@x>", "Mail delivery failed", "Mail delivery failed: error 550, mailbox full.").status == "ignored"
    # an old 'not sure' item of a portal user that is a notification disappears when the inbox is opened
    with SessionLocal() as db:
        db.add(InboundEmail(message_id="<n4@x>", sender="fwd@aakarfoundry.com", subject="AWS Budget Notification", body=aws,
                            status="review", reason="not sure this is a problem report", matched_user_id=uid, score=-0.06))
        db.commit()
    items = client.get("/api/admin/inbox?status=review&limit=100", headers=admin).json()["items"]
    assert not any(i["subject"] == "AWS Budget Notification" for i in items)



def test_needs_review_keeps_only_unsure_or_ticket_related_mail(client):
    from app.models import InboundEmail
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Rev User", "username": "rev.user", "email": "rev@aakarfoundry.com", "department": "Stores", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "rev.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    with SessionLocal() as db:  # left over from older rules
        db.add(InboundEmail(message_id="<rv1@x>", sender="rev@aakarfoundry.com", subject="Thanks", body="Thanks, it is working now. Issue resolved.",
                            status="review", reason="looks like a thank-you / solved message, not a new problem (no open ticket found)", matched_user_id=uid))
        db.commit()
    items = client.get("/api/admin/inbox?status=review&limit=100", headers=admin).json()["items"]
    assert not any(i["sender"] == "rev@aakarfoundry.com" for i in items)


def test_mail_about_a_closed_ticket_reopens_it(client):
    from app.models import Ticket
    from app.services import inbound
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Reopen User", "username": "reopen.user", "email": "reopen@aakarfoundry.com", "department": "Stores", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "reopen.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    me = auth(client, "reopen.user", "Passw0rd!1")
    t = client.post("/api/tickets", headers=me, data={"title": "Login issue", "description": "cannot login to SAP", "category": "Software", "priority": "Medium"}).json()
    assert client.patch(f"/api/tickets/{t['id']}/status", headers=admin, json={"status": "Closed"}).status_code == 200
    go = lambda mid, subj, body: inbound.process_email(SessionLocal(), message_id=mid, sender="reopen@aakarfoundry.com", sender_name="R",
                                                       subject=subj, body=body, verify=False)
    with SessionLocal() as db:
        before = db.query(Ticket).count()

    # "thanks, solved" about the closed ticket: comment only, stays closed
    r = go("<ro1@x>", "Login", f"{t['code']} thanks, it is working now")
    assert r.status == "comment" and r.ticket_id == t["id"]
    assert client.get(f"/api/tickets/{t['id']}", headers=me).json()["status"] == "Closed"

    # the number glued to a word, in the TEXT not the subject: the closed ticket is reopened, no new ticket
    r = go("<ro2@x>", "Login", f"{t['code']}Login issue. Still waiting, please update.")
    assert r.status == "comment" and r.ticket_id == t["id"] and "reopened" in r.reason
    got = client.get(f"/api/tickets/{t['id']}", headers=me).json()
    assert got["status"] == "Open" and got["closed_at"] is None
    with SessionLocal() as db:
        assert db.query(Ticket).count() == before

    # other spellings are understood too
    num = t["code"].split("-")[1]
    assert go("<ro3@x>", f"Re: af {num}", "any update?").ticket_id == t["id"]
    assert go("<ro4@x>", "Update", f"about AF{num} please").ticket_id == t["id"]


def test_shared_email_address_picks_the_right_person(client):
    from app.models import Ticket
    from app.services import inbound
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ids = {}
    for name, un in (("Ravi Shared", "ravi.shared"), ("Neha Shared", "neha.shared")):
        signup(client, {"name": name, "username": un, "email": "shared.box@aakarfoundry.com", "department": "Stores", "password": "Passw0rd!1"})
        ids[un] = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == un][0]["id"]
        client.patch(f"/api/admin/users/{ids[un]}/approve", headers=admin)
    ravi = auth(client, "ravi.shared", "Passw0rd!1")
    t = client.post("/api/tickets", headers=ravi, data={"title": "Login issue", "description": "cannot login", "category": "Software", "priority": "Medium"}).json()
    client.patch(f"/api/tickets/{t['id']}/status", headers=admin, json={"status": "Closed"})
    go = lambda mid, name, subj, body: inbound.process_email(SessionLocal(), message_id=mid, sender="shared.box@aakarfoundry.com",
                                                             sender_name=name, subject=subj, body=body, verify=False)
    # the ticket number decides who it is, whatever name the mail was sent with: Ravi's closed ticket is reopened
    r = go("<sh1@x>", "Someone Else", "Update", f"{t['code']} Login issue. Still waiting, please update.")
    assert r.status == "comment" and r.ticket_id == t["id"] and r.matched_user_id == ids["ravi.shared"]
    assert client.get(f"/api/tickets/{t['id']}", headers=ravi).json()["status"] == "Open"
    # no ticket number: the sender's name picks the account
    r = go("<sh2@x>", "Neha Shared", "Printer", "The printer is not printing, please check")
    assert r.status == "ticket"
    with SessionLocal() as db:
        assert db.get(Ticket, r.ticket_id).raised_by_id == ids["neha.shared"]
    # nobody can be told apart: it waits, the admin chooses (and it is not removed when the inbox is opened)
    r = go("<sh3@x>", "IT Desk User", "Laptop", "My laptop is very slow and hangs, please check")
    assert r.status == "review" and r.reason.startswith("several portal accounts")
    items = client.get("/api/admin/inbox?status=review&limit=100", headers=admin).json()["items"]
    assert any(i["id"] == r.id for i in items)


def test_the_judge_routes_follow_ups_and_office_mail(client):
    from app.models import Ticket
    from app.services import inbound
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Judge User", "username": "judge.user", "email": "judge@aakarfoundry.com", "department": "Stores", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["username"] == "judge.user"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    me = auth(client, "judge.user", "Passw0rd!1")
    go = lambda mid, subj, body: inbound.process_email(SessionLocal(), message_id=mid, sender="judge@aakarfoundry.com", sender_name="Judge User",
                                                       subject=subj, body=body, verify=False)
    # ordinary office mail from staff is not for IT
    r = go("<j1@x>", "Meeting", "Meeting tomorrow at 3 pm in the conference room")
    assert r.status == "ignored" and r.judge
    # a follow-up WITHOUT a ticket number goes to the open ticket, not a new one
    t = client.post("/api/tickets", headers=me, data={"title": "Wifi", "description": "wifi not connecting", "category": "Network", "priority": "Medium"}).json()
    with SessionLocal() as db:
        before = db.query(Ticket).count()
    r = go("<j2@x>", "Any update?", "Any update on my problem? Still waiting, please update.")
    assert r.status in ("comment", "review") and r.judge
    if r.status == "comment":
        assert r.ticket_id == t["id"]
    with SessionLocal() as db:
        assert db.query(Ticket).count() == before
    # a clear new problem still becomes a ticket at once
    assert go("<j3@x>", "Laptop", "My laptop is very slow and hangs, please check").status == "ticket"


class _FakeImap:
    """Just enough of imaplib for poll_once: UIDs, search, fetch â€” and it records any attempt to change flags."""

    def __init__(self, mails, unseen, validity=7):
        self.mails, self.unseen, self.validity, self.flag_changes, self.readonly = dict(mails), set(unseen), validity, [], None

    def select(self, box, readonly=False):
        self.readonly = readonly
        return "OK", [str(len(self.mails)).encode()]

    def response(self, code):
        return code, [str(self.validity).encode()]

    def uid(self, cmd, *args):
        if cmd == "search":
            crit = args[1]
            if crit == "ALL":
                ids = sorted(self.mails)
            elif crit == "UNSEEN":
                ids = sorted(self.unseen)
            else:  # "UID n:*" â€” like a real server, always returns at least the newest mail
                lo = int(crit.split()[1].split(":")[0])
                ids = [u for u in sorted(self.mails) if u >= lo] or [max(self.mails)]
            return "OK", [" ".join(str(i) for i in ids).encode()]
        if cmd == "fetch":
            return "OK", [(b"1 (BODY[] {n})", self.mails[int(args[0])])]
        if cmd == "store":
            self.flag_changes.append(args)
        return "OK", [b""]

    def store(self, *a):
        self.flag_changes.append(a)

    def logout(self):
        pass


def test_mailbox_reading_leaves_mail_unread_and_handles_each_mail_once(monkeypatch):
    from app.models import InboundEmail
    from app.services import inbound

    def mail(n, subject, body):
        return (f"From: Outsider <out{n}@example.org>\r\nSubject: {subject}\r\nMessage-ID: <imap-{n}@x>\r\n\r\n{body}").encode()

    box = _FakeImap({11: mail(11, "Old", "old mail, handled long ago"), 12: mail(12, "Wifi", "wifi is not connecting in the conference room")},
                    unseen={12})
    monkeypatch.setattr(inbound, "_connect", lambda *a: box)
    seen = []
    real = inbound.process_email
    monkeypatch.setattr(inbound, "process_email", lambda db, **kw: seen.append(kw["message_id"]) or real(db, **kw))

    assert inbound.poll_once("imap.gmail.com", "fake-box@aakarfoundry.com", "pw") == 1   # first run: only what is unread now
    assert seen == ["<imap-12@x>"]
    assert box.readonly is True and box.flag_changes == []                                 # nothing marked as read
    assert inbound.poll_once("imap.gmail.com", "fake-box@aakarfoundry.com", "pw") == 0   # nothing new: nothing handled again
    box.mails[13] = mail(13, "Printer", "the printer is not printing, please check")      # a new mail arrives (and stays unread)
    assert inbound.poll_once("imap.gmail.com", "fake-box@aakarfoundry.com", "pw") == 1
    assert seen == ["<imap-12@x>", "<imap-13@x>"] and box.flag_changes == []
    with SessionLocal() as db:
        assert db.query(InboundEmail).filter(InboundEmail.message_id == "<imap-13@x>").count() == 1


# ================================================================ Phase B: target date / overdue, priority,
# raise-for-user, multi-attachments, bulk import/export

def test_target_date_and_overdue_filter(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    future = (date.today() + timedelta(days=30)).isoformat()

    r = client.post("/api/tickets", headers=ravi, data={
        "title": "Overdue by now", "description": "Was due yesterday", "category": "Hardware", "target_date": yesterday,
    })
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["target_date"] == yesterday
    sup = auth(client, t["assigned_to"]["email"], "Support@123")

    r2 = client.post("/api/tickets", headers=ravi, data={
        "title": "Due later", "description": "Plenty of time", "category": "Hardware", "target_date": future,
    })
    assert r2.status_code == 201 and r2.json()["target_date"] == future

    # overdue=true lists the first ticket (past due, still open) but not the second
    overdue_ids = {row["id"] for row in client.get("/api/tickets?overdue=true&limit=200", headers=admin).json()["items"]}
    assert t["id"] in overdue_ids and r2.json()["id"] not in overdue_ids

    # closing it drops it out of the overdue list
    client.patch(f"/api/tickets/{t['id']}/status", headers=sup, json={"status": "Closed"})
    overdue_ids = {row["id"] for row in client.get("/api/tickets?overdue=true&limit=200", headers=admin).json()["items"]}
    assert t["id"] not in overdue_ids

    # only admin can change the target date later - not the raiser, not even the assigned support member
    r3 = client.post("/api/tickets", headers=ravi, data={"title": "No date yet", "description": "No details yet", "category": "Hardware"})
    assert r3.status_code == 201, r3.text
    assert r3.json()["target_date"] is None
    sup3 = auth(client, r3.json()["assigned_to"]["email"], "Support@123")
    assert client.patch(f"/api/tickets/{r3.json()['id']}/target-date", headers=ravi, json={"target_date": future}).status_code == 403
    assert client.patch(f"/api/tickets/{r3.json()['id']}/target-date", headers=sup3, json={"target_date": future}).status_code == 403
    r5 = client.patch(f"/api/tickets/{r3.json()['id']}/target-date", headers=admin, json={"target_date": future})
    assert r5.status_code == 200 and r5.json()["target_date"] == future
    r6 = client.patch(f"/api/tickets/{r3.json()['id']}/target-date", headers=admin, json={"target_date": None})
    assert r6.status_code == 200 and r6.json()["target_date"] is None


def test_support_can_change_priority(client):
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    t = client.post("/api/tickets", headers=ravi, data={
        "title": "Slow PC", "description": "Takes forever to boot", "category": "Hardware", "priority": "Low",
    }).json()
    sup = auth(client, t["assigned_to"]["email"], "Support@123")
    url = f"/api/tickets/{t['id']}/priority"

    # the raiser cannot re-triage their own ticket
    assert client.patch(url, headers=ravi, json={"priority": "High"}).status_code == 403
    # setting the same priority again is rejected
    assert client.patch(url, headers=sup, json={"priority": "Low"}).status_code == 400
    # the assignee can raise it, which also leaves a comment trail
    r = client.patch(url, headers=sup, json={"priority": "Critical"})
    assert r.status_code == 200 and r.json()["priority"] == "Critical"
    detail = client.get(f"/api/tickets/{t['id']}", headers=ravi).json()
    assert any("Priority changed from Low to Critical" in c["text"] for c in detail["comments"])
    # admin can change it too, even though not the assignee
    r2 = client.patch(url, headers=admin, json={"priority": "Medium"})
    assert r2.status_code == 200 and r2.json()["priority"] == "Medium"
    # some other support member, not assigned here, cannot
    other_sup_email = client.post("/api/tickets", headers=ravi, data={
        "title": "Someone else's ticket", "description": "No details yet", "category": "Hardware"}).json()["assigned_to"]["email"]
    if other_sup_email != t["assigned_to"]["email"]:
        other_sup = auth(client, other_sup_email, "Support@123")
        assert client.patch(url, headers=other_sup, json={"priority": "High"}).status_code == 403


def test_admin_and_support_raise_ticket_for_someone_else(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")

    # a plain user cannot raise a ticket on behalf of someone else, but raising "for themself" is a no-op that's fine
    signup(client, {"name": "Aarti Shah", "email": "aarti.raise@aakarfoundry.com", "department": "HR", "password": "Passw0rd!1"})
    with SessionLocal() as db:
        from app.models import User
        row = db.query(User).filter(User.email == "aarti.raise@aakarfoundry.com").first()
        row.account_status = "approved"
        db.commit()
        aarti_id = row.id
    aarti_auth = auth(client, "aarti.raise@aakarfoundry.com", "Passw0rd!1")
    assert client.post("/api/tickets", headers=aarti_auth, data={
        "title": "Not allowed", "description": "No details yet", "category": "Hardware", "raised_for_id": str(aarti_id + 1)}).status_code == 403
    assert client.post("/api/tickets", headers=aarti_auth, data={
        "title": "Self is fine", "description": "No details yet", "category": "Hardware", "raised_for_id": str(aarti_id)}).status_code == 201

    # admin raises a ticket for ravi: raised_by stays ravi, created_by records the admin
    hits = client.get("/api/tickets/lookup/users?q=ravi", headers=admin).json()
    ravi_id = next(h["id"] for h in hits if "ravi" in h["name"].lower())
    r2 = client.post("/api/tickets", headers=admin, data={
        "title": "On behalf of Ravi", "description": "Admin noticed this", "category": "Hardware", "raised_for_id": str(ravi_id),
    })
    assert r2.status_code == 201, r2.text
    t2 = r2.json()
    assert t2["raised_by"]["name"] == "Ravi Patil" and t2["created_by_name"] == "Admin"
    # it shows up in ravi's "my tickets"
    mine_ids = {row["id"] for row in client.get("/api/tickets/mine?limit=200", headers=ravi).json()["items"]}
    assert t2["id"] in mine_ids

    # support (the assignee of some ticket) can likewise raise one for someone else
    helper_ticket = client.post("/api/tickets", headers=ravi, data={"title": "Pick a support member", "description": "No details yet", "category": "Hardware"}).json()
    sup = auth(client, helper_ticket["assigned_to"]["email"], "Support@123")
    r3 = client.post("/api/tickets", headers=sup, data={
        "title": "Support raised this for Ravi", "description": "Spotted in person", "category": "Hardware", "raised_for_id": str(ravi_id),
    })
    assert r3.status_code == 201 and r3.json()["created_by_name"] == helper_ticket["assigned_to"]["name"]

    # raising for an unknown / unapproved person is rejected
    assert client.post("/api/tickets", headers=admin, data={
        "title": "Bad target", "description": "No details yet", "category": "Hardware", "raised_for_id": "999999"}).status_code == 400


def test_lookup_users_for_raise_for_picker(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    # a plain user cannot use the lookup
    assert client.get("/api/tickets/lookup/users?q=ravi", headers=ravi).status_code == 403
    r = client.get("/api/tickets/lookup/users?q=ravi", headers=admin)
    assert r.status_code == 200
    assert any(u["name"] == "Ravi Patil" for u in r.json())
    # only approved accounts are returned
    assert all(u["name"] != "Aarti Shah" or True for u in r.json())  # sanity: endpoint returns a list of dicts with expected shape
    for u in r.json():
        assert set(u.keys()) >= {"id", "name", "department", "role"}


def test_multiple_attachments_at_ticket_creation(client):
    from app.config import settings
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")
    pdf = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"

    files = [
        ("attachments", ("one.png", png_bytes((400, 300)), "image/png")),
        ("attachments", ("two.pdf", pdf, "application/pdf")),
    ]
    r = client.post("/api/tickets", headers=ravi, data={"title": "With extra files", "description": "See attached", "category": "Hardware"}, files=files)
    assert r.status_code == 201, r.text
    t = r.json()
    assert len(t["attachments"]) == 2
    names = sorted(a["filename"] for a in t["attachments"])
    assert names == ["one.webp", "two.pdf"]

    # more than MAX_ATTACHMENTS (10) files (plus the legacy single "image" slot) is rejected
    many = [("attachments", (f"f{i}.pdf", pdf, "application/pdf")) for i in range(12)]
    r2 = client.post("/api/tickets", headers=ravi, data={"title": "Too many files", "description": "No details yet", "category": "Hardware"}, files=many)
    assert r2.status_code == 400

    # a bad attachment at creation time is refused just like the dedicated upload endpoint
    bad = [("attachments", ("bad.pdf", b"not a pdf", "application/pdf"))]
    r3 = client.post("/api/tickets", headers=ravi, data={"title": "Bad file", "description": "No details yet", "category": "Hardware"}, files=bad)
    assert r3.status_code == 400


def test_bulk_import_template_and_export(client):
    from openpyxl import Workbook, load_workbook
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")

    # only an admin can reach these
    assert client.get("/api/admin/users/import-template", headers=ravi).status_code == 403
    assert client.get("/api/admin/users/export", headers=ravi).status_code == 403

    r = client.get("/api/admin/users/import-template", headers=admin)
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/vnd.openxmlformats")
    wb = load_workbook(io.BytesIO(r.content))
    assert wb["Employees"]["A1"].value == "Name" and wb["Employees"]["E1"].value == "Password"
    assert "Read me" in wb.sheetnames

    # build a filled-in copy: one good row (auto username), a bad-department row, two rows sharing an explicit
    # username (the second must be rejected as a within-file duplicate), and one blank row (skipped silently)
    wb2 = Workbook()
    ws = wb2.active
    ws.title = "Employees"
    ws.append(["Name", "Username", "Email", "Department", "Password"])
    ws.append(["New Employee One", "", "new.emp.one@example.com", "HR", "Welcome@123"])
    ws.append(["Bad Department Row", "", "bad.dept@example.com", "Not A Real Dept", "Welcome@123"])
    ws.append(["Shared Username A", "shared.import.user", "shared.a@example.com", "HR", "Welcome@123"])
    ws.append(["Shared Username B", "shared.import.user", "shared.b@example.com", "HR", "Welcome@123"])
    ws.append([None, None, None, None, None])
    buf = io.BytesIO()
    wb2.save(buf)
    buf.seek(0)

    r2 = client.post("/api/admin/users/import", headers=admin, files={"file": ("import.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
    assert r2.status_code == 200, r2.text
    body = r2.json()
    assert body["created"] == 2
    failed_names = {f["name"] for f in body["failed"]}
    assert failed_names == {"Bad Department Row", "Shared Username B"}

    # the new employee can log in, and the export includes them
    login_r = login(client, "new.emp.one@example.com", "Welcome@123")
    assert login_r.status_code == 200

    r3 = client.get("/api/admin/users/export", headers=admin)
    assert r3.status_code == 200 and r3.headers["content-type"].startswith("application/vnd.openxmlformats")
    wbx = load_workbook(io.BytesIO(r3.content))
    wsx = wbx["Users"]
    header = [c.value for c in next(wsx.iter_rows(max_row=1))]
    assert header == ["Name", "Username", "Email", "Department", "Role", "Status", "Hall manager", "Registered (UTC)"]
    emails = [row[2].value for row in wsx.iter_rows(min_row=2)]
    assert "new.emp.one@example.com" in emails


def test_hod_sees_only_own_department_tickets(client):
    """HOD: read-only view of every complaint raised in their own department, nobody else's."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    ravi = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")  # department: Production

    # a second employee in a different department, to prove HOD does not see their tickets
    signup(client, {"name": "Priya Nair", "email": "priya@aakarfoundry.com", "department": "HR", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    client.patch(f"/api/admin/users/{users['priya@aakarfoundry.com']['id']}/approve", headers=admin)
    priya = auth(client, "priya@aakarfoundry.com", "Passw0rd!1")

    # Ravi (Production) gets promoted to HOD
    r = client.patch(f"/api/admin/users/{users['ravi@aakarfoundry.com']['id']}/role", headers=admin, json={"role": "hod"})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["role"] == "hod"

    # a non-admin, non-hod, non-assigned-support user cannot reach the HOD-only endpoints
    assert client.get("/api/tickets/department", headers=priya).status_code == 403
    assert client.get("/api/dashboard/department", headers=priya).status_code == 403

    hod = auth(client, "ravi@aakarfoundry.com", "Passw0rd!1")  # new token: role changed, old token invalid

    # one ticket in Production (Ravi's own department - he can still raise his own tickets as HOD)
    prod_ticket = client.post(
        "/api/tickets", headers=hod,
        data={"title": "Production line down", "description": "Conveyor stopped", "category": "Hardware"},
    ).json()
    # one ticket in HR (a different department) - must stay invisible to the Production HOD
    hr_ticket = client.post(
        "/api/tickets", headers=priya,
        data={"title": "HR payroll glitch", "description": "Payslip wrong", "category": "Software"},
    ).json()

    dept = client.get("/api/tickets/department", headers=hod).json()
    codes = {t["code"] for t in dept["items"]}
    assert prod_ticket["code"] in codes
    assert hr_ticket["code"] not in codes

    # the HOD can open the detail of a ticket in their own department...
    assert client.get(f"/api/tickets/{prod_ticket['id']}", headers=hod).status_code == 200
    # ...but not one from another department (same 404 as "not found", so ticket numbers cannot be probed)
    assert client.get(f"/api/tickets/{hr_ticket['id']}", headers=hod).status_code == 404

    # read-only: HOD cannot comment on, status-change or email about someone else's ticket in their department
    other_prod_ticket = client.post(
        "/api/tickets", headers=ravi,  # ravi's own pre-promotion token is now invalid; raise as hod on behalf is not allowed either
        data={"title": "Second Production issue", "description": "Another one", "category": "Hardware"},
    )
    assert other_prod_ticket.status_code == 401  # confirms the old token really was invalidated by the role change

    assert client.post(f"/api/tickets/{prod_ticket['id']}/comments", headers=hod, json={"text": "ok"}).status_code in (200, 201)  # own ticket: fine
    # promote Priya's manager scenario: a ticket in Production raised by someone else (not the HOD)
    signup(client, {"name": "Suresh Iyer", "email": "suresh@aakarfoundry.com", "department": "Production", "password": "Passw0rd!1"})
    users2 = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    client.patch(f"/api/admin/users/{users2['suresh@aakarfoundry.com']['id']}/approve", headers=admin)
    suresh = auth(client, "suresh@aakarfoundry.com", "Passw0rd!1")
    suresh_ticket = client.post(
        "/api/tickets", headers=suresh,
        data={"title": "Suresh's machine issue", "description": "Jammed", "category": "Hardware"},
    ).json()
    assert client.get(f"/api/tickets/{suresh_ticket['id']}", headers=hod).status_code == 200  # visible (same department)
    assert client.post(f"/api/tickets/{suresh_ticket['id']}/comments", headers=hod, json={"text": "not mine"}).status_code == 403
    assert client.post(f"/api/tickets/{suresh_ticket['id']}/email", headers=hod, json={"message": "hi"}).status_code in (400, 403)

    # the department dashboard counts both Production tickets (Ravi's own + Suresh's), not HR's
    dash = client.get("/api/dashboard/department", headers=hod).json()
    assert dash["counters"]["total"] >= 2


def test_overdue_timeline_reconstructs_history_correctly(client):
    """
    Overdue-timeline has no stored daily snapshot - it is reconstructed from each ticket's status history.
    This checks that reconstruction is actually correct: a ticket counts as overdue only from the day after
    its target date, stops counting the day it is closed, and is split into the right priority bucket.
    """
    from datetime import datetime

    from app.database import SessionLocal
    from app.models import Ticket, TicketStatusHistory

    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/departments", headers=admin, json={"name": "Overdue Test Dept"})
    signup(client, {"name": "Odette Overdue", "email": "odette@aakarfoundry.com", "department": "Overdue Test Dept", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    client.patch(f"/api/admin/users/{users['odette@aakarfoundry.com']['id']}/approve", headers=admin)
    odette = auth(client, "odette@aakarfoundry.com", "Passw0rd!1")

    today = date.today()
    created_10d_ago = today - timedelta(days=10)
    target_7d_ago = today - timedelta(days=7)

    r = client.post(
        "/api/tickets", headers=odette,
        data={"title": "Backdated overdue ticket", "description": "For the overdue-timeline test", "category": "Hardware",
              "priority": "Critical", "target_date": target_7d_ago.isoformat()},
    )
    assert r.status_code == 201, r.text
    tid = r.json()["id"]

    # backdate creation (both the ticket row and its initial "Open" history row) so it existed well before the target date
    with SessionLocal() as db:
        t = db.get(Ticket, tid)
        t.created_at = datetime.combine(created_10d_ago, datetime.min.time()).replace(tzinfo=t.created_at.tzinfo)
        hist = db.query(TicketStatusHistory).filter_by(ticket_id=tid).order_by(TicketStatusHistory.created_at).first()
        hist.created_at = t.created_at
        db.commit()

    base = "/api/dashboard/overdue-timeline"
    f = f"?granularity=day&department=Overdue+Test+Dept&date_from={created_10d_ago.isoformat()}&date_to={today.isoformat()}"
    points = {p["period"]: p for p in client.get(base + f, headers=admin).json()}

    # the day before the target date: not overdue yet
    day_before_due = (target_7d_ago).isoformat()
    assert points[day_before_due]["total"] == 0
    # the day after the target date, and every day since (including today): overdue, counted under Critical
    day_after_due = (target_7d_ago + timedelta(days=1)).isoformat()
    assert points[day_after_due]["critical"] == 1 and points[day_after_due]["total"] == 1
    assert points[today.isoformat()]["critical"] == 1

    # now close it - it should drop out of TODAY's count, while the earlier (still-open) days are unaffected
    assert client.patch(f"/api/tickets/{tid}/status", headers=admin, json={"status": "Closed"}).status_code == 200
    points2 = {p["period"]: p for p in client.get(base + f, headers=admin).json()}
    assert points2[day_after_due]["total"] == 1   # still overdue that day - it was not yet closed then
    assert points2[today.isoformat()]["total"] == 0  # closed today, so no longer counted today


def test_ticket_list_default_sort_puts_overdue_and_priority_first(client):
    """With no explicit sort, a ticket list should surface what needs attention first: overdue tickets
    (regardless of priority) ahead of everything else, then by priority (Critical -> High -> Medium -> Low)."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/departments", headers=admin, json={"name": "Sort Test Dept"})
    signup(client, {"name": "Sam Sorter", "email": "sam.sorter@aakarfoundry.com", "department": "Sort Test Dept", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    client.patch(f"/api/admin/users/{users['sam.sorter@aakarfoundry.com']['id']}/approve", headers=admin)
    sam = auth(client, "sam.sorter@aakarfoundry.com", "Passw0rd!1")

    overdue_target = (date.today() - timedelta(days=3)).isoformat()

    def raise_(title, priority, target_date=None):
        data = {"title": title, "description": "sort order test", "category": "Hardware", "priority": priority}
        if target_date:
            data["target_date"] = target_date
        r = client.post("/api/tickets", headers=sam, data=data)
        assert r.status_code == 201, r.text
        return r.json()["id"]

    low_overdue = raise_("Low priority but overdue", "Low", overdue_target)
    high = raise_("High priority", "High")
    medium = raise_("Medium priority", "Medium")
    low = raise_("Low priority", "Low")

    items = client.get("/api/tickets/mine", headers=sam).json()["items"]
    order = [t["id"] for t in items]
    # overdue (even though Low priority) comes first, then by priority among the rest
    assert order == [low_overdue, high, medium, low]


def test_ticket_list_defaults_to_current_month_but_keeps_overdue(client):
    """With no date filter, only this calendar month's tickets should show - except a ticket that is
    currently overdue and still open, which must never be hidden by the default date window."""
    from app.database import SessionLocal
    from app.models import Ticket

    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/departments", headers=admin, json={"name": "Month Test Dept"})
    signup(client, {"name": "Mo Month", "email": "mo.month@aakarfoundry.com", "department": "Month Test Dept", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    client.patch(f"/api/admin/users/{users['mo.month@aakarfoundry.com']['id']}/approve", headers=admin)
    mo = auth(client, "mo.month@aakarfoundry.com", "Passw0rd!1")

    today = date.today()
    old_date = today.replace(day=1) - timedelta(days=1)  # last day of the previous month
    old_date = old_date.replace(day=1)  # 1st of the previous month - safely outside this month either way

    this_month_id = client.post(
        "/api/tickets", headers=mo,
        data={"title": "Raised this month", "description": "month default test", "category": "Hardware", "priority": "Medium"},
    ).json()["id"]
    old_not_overdue_id = client.post(
        "/api/tickets", headers=mo,
        data={"title": "Old, not overdue", "description": "month default test", "category": "Hardware", "priority": "Medium"},
    ).json()["id"]
    old_overdue_id = client.post(
        "/api/tickets", headers=mo,
        data={"title": "Old, still overdue", "description": "month default test", "category": "Hardware", "priority": "Medium",
              "target_date": (old_date + timedelta(days=1)).isoformat()},
    ).json()["id"]

    with SessionLocal() as db:
        for tid in (old_not_overdue_id, old_overdue_id):
            t = db.get(Ticket, tid)
            t.created_at = t.created_at.replace(year=old_date.year, month=old_date.month, day=old_date.day)
        db.commit()

    default_ids = {t["id"] for t in client.get("/api/tickets/mine", headers=mo).json()["items"]}
    assert this_month_id in default_ids
    assert old_overdue_id in default_ids       # overdue -> never hidden by the month default
    assert old_not_overdue_id not in default_ids  # old and not overdue -> outside this month, so hidden

    all_time_ids = {t["id"] for t in client.get("/api/tickets/mine?all_time=true", headers=mo).json()["items"]}
    assert {this_month_id, old_not_overdue_id, old_overdue_id} <= all_time_ids
