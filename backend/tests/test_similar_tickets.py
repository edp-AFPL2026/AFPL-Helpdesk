"""
"Have we solved this before?" - similar-ticket suggestions.

Covers the whole loop: support writes a solution when closing -> a later, similar ticket makes the
requester get that solution automatically -> support opening the new ticket sees only SOLVED look-alikes.
The `client` fixture comes from conftest.py.
"""
from tests.test_flow import auth

PRINTER_TITLE = "Shared printer shows offline after power cut"
PRINTER_DESC = "The shared printer on the first floor says offline and nothing prints since the power cut."
PRINTER_FIX = "Restart the Print Spooler service, then remove and re-add the printer using its IP address."


def _user(client, admin, name, email):
    r = client.post("/api/admin/users", headers=admin, json={
        "name": name, "email": email, "department": "Production", "password": "Passw0rd!1"})
    assert r.status_code == 201, r.text
    return auth(client, email, "Passw0rd!1")


def _raise(client, who, title, desc, category="Network"):
    r = client.post("/api/tickets", headers=who, data={
        "title": title, "description": desc, "category": category, "priority": "Medium",
        "target_date": "2030-01-01"})
    assert r.status_code == 201, r.text
    return r.json()


def _close(client, admin, ticket, resolution=None):
    body = {"status": "Closed"}
    if resolution is not None:
        body["resolution"] = resolution
    r = client.patch(f"/api/tickets/{ticket['id']}/status", headers=admin, json=body)
    assert r.status_code == 200, r.text
    return r.json()


