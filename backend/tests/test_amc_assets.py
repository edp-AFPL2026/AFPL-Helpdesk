"""
AMC / IT Asset Management module - standalone from ticketing (no link to tickets on purpose).
The `client` fixture comes from conftest.py (session-scoped, auto-discovered by pytest - no
import needed); only the `auth`/`signup` helpers are imported from test_flow.py.
"""
import io
from datetime import date, timedelta

from tests.test_flow import auth, signup


def test_vendor_crud_and_search(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")

    r = client.post("/api/vendors", headers=admin, json={
        "name": "CoolAir Services", "sap_code": "SAP-VD-001", "vendor_type": "amc_provider", "services": ["AC", "UPS"],
        "contact_name": "Ramesh", "phone": "9876543210", "email": "ramesh@coolair.example",
        "gstin": "27ABCDE1234F1Z5", "payment_terms": "Net 30",
    })
    assert r.status_code == 201, r.text
    v = r.json()
    assert v["code"].startswith("VD")  # system-generated vendor code, e.g. VD001 - separate from the SAP code
    assert v["services"] == ["AC", "UPS"]
    assert v["status"] == "active"
    vid = v["id"]

    # search by name
    found = client.get("/api/vendors?q=coolair", headers=admin).json()
    assert any(x["id"] == vid for x in found)

    # update: rename, change services, blacklist
    r = client.patch(f"/api/vendors/{vid}", headers=admin, json={
        "services": ["AC"], "status": "blacklisted",
    })
    assert r.status_code == 200, r.text
    updated = r.json()
    assert updated["services"] == ["AC"]
    assert updated["status"] == "blacklisted"

    # non-admin cannot reach vendors at all
    client.post("/api/departments", headers=admin, json={"name": "Vendor Test Dept"})
    from tests.test_flow import signup
    signup(client, {"name": "Vera Viewer", "email": "vera@aakarfoundry.com", "department": "Vendor Test Dept", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    client.patch(f"/api/admin/users/{users['vera@aakarfoundry.com']['id']}/approve", headers=admin)
    vera = auth(client, "vera@aakarfoundry.com", "Passw0rd!1")
    assert client.get("/api/vendors", headers=vera).status_code == 403


def test_asset_lifecycle_logs_history(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/departments", headers=admin, json={"name": "Asset Test Dept"})
    from tests.test_flow import signup
    signup(client, {"name": "Arjun Asset", "email": "arjun.asset@aakarfoundry.com", "department": "Asset Test Dept", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    arjun_id = users["arjun.asset@aakarfoundry.com"]["id"]
    client.patch(f"/api/admin/users/{arjun_id}/approve", headers=admin)

    vendor_id = client.post("/api/vendors", headers=admin, json={"name": "Dell Direct", "sap_code": "SAP-VD-002", "vendor_type": "supplier"}).json()["id"]

    r = client.post("/api/assets", headers=admin, json={
        "type": "Laptop", "brand": "Dell", "model": "Latitude 5440", "serial_number": "SN-0001",
        "sap_product_code": "SAP-LAP-001", "vendor_id": vendor_id, "purchase_cost": 65000, "status": "in_store",
    })
    assert r.status_code == 201, r.text
    asset = r.json()
    assert asset["tag"].startswith("AST-")
    assert asset["status"] == "in_store"
    assert asset["sap_product_code"] == "SAP-LAP-001"
    aid = asset["id"]

    # assign it -> status flips to in_use automatically, and it's logged
    r = client.patch(f"/api/assets/{aid}/assign", headers=admin, json={"assigned_to_id": arjun_id, "department": "Asset Test Dept", "location": "3rd floor"})
    assert r.status_code == 200, r.text
    a = r.json()
    assert a["status"] == "in_use"
    assert a["assigned_to"]["id"] == arjun_id
    assert a["department"] == "Asset Test Dept"

    detail = client.get(f"/api/assets/{aid}", headers=admin).json()
    events = [h["event"] for h in detail["history"]]
    assert any("Added to inventory" in e for e in events)
    assert any("Assigned to Arjun Asset" in e for e in events)
    assert any("Moved to department" in e for e in events)
    assert any("Moved to 3rd floor" in e for e in events)

    # my-assets widget: Arjun sees it in his own login while it's assigned to him
    arjun_auth = auth(client, "arjun.asset@aakarfoundry.com", "Passw0rd!1")
    mine = client.get("/api/assets/mine", headers=arjun_auth).json()
    assert any(x["id"] == aid for x in mine)

    # HOD of the same department sees it too, with who's using it - read only
    signup(client, {"name": "Harish HOD", "email": "harish.hod@aakarfoundry.com", "department": "Asset Test Dept", "password": "Passw0rd!1"})
    users2 = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    harish_id = users2["harish.hod@aakarfoundry.com"]["id"]
    client.patch(f"/api/admin/users/{harish_id}/approve", headers=admin)
    client.patch(f"/api/admin/users/{harish_id}/role", headers=admin, json={"role": "hod"})
    harish_auth = auth(client, "harish.hod@aakarfoundry.com", "Passw0rd!1")
    dept_assets = client.get("/api/assets/department", headers=harish_auth).json()
    dept_row = next(x for x in dept_assets if x["id"] == aid)
    assert dept_row["assigned_to"]["id"] == arjun_id
    assert client.post("/api/assets", headers=harish_auth, json={"type": "x"}).status_code == 403

    # explicit status change (e.g. sent for repair, or an ordered-but-not-arrived item) is logged too
    r = client.patch(f"/api/assets/{aid}/status", headers=admin, json={"status": "under_repair"})
    assert r.status_code == 200
    assert r.json()["status"] == "under_repair"
    r = client.patch(f"/api/assets/{aid}/status", headers=admin, json={"status": "expired"})
    assert r.status_code == 200
    assert r.json()["status"] == "expired"

    # unassign -> back to in_store automatically
    r = client.patch(f"/api/assets/{aid}/assign", headers=admin, json={"assigned_to_id": None})
    assert r.status_code == 200
    assert r.json()["status"] == "in_store"
    assert r.json()["assigned_to"] is None

    detail2 = client.get(f"/api/assets/{aid}", headers=admin).json()
    events2 = [h["event"] for h in detail2["history"]]
    assert any("Unassigned from Arjun Asset" in e for e in events2)

    # list filters work
    listed = client.get(f"/api/assets?type=Laptop&status=in_store", headers=admin).json()
    assert any(x["id"] == aid for x in listed["items"])

    # a fresh "upcoming" (ordered, not yet received) asset shows up in the dashboard counts
    client.post("/api/assets", headers=admin, json={"type": "Monitor", "sap_product_code": "SAP-MON-01", "status": "upcoming"})
    dash = client.get("/api/assets/dashboard", headers=admin).json()
    assert dash["total_assets"] >= 2
    assert any(s["status"] == "upcoming" for s in dash["by_status"])
    assert any(t["type"] == "Laptop" for t in dash["by_type"])


def test_amc_contract_expiry_renewal_and_visits(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    vendor_id = client.post("/api/vendors", headers=admin, json={"name": "CoolAir AMC Co", "sap_code": "SAP-VD-003", "vendor_type": "amc_provider"}).json()["id"]
    asset_id = client.post("/api/assets", headers=admin, json={
        "type": "AC", "brand": "Daikin", "sap_product_code": "SAP-AC-01", "vendor_id": vendor_id,
    }).json()["id"]

    today = date.today()

    # an already-expired contract
    r = client.post("/api/amc", headers=admin, json={
        "vendor_id": vendor_id, "title": "AC AMC - Expired", "sap_code": "SAP-AMC-01", "start_date": (today - timedelta(days=400)).isoformat(),
        "end_date": (today - timedelta(days=5)).isoformat(), "annual_cost": 24000,
        "reminder_emails": "amc-alerts@aakarfoundry.com",
    })
    assert r.status_code == 201, r.text
    expired = r.json()
    assert expired["code"].startswith("AMC-")
    assert expired["is_expired"] is True
    assert expired["is_expiring_soon"] is False

    # a contract expiring soon (within the 30-day window), covering the asset created above - multiple assets allowed
    r = client.post("/api/amc", headers=admin, json={
        "vendor_id": vendor_id, "title": "AC AMC - Expiring Soon", "sap_code": "SAP-AMC-02", "start_date": (today - timedelta(days=330)).isoformat(),
        "end_date": (today + timedelta(days=10)).isoformat(), "annual_cost": 24000, "visits_included": 4,
        "asset_ids": [asset_id], "reminder_emails": "amc-alerts@aakarfoundry.com, vendor@coolair.example",
    })
    assert r.status_code == 201, r.text
    soon = r.json()
    assert soon["is_expired"] is False
    assert soon["is_expiring_soon"] is True
    assert [a["id"] for a in soon["assets"]] == [asset_id]
    assert soon["assets"][0]["sap_product_code"] == "SAP-AC-01"
    soon_id = soon["id"]

    # a healthy, far-from-expiry contract
    r = client.post("/api/amc", headers=admin, json={
        "vendor_id": vendor_id, "title": "AC AMC - Healthy", "sap_code": "SAP-AMC-03", "start_date": today.isoformat(),
        "end_date": (today + timedelta(days=300)).isoformat(), "reminder_emails": "amc-alerts@aakarfoundry.com",
    })
    assert r.status_code == 201
    assert r.json()["is_expiring_soon"] is False

    # end date must be after start date
    r = client.post("/api/amc", headers=admin, json={
        "vendor_id": vendor_id, "title": "Bad dates", "start_date": today.isoformat(), "end_date": today.isoformat(),
    })
    assert r.status_code == 422

    # the expiring_soon filter picks out exactly the one that qualifies
    filtered = client.get("/api/amc?expiring_soon=true", headers=admin).json()
    ids = {c["id"] for c in filtered["items"]}
    assert soon_id in ids
    assert expired["id"] not in ids

    # log a service visit against the expiring-soon contract
    r = client.post(f"/api/amc/{soon_id}/visits", headers=admin, json={
        "visit_date": today.isoformat(), "technician": "Suresh", "work_done": "Quarterly AC servicing, gas top-up",
    })
    assert r.status_code == 201, r.text
    assert r.json()["technician"] == "Suresh"

    detail = client.get(f"/api/amc/{soon_id}", headers=admin).json()
    assert len(detail["visits"]) == 1

    # a bill can be attached (stored the same way ticket files are - local or Drive, under its own subfolder)
    bill = io.BytesIO(b"%PDF-1.4 fake bill content")
    r = client.post(
        f"/api/amc/{soon_id}/attachments", headers=admin,
        files={"file": ("bill.pdf", bill, "application/pdf")},
    )
    assert r.status_code == 201, r.text
    att = r.json()
    assert att["filename"] == "bill.pdf"
    r = client.get(f"/api/amc/{soon_id}/attachments/{att['id']}", headers=admin)
    assert r.status_code == 200
    assert r.content.startswith(b"%PDF")

    # the contract's own history log picked up creation, the visit and the bill
    detail = client.get(f"/api/amc/{soon_id}", headers=admin).json()
    assert len(detail["attachments"]) == 1
    hist_events = [h["event"] for h in detail["history"]]
    assert any("created" in e.lower() for e in hist_events)
    assert any("visit" in e.lower() for e in hist_events)
    assert any("bill attached" in e.lower() for e in hist_events)

    # renew it: old one flips to 'renewed', a fresh contract is created pointing back at it, assets carry over
    r = client.post(f"/api/amc/{soon_id}/renew", headers=admin, json={
        "start_date": (today + timedelta(days=11)).isoformat(), "end_date": (today + timedelta(days=376)).isoformat(),
    })
    assert r.status_code == 201, r.text
    renewed = r.json()
    assert renewed["renewed_from_id"] == soon_id
    assert renewed["title"] == "AC AMC - Expiring Soon"
    assert renewed["vendor"]["id"] == vendor_id
    assert [a["id"] for a in renewed["assets"]] == [asset_id]

    old_after = client.get(f"/api/amc/{soon_id}", headers=admin).json()
    assert old_after["status"] == "renewed"
    assert any("renewed" in h["event"].lower() for h in old_after["history"])


def test_asset_manager_permission_grants_full_module_access(client):
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/departments", headers=admin, json={"name": "Perm Test Dept"})
    signup(client, {"name": "Priya Permission", "email": "priya.perm@aakarfoundry.com", "department": "Perm Test Dept", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    priya_id = users["priya.perm@aakarfoundry.com"]["id"]
    client.patch(f"/api/admin/users/{priya_id}/approve", headers=admin)
    priya = auth(client, "priya.perm@aakarfoundry.com", "Passw0rd!1")

    # before the grant: an ordinary user cannot touch Vendors / Assets / AMC
    assert client.get("/api/vendors", headers=priya).status_code == 403
    assert client.get("/api/assets", headers=priya).status_code == 403
    assert client.get("/api/amc", headers=priya).status_code == 403

    r = client.patch(f"/api/admin/users/{priya_id}/asset-manager", headers=admin, json={"enabled": True})
    assert r.status_code == 200, r.text
    assert r.json()["is_asset_manager"] is True

    # the permission is picked up on her very next call (no re-login needed: the role check re-reads the DB)
    assert client.get("/api/vendors", headers=priya).status_code == 200
    v = client.post("/api/vendors", headers=priya, json={"name": "Priya's Vendor", "sap_code": "SAP-VD-004", "vendor_type": "supplier"})
    assert v.status_code == 201, v.text
    a = client.post("/api/assets", headers=priya, json={"type": "Keyboard", "sap_product_code": "SAP-KB-01", "vendor_id": v.json()["id"]})
    assert a.status_code == 201, a.text

    # removing it locks her out again
    client.patch(f"/api/admin/users/{priya_id}/asset-manager", headers=admin, json={"enabled": False})
    assert client.get("/api/vendors", headers=priya).status_code == 403


def test_narrow_asset_amc_permissions(client):
    """An admin can grant "Create IT assets" / "Create AMC contracts" to an ordinary user WITHOUT making
    them a full asset manager - they still cannot touch Vendors, cannot edit/delete existing assets or
    contracts, and cannot see anyone else's assets. Viewing the full detail of one's OWN assigned asset is
    never gated by a permission - every role can always do that."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/departments", headers=admin, json={"name": "Narrow Perm Dept"})
    signup(client, {"name": "Nikhil Narrow", "email": "nikhil.narrow@aakarfoundry.com", "department": "Narrow Perm Dept", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    uid = users["nikhil.narrow@aakarfoundry.com"]["id"]
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    nikhil = auth(client, "nikhil.narrow@aakarfoundry.com", "Passw0rd!1")

    # before any grant: nothing IT-asset related is reachable
    assert client.get("/api/assets", headers=nikhil).status_code == 403
    assert client.get("/api/amc", headers=nikhil).status_code == 403

    r = client.patch(
        f"/api/admin/users/{uid}/permissions", headers=admin,
        json={"can_view_asset_details": True, "can_create_assets": True, "can_create_amc": True},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["can_view_asset_details"] is True
    assert body["can_create_assets"] is True
    assert body["can_create_amc"] is True

    # the grant round-trips through the user list / login response too (UserOut), not just this response
    me = client.get("/api/auth/me", headers=nikhil).json()
    assert me["can_create_assets"] is True and me["can_create_amc"] is True

    # can now browse the asset inventory (needed to pick assets for an AMC contract) and create an asset
    assert client.get("/api/assets", headers=nikhil).status_code == 200
    a = client.post("/api/assets", headers=nikhil, json={"type": "Mouse", "sap_product_code": "SAP-MS-01"})
    assert a.status_code == 201, a.text
    asset_id = a.json()["id"]

    # but editing/deleting an existing asset, or managing vendors, is still out of reach
    assert client.patch(f"/api/assets/{asset_id}", headers=nikhil, json={"notes": "nope"}).status_code == 403
    assert client.delete(f"/api/assets/{asset_id}", headers=nikhil).status_code == 403
    assert client.get("/api/vendors", headers=nikhil).status_code == 403

    # can create an AMC contract covering that asset
    vendor_id = client.post("/api/vendors", headers=admin, json={"name": "Narrow Perm Vendor", "sap_code": "SAP-VD-005", "vendor_type": "amc_provider"}).json()["id"]
    form = {
        "vendor_id": str(vendor_id), "asset_ids": str(asset_id), "sap_code": "SAP-AMC-04",
        "start_date": date.today().isoformat(), "end_date": (date.today() + timedelta(days=365)).isoformat(),
        "reminder_emails": "amc-alerts@aakarfoundry.com",
    }
    c = client.post("/api/amc/create-with-attachment", headers=nikhil, data=form)
    assert c.status_code == 201, c.text
    contract_id = c.json()["id"]

    # but renewing/deleting that contract is still out of reach
    assert client.delete(f"/api/amc/{contract_id}", headers=nikhil).status_code == 403

    # assign the asset to herself and confirm "My Assets" (her own view, scoped to her own assets) works
    client.patch(f"/api/assets/{asset_id}/assign", headers=admin, json={"assigned_to_id": uid})
    mine = client.get("/api/assets/mine", headers=nikhil).json()
    assert [a["id"] for a in mine] == [asset_id]
    detail = client.get(f"/api/assets/mine/{asset_id}", headers=nikhil)
    assert detail.status_code == 200, detail.text
    assert detail.json()["id"] == asset_id

    my_contracts = client.get("/api/amc/mine", headers=nikhil).json()
    assert [c["id"] for c in my_contracts] == [contract_id]
    my_detail = client.get(f"/api/amc/mine/{contract_id}", headers=nikhil)
    assert my_detail.status_code == 200, my_detail.text
    assert [a["id"] for a in my_detail.json()["assets"]] == [asset_id]

    # someone else's "My Assets" never sees Nikhil's asset or contract
    client.post("/api/departments", headers=admin, json={"name": "Narrow Perm Dept 2"})
    signup(client, {"name": "Other Narrow", "email": "other.narrow@aakarfoundry.com", "department": "Narrow Perm Dept 2", "password": "Passw0rd!1"})
    other_id = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}["other.narrow@aakarfoundry.com"]["id"]
    client.patch(f"/api/admin/users/{other_id}/approve", headers=admin)
    other = auth(client, "other.narrow@aakarfoundry.com", "Passw0rd!1")
    assert client.get("/api/assets/mine", headers=other).json() == []
    assert client.get("/api/amc/mine", headers=other).json() == []
    assert client.get(f"/api/assets/mine/{asset_id}", headers=other).status_code == 404
    assert client.get(f"/api/amc/mine/{contract_id}", headers=other).status_code == 404

    # can_view_asset_details is accepted but no longer does anything - full detail of one's own assigned
    # asset is always reachable regardless of this flag
    client.patch(
        f"/api/admin/users/{uid}/permissions", headers=admin,
        json={"can_view_asset_details": False, "can_create_assets": True, "can_create_amc": True},
    )
    assert client.get("/api/assets/mine", headers=nikhil).status_code == 200
    assert client.get(f"/api/assets/mine/{asset_id}", headers=nikhil).status_code == 200


def test_asset_and_amc_category_routes_removed(client):
    """The "Asset & AMC Groups" taxonomy feature was removed at the user's request - its endpoints should
    no longer be reachable (the router is unmounted), even though the underlying tables still exist."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    assert client.get("/api/asset-categories", headers=admin).status_code == 404
    assert client.get("/api/amc-categories", headers=admin).status_code == 404


def test_asset_extended_fields_and_attachments(client):
    """The fields added for the separate Add/Edit Asset form page - technical details, invoice/warranty
    dates and attachments - round-trip through create, create-with-attachment, update and the asset's own
    attachment endpoints."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")

    # plain JSON create still accepts every new field
    r = client.post("/api/assets", headers=admin, json={
        "type": "Desktop", "sap_product_code": "SAP-DT-01", "invoice_no": "INV-1001", "warranty_start": "2025-01-01", "warranty_end": "2027-01-01",
        "os_name": "Windows 11 Pro",
        "license_key": "ABCDE-12345",
    })
    assert r.status_code == 201, r.text
    a = r.json()
    assert a["invoice_no"] == "INV-1001"
    assert a["warranty_start"] == "2025-01-01"
    assert a["os_name"] == "Windows 11 Pro"
    aid = a["id"]

    # the Add Asset page's own endpoint: multipart, with an optional attachment in the same submission
    r = client.post(
        "/api/assets/create-with-attachment", headers=admin,
        data={"type": "Monitor", "sap_product_code": "SAP-MON-02", "invoice_no": "INV-2002", "status": "in_store"},
        files={"file": ("invoice.pdf", b"%PDF-1.4 fake invoice", "application/pdf")},
    )
    assert r.status_code == 201, r.text
    created = r.json()
    cid = created["id"]
    assert created["invoice_no"] == "INV-2002"

    detail = client.get(f"/api/assets/{cid}", headers=admin).json()
    assert len(detail["attachments"]) == 1
    att = detail["attachments"][0]
    assert att["content_type"] == "application/pdf"

    dl = client.get(f"/api/assets/{cid}/attachments/{att['id']}", headers=admin)
    assert dl.status_code == 200
    assert dl.content.startswith(b"%PDF")

    # updating an existing asset's new fields
    r = client.patch(f"/api/assets/{aid}", headers=admin, json={"license_key": "NEW-KEY-999"})
    assert r.status_code == 200, r.text
    assert r.json()["license_key"] == "NEW-KEY-999"

    # a second attachment added after creation, then removed
    r = client.post(
        f"/api/assets/{aid}/attachments", headers=admin,
        files={"file": ("warranty.pdf", b"%PDF-1.4 fake warranty card", "application/pdf")},
    )
    assert r.status_code == 201, r.text
    att2_id = r.json()["id"]
    r = client.delete(f"/api/assets/{aid}/attachments/{att2_id}", headers=admin)
    assert r.status_code == 200, r.text
    assert client.get(f"/api/assets/{aid}", headers=admin).json()["attachments"] == []

    # assigning sets an assigned date; unassigning clears it
    client.post("/api/departments", headers=admin, json={"name": "Extended Fields Dept"})
    signup(client, {"name": "Priya Fields", "email": "priya.fields@aakarfoundry.com", "department": "Extended Fields Dept", "password": "Passw0rd!1"})
    users = {u["email"]: u for u in client.get("/api/admin/users", headers=admin).json()}
    priya_id = users["priya.fields@aakarfoundry.com"]["id"]
    client.patch(f"/api/admin/users/{priya_id}/approve", headers=admin)
    r = client.patch(f"/api/assets/{aid}/assign", headers=admin, json={"assigned_to_id": priya_id})
    assert r.status_code == 200, r.text
    assert r.json()["assigned_date"] == date.today().isoformat()
    r = client.patch(f"/api/assets/{aid}/assign", headers=admin, json={"assigned_to_id": None})
    assert r.json()["assigned_date"] is None


def test_amc_contract_extended_fields(client):
    """contract_no / renewal_date / payment_terms - added for the separate Add/Edit AMC form page."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    vendor_id = client.post("/api/vendors", headers=admin, json={"name": "Carrier AC Services", "sap_code": "SAP-VD-006", "vendor_type": "amc_provider"}).json()["id"]
    other_vendor_id = client.post("/api/vendors", headers=admin, json={"name": "Blue Star Services", "sap_code": "SAP-VD-007", "vendor_type": "amc_provider"}).json()["id"]

    # the AMC number is previewed before creation, and looks like "AMC-1001" - no company prefix
    preview = client.get("/api/amc/next-code", headers=admin).json()
    assert preview["code"].startswith("AMC-")

    # reminder_emails is required - missing it is rejected
    r = client.post(
        "/api/amc/create-with-attachment", headers=admin,
        data={"vendor_id": str(vendor_id), "start_date": "2025-01-01", "end_date": "2026-01-01"},
    )
    assert r.status_code == 422

    # and a malformed address in the comma-separated list is rejected too
    r = client.post(
        "/api/amc/create-with-attachment", headers=admin,
        data={
            "vendor_id": str(vendor_id), "sap_code": "SAP-AMC-05", "start_date": "2025-01-01", "end_date": "2026-01-01",
            "reminder_emails": "not-an-email",
        },
    )
    assert r.status_code == 400

    r = client.post(
        "/api/amc/create-with-attachment", headers=admin,
        data={
            "vendor_id": str(vendor_id), "contract_no": "PO-5591", "sap_code": "SAP-AMC-77", "start_date": "2025-01-01", "end_date": "2026-01-01",
            "renewal_date": "2025-12-01", "annual_cost": "24000", "payment_terms": "Quarterly",
            "reminder_emails": "amc-alerts@aakarfoundry.com, carrier.support@example.com",
        },
    )
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["contract_no"] == "PO-5591"
    assert c["sap_code"] == "SAP-AMC-77"
    assert c["renewal_date"] == "2025-12-01"
    assert c["payment_terms"] == "Quarterly"
    assert c["reminder_emails"] == "amc-alerts@aakarfoundry.com, carrier.support@example.com"
    assert c["code"] == preview["code"]  # the previewed number matched the one actually assigned
    cid = c["id"]

    r = client.patch(f"/api/amc/{cid}", headers=admin, json={"contract_no": "PO-5591-A", "payment_terms": "Net 30", "sap_code": "SAP-AMC-78"})
    assert r.status_code == 200, r.text
    assert r.json()["contract_no"] == "PO-5591-A"
    assert r.json()["payment_terms"] == "Net 30"
    assert r.json()["sap_code"] == "SAP-AMC-78"

    # updating the reminder email list is validated the same way
    r = client.patch(f"/api/amc/{cid}", headers=admin, json={"reminder_emails": "bad-address"})
    assert r.status_code == 422
    r = client.patch(f"/api/amc/{cid}", headers=admin, json={"reminder_emails": "new-alerts@aakarfoundry.com"})
    assert r.status_code == 200, r.text
    assert r.json()["reminder_emails"] == "new-alerts@aakarfoundry.com"

    # the vendor can be changed from the Edit AMC form, and it's recorded in this contract's own history
    r = client.patch(f"/api/amc/{cid}", headers=admin, json={"vendor_id": other_vendor_id})
    assert r.status_code == 200, r.text
    assert r.json()["vendor"]["id"] == other_vendor_id
    detail = client.get(f"/api/amc/{cid}", headers=admin).json()
    assert any("vendor changed from Carrier AC Services to Blue Star Services" in h["event"] for h in detail["history"])
    # and earlier edits (contract number, payment terms, SAP code, reminder emails) are all in the same history


def test_amc_history_logs_only_the_fields_that_actually_changed(client):
    """The Edit AMC form resends every field on every save, changed or not (it has no way to send a
    partial diff). A "changed" entry - and a write to the column at all - must only happen when the new
    value actually differs from what's already saved, or every save would log "Updated: <every field>"
    regardless of what the person actually touched, making the history page useless for seeing what
    changed in a given edit."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    vendor_id = client.post("/api/vendors", headers=admin, json={"name": "History Test Vendor", "sap_code": "SAP-VD-HIST", "vendor_type": "amc_provider"}).json()["id"]
    c = client.post(
        "/api/amc/create-with-attachment", headers=admin,
        data={
            "vendor_id": str(vendor_id), "contract_no": "PO-HIST-1", "sap_code": "SAP-AMC-HIST",
            "start_date": "2025-01-01", "end_date": "2026-01-01", "payment_terms": "Net 30",
            "reminder_emails": "hist-alerts@aakarfoundry.com",
        },
    )
    assert c.status_code == 201, c.text
    cid = c.json()["id"]

    # resend the exact same payload (as the Edit form would on an unchanged save) - nothing changed, so
    # no new history line is added at all
    before = client.get(f"/api/amc/{cid}", headers=admin).json()["history"]
    same = client.patch(
        f"/api/amc/{cid}", headers=admin,
        json={
            "vendor_id": vendor_id, "contract_no": "PO-HIST-1", "sap_code": "SAP-AMC-HIST",
            "contract_type": None, "asset_ids": [], "start_date": "2025-01-01", "end_date": "2026-01-01",
            "renewal_date": None, "annual_cost": None, "payment_terms": "Net 30", "visits_included": None,
            "reminder_days": None, "reminder_emails": "hist-alerts@aakarfoundry.com", "notes": None,
        },
    )
    assert same.status_code == 200, same.text
    after = client.get(f"/api/amc/{cid}", headers=admin).json()["history"]
    assert len(after) == len(before)

    # now change exactly one field in that same full payload - only THAT field is logged
    r = client.patch(
        f"/api/amc/{cid}", headers=admin,
        json={
            "vendor_id": vendor_id, "contract_no": "PO-HIST-1", "sap_code": "SAP-AMC-HIST",
            "contract_type": None, "asset_ids": [], "start_date": "2025-01-01", "end_date": "2026-01-01",
            "renewal_date": None, "annual_cost": None, "payment_terms": "Quarterly", "visits_included": None,
            "reminder_days": None, "reminder_emails": "hist-alerts@aakarfoundry.com", "notes": None,
        },
    )
    assert r.status_code == 200, r.text
    history = client.get(f"/api/amc/{cid}", headers=admin).json()["history"]  # oldest first
    newest = history[-1]["event"]
    assert newest == "Updated: payment terms", newest


def test_asset_vendor_amc_export(client):
    """The Export buttons on the Assets/Vendors/AMC list pages each download a readable .xlsx of every
    row - just a smoke test that the endpoints are wired up and return real spreadsheet bytes."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")

    vendor_id = client.post("/api/vendors", headers=admin, json={
        "name": "Export Test Vendor", "sap_code": "SAP-EXPORT-01",
    }).json()["id"]
    asset_id = client.post("/api/assets", headers=admin, json={
        "type": "Printer", "sap_product_code": "SAP-EXPORT-PR", "status": "in_store",
    }).json()["id"]
    client.post("/api/amc/create-with-attachment", headers=admin, data={
        "vendor_id": vendor_id, "asset_ids": str(asset_id), "sap_code": "SAP-EXPORT-AMC",
        "start_date": "2026-01-01", "end_date": "2026-12-31", "reminder_emails": "admin@aakarfoundry.com",
    })

    xlsx_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    for path in ("/api/assets/export", "/api/vendors/export", "/api/amc/export"):
        r = client.get(path, headers=admin)
        assert r.status_code == 200, r.text
        assert r.headers["content-type"] == xlsx_type
        assert len(r.content) > 0
        assert r.content[:2] == b"PK"  # .xlsx files are zip archives

    # a non-manager user (no asset permissions) cannot export
    client.post("/api/departments", headers=admin, json={"name": "Export Test Dept"})
    signup(client, {"name": "Export User", "email": "exportuser@aakarfoundry.com", "department": "Export Test Dept", "password": "Passw0rd!1"})
    uid = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["email"] == "exportuser@aakarfoundry.com")
    client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
    other = auth(client, "exportuser@aakarfoundry.com", "Passw0rd!1")
    assert client.get("/api/assets/export", headers=other).status_code == 403


def test_hod_cross_department_transfer_and_ownership(client):
    """Owner department vs. assigned department: a HOD transfers an asset their department owns to
    another department; the receiving HOD sees it read-only with the right owner/department fields, can
    assign it to someone in their own department, cannot transfer it onward to a third department, but
    can send it back to its real owner. The owning HOD keeps full transfer rights throughout."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/departments", headers=admin, json={"name": "Owner Dept"})
    client.post("/api/departments", headers=admin, json={"name": "Borrower Dept"})
    client.post("/api/departments", headers=admin, json={"name": "Third Dept"})

    def make_hod(name, email, department):
        signup(client, {"name": name, "email": email, "department": department, "password": "Passw0rd!1"})
        uid = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["email"] == email)
        client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
        r = client.patch(f"/api/admin/users/{uid}/role", headers=admin, json={"role": "hod"})
        assert r.status_code == 200, r.text
        return auth(client, email, "Passw0rd!1"), uid

    owner_hod, owner_uid = make_hod("Owner Head", "ownerhead@aakarfoundry.com", "Owner Dept")
    borrower_hod, borrower_uid = make_hod("Borrower Head", "borrowerhead@aakarfoundry.com", "Borrower Dept")
    third_hod, _ = make_hod("Third Head", "thirdhead@aakarfoundry.com", "Third Dept")

    # a regular employee in the owner's own department, to assign the asset to later
    signup(client, {"name": "Owner Dept Clerk", "email": "ownerclerk@aakarfoundry.com", "department": "Owner Dept", "password": "Passw0rd!1"})
    clerk_id = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["email"] == "ownerclerk@aakarfoundry.com")
    client.patch(f"/api/admin/users/{clerk_id}/approve", headers=admin)

    a = client.post("/api/assets", headers=admin, json={
        "type": "Laptop", "sap_product_code": "SAP-XFER-01", "status": "in_store", "department": "Owner Dept",
    }).json()
    aid = a["id"]
    assert a["department"] == "Owner Dept"
    assert a["owner_department"] == "Owner Dept"  # frozen at creation time

    # the owning HOD can see it, the borrower cannot yet
    assert any(x["id"] == aid for x in client.get("/api/assets/department", headers=owner_hod).json())
    assert not any(x["id"] == aid for x in client.get("/api/assets/department", headers=borrower_hod).json())

    # transfer it to Borrower Dept
    r = client.patch(f"/api/assets/{aid}/assign", headers=owner_hod, json={"department": "Borrower Dept"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["department"] == "Borrower Dept"
    assert out["owner_department"] == "Owner Dept"  # ownership never moves with a transfer

    # now the borrower sees it (read-only, "on loan"), labeled correctly; the owner still sees it too
    borrower_list = client.get("/api/assets/department", headers=borrower_hod).json()
    seen = next(x for x in borrower_list if x["id"] == aid)
    assert seen["department"] == "Borrower Dept" and seen["owner_department"] == "Owner Dept"
    assert any(x["id"] == aid for x in client.get("/api/assets/department", headers=owner_hod).json())

    # the receiving HOD got a notification
    notifs = client.get("/api/notifications", headers=borrower_hod).json()
    assert any("transferred to your department" in n["title"] for n in notifs["items"])

    # the borrower may assign it to someone in THEIR OWN department...
    signup(client, {"name": "Borrower Dept Clerk", "email": "borrowerclerk@aakarfoundry.com", "department": "Borrower Dept", "password": "Passw0rd!1"})
    borrower_clerk_id = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["email"] == "borrowerclerk@aakarfoundry.com")
    client.patch(f"/api/admin/users/{borrower_clerk_id}/approve", headers=admin)
    r = client.patch(f"/api/assets/{aid}/assign", headers=borrower_hod, json={"assigned_to_id": borrower_clerk_id})
    assert r.status_code == 200, r.text
    assert r.json()["assigned_to"]["id"] == borrower_clerk_id

    # ...but may NOT assign it to someone outside their department
    r = client.patch(f"/api/assets/{aid}/assign", headers=borrower_hod, json={"assigned_to_id": clerk_id})
    assert r.status_code == 403, r.text

    # ...and may NOT transfer it onward to a third department (only the owner can send it anywhere)
    r = client.patch(f"/api/assets/{aid}/assign", headers=borrower_hod, json={"department": "Third Dept"})
    assert r.status_code == 403, r.text
    assert not any(x["id"] == aid for x in client.get("/api/assets/department", headers=third_hod).json())

    # ...but CAN return it to its real owner
    r = client.patch(f"/api/assets/{aid}/assign", headers=borrower_hod, json={"department": "Owner Dept"})
    assert r.status_code == 200, r.text
    assert r.json()["department"] == "Owner Dept" and r.json()["owner_department"] == "Owner Dept"

    # a HOD outside this chain entirely has no access to the asset at all
    r = client.get(f"/api/assets/department/{aid}", headers=third_hod)
    assert r.status_code == 404

    # the owning HOD, now holding it again, can send it anywhere (they own it)
    r = client.patch(f"/api/assets/{aid}/assign", headers=owner_hod, json={"department": "Third Dept"})
    assert r.status_code == 200, r.text
    assert r.json()["department"] == "Third Dept" and r.json()["owner_department"] == "Owner Dept"

    # department-scoped "who can I assign this to" never leaks outside the HOD's own department
    people = client.get("/api/assets/department/people", headers=owner_hod).json()
    assert any(p["id"] == clerk_id for p in people)
    assert not any(p["id"] == borrower_clerk_id for p in people)


def test_asset_department_follows_assignee_across_departments(client):
    """The bug this guards against: an asset is created/purchased under one department, then handed
    straight to an employee who sits in a DIFFERENT department. The asset's `department` must follow that
    employee so their own HOD can actually see it on Department Assets - it should not stay silently filed
    under the purchasing department forever just because nobody explicitly "transferred" it."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    client.post("/api/departments", headers=admin, json={"name": "Purchasing Dept"})
    client.post("/api/departments", headers=admin, json={"name": "Receiving Dept"})

    def make_hod(name, email, department):
        signup(client, {"name": name, "email": email, "department": department, "password": "Passw0rd!1"})
        uid = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["email"] == email)
        client.patch(f"/api/admin/users/{uid}/approve", headers=admin)
        r = client.patch(f"/api/admin/users/{uid}/role", headers=admin, json={"role": "hod"})
        assert r.status_code == 200, r.text
        return auth(client, email, "Passw0rd!1")

    purchasing_hod = make_hod("Purchasing Head", "purchasinghead@aakarfoundry.com", "Purchasing Dept")
    receiving_hod = make_hod("Receiving Head", "receivinghead@aakarfoundry.com", "Receiving Dept")

    signup(client, {"name": "Receiving Employee", "email": "recvemp@aakarfoundry.com", "department": "Receiving Dept", "password": "Passw0rd!1"})
    emp_id = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["email"] == "recvemp@aakarfoundry.com")
    client.patch(f"/api/admin/users/{emp_id}/approve", headers=admin)

    # bought/budgeted for Purchasing Dept
    a = client.post("/api/assets", headers=admin, json={
        "type": "Laptop", "sap_product_code": "SAP-FOLLOW-01", "status": "in_store", "department": "Purchasing Dept",
    }).json()
    aid = a["id"]
    assert a["department"] == "Purchasing Dept" and a["owner_department"] == "Purchasing Dept"

    # handed straight to an employee in Receiving Dept, with no department given in the same call
    r = client.patch(f"/api/assets/{aid}/assign", headers=admin, json={"assigned_to_id": emp_id})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["department"] == "Receiving Dept"  # followed the assignee
    assert out["owner_department"] == "Purchasing Dept"  # ownership/budget never silently moves

    # Receiving Dept's HOD can now see it; Purchasing Dept's HOD still can too (they own it)
    assert any(x["id"] == aid for x in client.get("/api/assets/department", headers=receiving_hod).json())
    assert any(x["id"] == aid for x in client.get("/api/assets/department", headers=purchasing_hod).json())
    assert client.get(f"/api/assets/department/{aid}", headers=receiving_hod).status_code == 200

    # history explains WHY it moved, not just that it did
    detail = client.get(f"/api/assets/{aid}", headers=admin).json()
    assert any("follows" in h["event"].lower() for h in detail["history"])

    # explicitly choosing a department in the same call still wins over the auto-follow
    signup(client, {"name": "Receiving Employee Two", "email": "recvemp2@aakarfoundry.com", "department": "Receiving Dept", "password": "Passw0rd!1"})
    emp2_id = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["email"] == "recvemp2@aakarfoundry.com")
    client.patch(f"/api/admin/users/{emp2_id}/approve", headers=admin)
    r = client.patch(f"/api/assets/{aid}/assign", headers=admin, json={"assigned_to_id": emp2_id, "department": "Purchasing Dept"})
    assert r.status_code == 200, r.text
    assert r.json()["department"] == "Purchasing Dept"


def test_users_assets_overview(client):
    """Admin-facing 'Users x Assets/AMC' table: every user with their asset/AMC counts, and a drill-down
    per user listing the actual assets and the AMC contracts covering them."""
    admin = auth(client, "admin@aakarfoundry.com", "Admin@12345")
    signup(client, {"name": "Overview Clerk", "email": "overviewclerk@aakarfoundry.com", "department": "Purchasing Dept", "password": "Passw0rd!1"})
    clerk_id = next(u["id"] for u in client.get("/api/admin/users", headers=admin).json() if u["email"] == "overviewclerk@aakarfoundry.com")
    client.patch(f"/api/admin/users/{clerk_id}/approve", headers=admin)

    vendor_id = client.post("/api/vendors", headers=admin, json={"name": "Overview Vendor", "sap_code": "SAP-VD-OV1", "vendor_type": "amc_provider"}).json()["id"]
    asset = client.post("/api/assets", headers=admin, json={
        "type": "Laptop", "sap_product_code": "SAP-OV-01", "vendor_id": vendor_id,
        "assigned_to_id": clerk_id, "department": "Purchasing Dept",
    }).json()
    aid = asset["id"]

    today = date.today()
    contract = client.post("/api/amc", headers=admin, json={
        "vendor_id": vendor_id, "title": "Overview AMC", "sap_code": "SAP-AMC-OV1",
        "start_date": today.isoformat(), "end_date": (today + timedelta(days=200)).isoformat(),
        "asset_ids": [aid], "reminder_emails": "amc-alerts@aakarfoundry.com",
    }).json()

    # a second, unassigned asset must not count against anyone
    client.post("/api/assets", headers=admin, json={"type": "Monitor", "sap_product_code": "SAP-OV-02", "status": "in_store"})

    overview = client.get("/api/assets/users-overview", headers=admin).json()
    row = next(u for u in overview if u["id"] == clerk_id)
    assert row["asset_count"] == 1
    assert row["amc_count"] == 1
    assert row["department"] == "Purchasing Dept"

    # someone with nothing assigned still appears, at zero
    zero_row = next((u for u in overview if u["asset_count"] == 0), None)
    assert zero_row is not None

    detail = client.get(f"/api/assets/users-overview/{clerk_id}", headers=admin).json()
    assert [a["id"] for a in detail["assets"]] == [aid]
    assert [c["id"] for c in detail["amc_contracts"]] == [contract["id"]]

    # a plain user (no asset/AMC read access) is refused
    uplain = auth(client, "overviewclerk@aakarfoundry.com", "Passw0rd!1")
    r = client.get("/api/assets/users-overview", headers=uplain)
    assert r.status_code == 403
