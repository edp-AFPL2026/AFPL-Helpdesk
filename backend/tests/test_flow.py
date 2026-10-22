"""
End-to-end smoke test of the whole portal (SQLite + local image storage, no external services).
Run:  pytest -q
"""
import io
import os
import tempfile
from datetime import date, timedelta

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["STORAGE_BACKEND"] = "local"
os.environ["LOCAL_UPLOAD_DIR"] = f"{_tmp}/uploads"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.scripts.seed_admin import create_admin  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:  # runs lifespan -> creates tables
        with SessionLocal() as db:
            create_admin(db, "Admin", "admin@aakarfoundry.com", "Admin@12345")
        yield c


def login(client, email, password):
    r = client.post("/api/auth/login", data={"username": email, "password": password})
    return r


def auth(client, email, password):
    r = login(client, email, password)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def png_bytes(size=(2400, 1600)):
    buf = io.BytesIO()
    Image.new("RGB", size, (58, 96, 156)).save(buf, format="PNG")
    return buf.getvalue()


def test_full_flow(client):
    # ---- signup -> pending -> cannot login
    r = client.post("/api/auth/signup", json={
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

    # ---- PDF (user, support and admin each can print what they can access)
    for h in (user, sup1, admin):
        r = client.get(f"/api/tickets/{t1['id']}/pdf", headers=h)
        assert r.status_code == 200 and r.content.startswith(b"%PDF")
    r = client.get(f"/api/tickets/{t2['id']}/pdf", headers=user)
    assert r.status_code == 200  # includes the screenshot

    # ---- archive instead of delete
    assert client.patch(f"/api/tickets/{t4['id']}/archive", headers=admin).json()["is_archived"] is True
    assert client.get(f"/api/tickets/{t4['id']}", headers=user).status_code == 404
    assert client.get("/api/tickets", headers=admin).json()["total"] == 3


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
        self.store = {}
        self.fail = False

    def files(self):
        return self

    def create(self, body, media_body, fields):
        if self.fail:
            return _Exec(error=RuntimeError("Drive is down"))
        fid = f"fid{len(self.store) + 1}"
        self.store[fid] = {"meta": body, "data": media_body.getbytes(0, media_body.size())}
        return _Exec({"id": fid})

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
    client.post("/api/auth/signup", json={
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
    assert stored["meta"]["parents"] == ["folder123"] and stored["meta"]["name"].endswith(".webp")
    assert stored["data"][:4] == b"RIFF" and len(stored["data"]) < len(png_bytes())  # real WebP, smaller than the PNG
    assert t["image_url"] == f"/api/tickets/{t['id']}/image"                        # never a public Drive link

    # ---- only people who may see the ticket can load the image
    img = client.get(t["image_url"], headers=owner)
    assert img.status_code == 200 and img.headers["content-type"] == "image/webp" and img.content == stored["data"]
    assert client.get(t["image_url"], headers=admin).status_code == 200
    assert client.get(t["image_url"], headers=other).status_code == 404
    assert client.get(t["image_url"]).status_code == 401

    # ---- PDF still embeds the Drive image
    assert client.get(f"/api/tickets/{t['id']}/pdf", headers=owner).content.startswith(b"%PDF")

    # ---- ticket without image: endpoint says 404, nothing uploaded
    r = client.post("/api/tickets", headers=owner, data={
        "title": "No picture", "description": "No image here", "category": "Hardware"})
    assert client.get(f"/api/tickets/{r.json()['id']}/image", headers=owner).status_code == 404
    assert len(fake.store) == 1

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
        client.post("/api/auth/signup", json={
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
    client.post("/api/auth/signup", json={"name": "Meena Rao", "email": "meena@aakarfoundry.com",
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


def test_profile_changes_need_admin_approval(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/auth/signup", json={"name": "Kiran Shah", "email": "kiran@aakarfoundry.com",
                                          "department": "Accounts", "password": "Passw0rd!1"})
    uid = [u for u in client.get("/api/admin/users?status=pending", headers=admin).json() if u["email"] == "kiran@aakarfoundry.com"][0]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    kiran = auth(client, "kiran@aakarfoundry.com", "Passw0rd!1")

    # remote ID saves at once; name / email / department wait for the admin
    r = client.patch("/api/auth/me", headers=kiran, json={
        "remote_id": "123456789", "name": "Kiran S. Shah", "email": "Kiran.Shah@aakarfoundry.com", "department": "Finance"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["user"]["remote_id"] == "123456789"
    assert body["user"]["name"] == "Kiran Shah" and body["user"]["email"] == "kiran@aakarfoundry.com"
    assert body["request"]["status"] == "pending" and body["request"]["email"] == "kiran.shah@aakarfoundry.com"
    assert "approval" in body["message"]

    # taking someone else's email is refused straight away
    assert client.patch("/api/auth/me", headers=kiran, json={"email": "admin@aakarfoundry.com"}).status_code == 409

    # a second submission replaces the first (one waiting request per person)
    r = client.patch("/api/auth/me", headers=kiran, json={"name": "Kiran Shah", "email": "kiran.shah@aakarfoundry.com", "department": "Finance"})
    assert r.json()["request"]["name"] is None  # name unchanged now
    pend = client.get("/api/admin/profile-requests", headers=admin).json()
    mine = [p for p in pend if p["user_id"] == uid]
    assert len(mine) == 1 and mine[0]["old_email"] == "kiran@aakarfoundry.com" and mine[0]["department"] == "Finance"
    assert client.get("/api/admin/profile-requests", headers=kiran).status_code == 403

    # reject: nothing changes, user sees the reason
    rid = mine[0]["id"]
    assert client.patch(f"/api/admin/profile-requests/{rid}/reject", headers=admin, json={"remarks": "Use the official email"}).status_code == 200
    seen = client.get("/api/auth/me/change-request", headers=kiran).json()
    assert seen["status"] == "rejected" and seen["admin_remarks"] == "Use the official email"
    assert client.get("/api/auth/me", headers=kiran).json()["department"] == "Accounts"
    assert client.patch(f"/api/admin/profile-requests/{rid}/approve", headers=admin).status_code == 400  # already decided

    # try again, approve: the details change and the new email works for login
    rid = client.patch("/api/auth/me", headers=kiran, json={"email": "kiran.shah@aakarfoundry.com", "department": "Finance"}).json()["request"]["id"]
    assert client.patch(f"/api/admin/profile-requests/{rid}/approve", headers=admin).status_code == 200
    me = client.get("/api/auth/me", headers=kiran).json()  # the old session still works (token is by id)
    assert me["email"] == "kiran.shah@aakarfoundry.com" and me["department"] == "Finance"
    assert login(client, "kiran.shah@aakarfoundry.com", "Passw0rd!1").status_code == 200
    assert login(client, "kiran@aakarfoundry.com", "Passw0rd!1").status_code == 401
    assert client.get("/api/auth/me/change-request", headers=kiran).json() is None

    # withdraw
    client.patch("/api/auth/me", headers=kiran, json={"name": "K Shah"})
    assert client.delete("/api/auth/me/change-request", headers=kiran).status_code == 200
    assert client.delete("/api/auth/me/change-request", headers=kiran).status_code == 404

    # admin edits apply immediately, can't clash with another email, and clear any waiting request
    client.patch("/api/auth/me", headers=kiran, json={"name": "Kiran Waiting"})
    assert client.patch(f"/api/admin/users/{uid}", headers=admin, json={"email": "admin@aakarfoundry.com"}).status_code == 409
    r = client.patch(f"/api/admin/users/{uid}", headers=admin, json={"name": "Kiran Shah", "email": "kiran.finance@aakarfoundry.com"})
    assert r.status_code == 200 and r.json()["email"] == "kiran.finance@aakarfoundry.com"
    assert [p for p in client.get("/api/admin/profile-requests", headers=admin).json() if p["user_id"] == uid] == []
    assert client.patch(f"/api/admin/users/{uid}", headers=kiran, json={"name": "X Y"}).status_code == 403

    # an admin's own edits need no approval
    r = client.patch("/api/auth/me", headers=admin, json={"department": "IT Department"})
    assert r.json()["request"] is None and r.json()["user"]["department"] == "IT Department"