def test_solved_tickets_become_suggestions_and_reach_the_requester(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    first = _user(client, admin, "Sima Rao", "sima.similar@aakarfoundry.com")
    second = _user(client, admin, "Tarun Bhat", "tarun.similar@aakarfoundry.com")

    # support member of our own, so we can check what support sees
    r = client.post("/api/admin/support", headers=admin, json={
        "name": "Sup Similar", "email": "sup.similar@aakarfoundry.com", "department": "IT",
        "password": "Support@123", "sub_types": ["Network"]})
    assert r.status_code == 201, r.text
    support_id = r.json()["id"]
    support = auth(client, "sup.similar@aakarfoundry.com", "Support@123")

    # ---- 1. nothing solved yet -> nothing to suggest
    assert client.post("/api/tickets/suggest", headers=second, json={
        "title": PRINTER_TITLE, "description": PRINTER_DESC, "category": "Network"}).json() == []

    # ---- 2. a ticket is solved WITH a written solution; the solution is stored on it
    old = _raise(client, first, PRINTER_TITLE, PRINTER_DESC)
    closed = _close(client, admin, old, PRINTER_FIX)
    assert closed["resolution"] == PRINTER_FIX and closed["resolved_by_name"] == "Admin"

    # ---- 3. live suggestions while someone is still typing a similar problem
    hits = client.post("/api/tickets/suggest", headers=second, json={
        "title": "Printer offline", "description": "Our first floor printer is offline, cannot print", "category": "Network"})
    assert hits.status_code == 200
    hits = hits.json()
    assert len(hits) == 1 and hits[0]["code"] == old["code"]
    assert hits[0]["solution"] == PRINTER_FIX and hits[0]["source"] == "resolution"
    assert hits[0]["matched_terms"] and 0.3 <= hits[0]["score"] <= 1
    # privacy: nobody's name, department or description rides along with a suggestion
    assert not ({"raised_by_name", "department", "description", "raised_by"} & set(hits[0]))

    # ---- 4. raising the similar ticket pushes the solution to the requester automatically
    new = _raise(client, second, "Printer offline", "Our first floor printer is offline, cannot print")
    bell = client.get("/api/notifications", headers=second).json()["items"]
    pushed = [n for n in bell if "solved something like this" in n["title"]]
    assert len(pushed) == 1 and "Print Spooler" in pushed[0]["message"]
    assert pushed[0]["link"] == f"/tickets/{new['id']}"

    # ---- 5. support, opening the new ticket, sees the solved look-alike and how it was fixed
    if (new["assigned_to"] or {}).get("id") != support_id:  # auto-assignment may have picked another Network member
        assert client.patch(f"/api/tickets/{new['id']}/reassign", headers=admin, json={"to_user_id": support_id}).status_code == 200
    related = client.get(f"/api/tickets/{new['id']}/related", headers=support)
    assert related.status_code == 200
    assert [m["code"] for m in related.json()] == [old["code"]]
    assert related.json()[0]["solution"] == PRINTER_FIX

    # ---- 6. only SOLVED tickets are ever suggested: a third, still-open look-alike never appears
    third = _raise(client, first, "Printer offline again", "First floor printer offline again, cannot print")
    ids = [m["code"] for m in client.get(f"/api/tickets/{new['id']}/related", headers=admin).json()]
    assert third["code"] not in ids and new["code"] not in ids

    # ---- 7. a ticket is never suggested to itself, and the requester can see the same list on their ticket
    assert [m["code"] for m in client.get(f"/api/tickets/{old['id']}/related", headers=admin).json()] == []
    assert [m["code"] for m in client.get(f"/api/tickets/{new['id']}/related", headers=second).json()] == [old["code"]]

    # ---- 8. strangers cannot read the related list of someone else's ticket
    assert client.get(f"/api/tickets/{new['id']}/related", headers=first).status_code == 404


def test_unrelated_or_thin_text_suggests_nothing_and_never_blocks_a_ticket(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    user = _user(client, admin, "Uma Nair", "uma.similar@aakarfoundry.com")

    # a closed, solved ticket exists (from the other test or this one) - make sure at least one does
    solved = _raise(client, user, "Spooler crash on accounts printer", "Accounts printer spooler crashes every morning")
    _close(client, admin, solved, "Clear the spool folder and restart the spooler service each morning until the driver is updated.")

    # completely different topic -> nothing
    assert client.post("/api/tickets/suggest", headers=user, json={
        "title": "Need access to the ERP purchase module", "description": "Please enable purchase order approval rights",
        "category": "Software"}).json() == []
    # one coincidental word is never enough
    assert client.post("/api/tickets/suggest", headers=user, json={
        "title": "Printer", "description": "", "category": "Network"}).json() == []
    # empty form while typing is fine, not an error
    assert client.post("/api/tickets/suggest", headers=user, json={"title": "", "description": ""}).json() == []

    # an unrelated ticket is raised normally, with no "solved before" push
    t = _raise(client, user, "Need access to the ERP purchase module", "Please enable purchase order approval rights", "Software")
    bell = client.get("/api/notifications", headers=user).json()["items"]
    assert not [n for n in bell if n["link"] == f"/tickets/{t['id']}" and "solved something like this" in n["title"]]


def test_old_tickets_without_a_resolution_fall_back_to_the_support_comment(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    user = _user(client, admin, "Vik Shah", "vik.similar@aakarfoundry.com")

    # closed WITHOUT a resolution but with a support/admin comment in the thread -> that comment is the solution
    with_comment = _raise(client, user, "Biometric attendance machine not syncing", "Biometric attendance machine stopped syncing punches to server")
    assert client.post(f"/api/tickets/{with_comment['id']}/comments", headers=admin, json={
        "text": "Machine had a stale IP lease; set a static IP and punches synced again."}).status_code == 201
    _close(client, admin, with_comment)  # no resolution given

    # closed with neither a resolution nor any helpful comment -> nothing reusable, so never suggested
    no_fix = _raise(client, user, "Intercom extension buzzing noise", "Intercom extension in stores gives a buzzing noise on every call")
    _close(client, admin, no_fix)

    hits = client.post("/api/tickets/suggest", headers=user, json={
        "title": "Attendance machine not syncing", "description": "Biometric machine is not syncing punches", "category": "Network"}).json()
    assert [h["code"] for h in hits] == [with_comment["code"]]
    assert hits[0]["source"] == "comment" and "static IP" in hits[0]["solution"]

    assert client.post("/api/tickets/suggest", headers=user, json={
        "title": "Intercom buzzing noise on calls", "description": "Intercom in stores buzzing noise every call", "category": "Network"}).json() == []
