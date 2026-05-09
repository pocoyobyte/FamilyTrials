"""Phase 3 backend tests — type-as-user, settings overrides, ghosts."""
import os
import time
import uuid
import json
import pytest
import requests
import websocket  # websocket-client
import threading

BASE_URL = (os.environ.get("REACT_APP_BACKEND_URL") or "https://chat-invite-app.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

ADMIN_USER = "Hero"
ADMIN_PASS = "wppq2001.."


# -------------------- Fixtures --------------------
@pytest.fixture(scope="session")
def admin_client():
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"username": ADMIN_USER, "password": ADMIN_PASS})
    assert r.status_code == 200, r.text
    # Auth via cookie. Pull access_token from cookie jar for WS query.
    s.token = s.cookies.get("access_token")
    return s


@pytest.fixture(scope="session")
def main_channel_id(admin_client):
    r = admin_client.get(f"{API}/channels")
    assert r.status_code == 200
    chans = r.json()
    main = next((c for c in chans if c.get("name") == "main" or c.get("is_main")), chans[0])
    return main["id"]


@pytest.fixture(scope="session")
def member_client(admin_client):
    """Create non-admin via invite/redeem."""
    inv = admin_client.post(f"{API}/invites").json()
    code = inv.get("code") or inv.get("invite", {}).get("code")
    uname = f"TESTmem{uuid.uuid4().hex[:6]}"
    s = requests.Session()
    r = s.post(f"{API}/auth/redeem", json={"code": code, "username": uname, "password": "Pass1234!"})
    assert r.status_code == 200, r.text
    body = r.json()
    s.token = s.cookies.get("access_token")
    s.username = uname
    s.user_id = body.get("id") or body.get("user", {}).get("id")
    yield s
    # cleanup
    try:
        admin_client.delete(f"{API}/users/{s.user_id}")
    except Exception:
        pass


@pytest.fixture
def cleanup_ghosts(admin_client):
    created = []
    yield created
    for gid in created:
        try:
            admin_client.delete(f"{API}/ghosts/{gid}")
        except Exception:
            pass


@pytest.fixture(autouse=True, scope="session")
def settings_cleanup(admin_client):
    yield
    try:
        admin_client.patch(f"{API}/settings", json={"clear_online": True, "clear_total": True})
    except Exception:
        pass


# -------------------- BACKEND HEALTH --------------------
class TestHealth:
    def test_openapi_includes_new_endpoints(self):
        r = requests.get(f"{API}/openapi.json")
        assert r.status_code == 200
        paths = r.json()["paths"]
        for p in ["/api/settings/public", "/api/settings", "/api/ghosts", "/api/ghosts/bulk", "/api/admin/typeable"]:
            assert p in paths, f"Missing path {p}"
        assert any("/api/ghosts/" in k and "{ghost_id}" in k for k in paths.keys()), "Missing /api/ghosts/{ghost_id}"


# -------------------- 1B — typeable --------------------
class TestTypeable:
    def test_admin_can_list(self, admin_client):
        r = admin_client.get(f"{API}/admin/typeable")
        assert r.status_code == 200
        users = r.json()
        assert any(u.get("username") == ADMIN_USER for u in users)

    def test_non_admin_forbidden(self, member_client):
        r = member_client.get(f"{API}/admin/typeable")
        assert r.status_code == 403

    def test_includes_ghosts(self, admin_client, cleanup_ghosts):
        names = [f"TESTghost{uuid.uuid4().hex[:5]}" for _ in range(2)]
        for n in names:
            g = admin_client.post(f"{API}/ghosts", json={"username": n, "status": "online", "ghost_visible_online": True})
            assert g.status_code in (200, 201)
            cleanup_ghosts.append(g.json()["id"])
        r = admin_client.get(f"{API}/admin/typeable")
        assert r.status_code == 200
        users = r.json()
        for n in names:
            u = next((x for x in users if x["username"] == n), None)
            assert u is not None
            assert u.get("is_ghost") is True


# -------------------- 1A — impersonate REST --------------------
class TestImpersonateREST:
    def test_admin_can_impersonate_real_member(self, admin_client, member_client, main_channel_id):
        r = admin_client.post(
            f"{API}/channels/{main_channel_id}/messages",
            json={"text": "hi from member", "impersonate_user_id": member_client.user_id},
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["user_id"] == member_client.user_id
        assert body["username_snapshot"] == member_client.username

    def test_admin_can_impersonate_ghost(self, admin_client, main_channel_id, cleanup_ghosts):
        gn = f"TESTghi{uuid.uuid4().hex[:5]}"
        g = admin_client.post(f"{API}/ghosts", json={"username": gn}).json()
        cleanup_ghosts.append(g["id"])
        r = admin_client.post(
            f"{API}/channels/{main_channel_id}/messages",
            json={"text": "boo", "impersonate_user_id": g["id"]},
        )
        assert r.status_code == 200, r.text
        assert r.json()["username_snapshot"] == gn

    def test_impersonate_banned_user_400(self, admin_client, main_channel_id):
        # create temp user, ban, impersonate
        inv = admin_client.post(f"{API}/invites").json()
        code = inv.get("code") or inv.get("invite", {}).get("code")
        s = requests.Session()
        un = f"TESTban{uuid.uuid4().hex[:5]}"
        s.post(f"{API}/auth/redeem", json={"code": code, "username": un, "password": "Pass1234!"})
        # find user
        ulist = admin_client.get(f"{API}/users", params={"q": un}).json()
        users = ulist if isinstance(ulist, list) else ulist.get("users", [])
        uid = next(u["id"] for u in users if u["username"] == un)
        admin_client.patch(f"{API}/users/{uid}", json={"is_banned": True})
        r = admin_client.post(
            f"{API}/channels/{main_channel_id}/messages",
            json={"text": "x", "impersonate_user_id": uid},
        )
        assert r.status_code == 400
        assert "banned" in r.text.lower()
        admin_client.delete(f"{API}/users/{uid}")

    def test_impersonate_nonexistent_400(self, admin_client, main_channel_id):
        r = admin_client.post(
            f"{API}/channels/{main_channel_id}/messages",
            json={"text": "x", "impersonate_user_id": "nope-doesnt-exist-xyz"},
        )
        assert r.status_code == 400

    def test_non_admin_impersonate_forbidden(self, member_client, admin_client, main_channel_id):
        r = member_client.post(
            f"{API}/channels/{main_channel_id}/messages",
            json={"text": "evil", "impersonate_user_id": "anyid"},
        )
        assert r.status_code == 403
        assert "admin" in r.json().get("detail", "").lower()


# -------------------- 1A — WS guard --------------------
class TestImpersonateWS:
    def test_non_admin_ws_impersonate_rejected(self, member_client, admin_client, main_channel_id):
        ws_url = BASE_URL.replace("https://", "wss://").replace("http://", "ws://") + f"/api/ws?token={member_client.token}"
        ws = websocket.create_connection(ws_url, timeout=10)
        # consume hello
        ws.settimeout(5)
        try:
            while True:
                m = json.loads(ws.recv())
                if m.get("type") == "hello":
                    break
        except Exception:
            pass
        # find an impersonation target — Hero
        ulist = admin_client.get(f"{API}/users").json()
        users = ulist if isinstance(ulist, list) else ulist.get("users", [])
        hero_id = next(u["id"] for u in users if u["username"] == ADMIN_USER)
        ws.send(json.dumps({"type": "send", "channel_id": main_channel_id, "text": "hax", "impersonate_user_id": hero_id}))
        got_error = False
        ws.settimeout(5)
        deadline = time.time() + 5
        while time.time() < deadline:
            try:
                frame = json.loads(ws.recv())
            except Exception:
                break
            if frame.get("type") == "error" and "admin" in (frame.get("message") or "").lower():
                got_error = True
                break
        ws.close()
        assert got_error, "Expected error frame for non-admin impersonate"


# -------------------- 2A — Settings backend --------------------
class TestSettings:
    def test_public_shape(self, admin_client):
        r = admin_client.get(f"{API}/settings/public")
        assert r.status_code == 200
        s = r.json()
        for k in ["online_count", "online_count_real", "total_members_count", "total_members_count_real",
                  "online_count_override", "total_members_count_override", "visible_ghosts", "ephemeral_fillers"]:
            assert k in s, f"Missing {k}"

    def test_no_override_real_equals_visible(self, admin_client):
        admin_client.patch(f"{API}/settings", json={"clear_online": True})
        r = admin_client.get(f"{API}/settings/public").json()
        assert r["online_count"] == r["online_count_real"]

    def test_admin_set_override_and_fillers(self, admin_client):
        r = admin_client.patch(f"{API}/settings", json={"online_count_override": 100})
        assert r.status_code == 200
        s = r.json()
        assert s["online_count"] == 100
        assert len(s["ephemeral_fillers"]) == 100 - s["online_count_real"]
        # cleanup
        admin_client.patch(f"{API}/settings", json={"clear_online": True})

    def test_clear_online(self, admin_client):
        admin_client.patch(f"{API}/settings", json={"online_count_override": 50})
        r = admin_client.patch(f"{API}/settings", json={"clear_online": True})
        assert r.status_code == 200
        assert r.json()["online_count_override"] is None

    def test_out_of_range(self, admin_client):
        r = admin_client.patch(f"{API}/settings", json={"online_count_override": -1})
        assert r.status_code == 400
        r = admin_client.patch(f"{API}/settings", json={"online_count_override": 1000000})
        assert r.status_code == 400

    def test_non_admin_forbidden(self, member_client):
        r = member_client.patch(f"{API}/settings", json={"online_count_override": 10})
        assert r.status_code == 403


# -------------------- 2B — WS settings_update --------------------
class TestSettingsWSBroadcast:
    def test_settings_update_broadcast(self, admin_client, member_client):
        ws_url = BASE_URL.replace("https://", "wss://").replace("http://", "ws://") + f"/api/ws?token={member_client.token}"
        ws = websocket.create_connection(ws_url, timeout=10)
        ws.settimeout(5)
        # drain hello
        try:
            while True:
                m = json.loads(ws.recv())
                if m.get("type") == "hello":
                    break
        except Exception:
            pass
        # PATCH from admin
        admin_client.patch(f"{API}/settings", json={"online_count_override": 77})
        got = False
        deadline = time.time() + 5
        ws.settimeout(5)
        while time.time() < deadline:
            try:
                m = json.loads(ws.recv())
            except Exception:
                break
            if m.get("type") == "settings_update" and m.get("snapshot", {}).get("online_count") == 77:
                got = True
                break
        ws.close()
        admin_client.patch(f"{API}/settings", json={"clear_online": True})
        assert got, "settings_update not broadcast"


# -------------------- 3A — Ghost CRUD --------------------
class TestGhostCRUD:
    def test_non_admin_forbidden(self, member_client):
        assert member_client.get(f"{API}/ghosts").status_code == 403
        assert member_client.post(f"{API}/ghosts", json={"username": "x"}).status_code == 403

    def test_create_get_patch_delete(self, admin_client):
        un = f"TESTalex{uuid.uuid4().hex[:5]}"
        r = admin_client.post(f"{API}/ghosts", json={"username": un, "status": "online", "ghost_visible_online": True})
        assert r.status_code in (200, 201), r.text
        g = r.json()
        gid = g["id"]
        assert g["is_ghost"] is True
        assert g.get("password_hash") in (None, "")
        assert g.get("role") == "member"
        # list
        gl = admin_client.get(f"{API}/ghosts").json()
        assert any(x["id"] == gid for x in gl)
        # patch
        pr = admin_client.patch(f"{API}/ghosts/{gid}", json={"status": "idle", "ghost_visible_online": False, "bio": "haunted"})
        assert pr.status_code == 200
        pj = pr.json()
        assert pj["status"] == "idle"
        assert pj["bio"] == "haunted"
        # delete
        dr = admin_client.delete(f"{API}/ghosts/{gid}")
        assert dr.status_code in (200, 204)

    def test_bulk_random(self, admin_client):
        r = admin_client.post(f"{API}/ghosts/bulk", json={"count": 5})
        assert r.status_code == 200, r.text
        body = r.json()
        created = body.get("created") or body.get("ghosts") or []
        assert len(created) == 5
        for g in created:
            admin_client.delete(f"{API}/ghosts/{g['id']}")

    def test_bulk_with_invalids_and_dupes(self, admin_client):
        # create dupe baseline
        un = f"TESTdup{uuid.uuid4().hex[:5]}"
        first = admin_client.post(f"{API}/ghosts", json={"username": un}).json()
        r = admin_client.post(f"{API}/ghosts/bulk", json={"usernames": ["a", "validname1", un, un]})
        assert r.status_code == 200, r.text
        body = r.json()
        # expect both errors and successes coexist
        assert "errors" in body or "failed" in body
        # cleanup
        admin_client.delete(f"{API}/ghosts/{first['id']}")
        for g in body.get("created", []) or body.get("ghosts", []):
            admin_client.delete(f"{API}/ghosts/{g['id']}")

    def test_bulk_over_limit(self, admin_client):
        r = admin_client.post(f"{API}/ghosts/bulk", json={"count": 201})
        assert r.status_code == 400


# -------------------- 3B — Ghost auth defense --------------------
class TestGhostAuthDefense:
    def test_login_as_ghost_returns_401(self, admin_client, cleanup_ghosts):
        un = f"TESTalex{uuid.uuid4().hex[:5]}"
        g = admin_client.post(f"{API}/ghosts", json={"username": un}).json()
        cleanup_ghosts.append(g["id"])
        r = requests.post(f"{API}/auth/login", json={"username": un, "password": "anything"})
        assert r.status_code == 401
        assert "invalid" in r.text.lower()

    def test_users_default_excludes_ghosts(self, admin_client, cleanup_ghosts):
        un = f"TESTexc{uuid.uuid4().hex[:5]}"
        g = admin_client.post(f"{API}/ghosts", json={"username": un}).json()
        cleanup_ghosts.append(g["id"])
        r = admin_client.get(f"{API}/users").json()
        users = r if isinstance(r, list) else r.get("users", [])
        assert all(u["username"] != un for u in users)
        # with include_ghosts
        r2 = admin_client.get(f"{API}/users", params={"include_ghosts": "true"}).json()
        users2 = r2 if isinstance(r2, list) else r2.get("users", [])
        assert any(u["username"] == un for u in users2)


# -------------------- 3C — Roster math + determinism --------------------
class TestRosterMath:
    def test_filler_math_and_determinism(self, admin_client, cleanup_ghosts):
        # clean slate
        admin_client.patch(f"{API}/settings", json={"clear_online": True})
        # create 3 visible ghosts
        ids = []
        for i in range(3):
            g = admin_client.post(f"{API}/ghosts", json={"username": f"TESTvg{uuid.uuid4().hex[:5]}", "status": "online", "ghost_visible_online": True}).json()
            ids.append(g["id"])
            cleanup_ghosts.append(g["id"])
        admin_client.patch(f"{API}/settings", json={"online_count_override": 100})
        s1 = admin_client.get(f"{API}/settings/public").json()
        s2 = admin_client.get(f"{API}/settings/public").json()
        # Determinism
        f1 = [(f["id"], f["username"]) for f in s1["ephemeral_fillers"]]
        f2 = [(f["id"], f["username"]) for f in s2["ephemeral_fillers"]]
        assert f1 == f2, "Ephemeral fillers must be deterministic"
        # Math: online_count == 100, fillers length = 100 - online_count_real (where real includes Hero + visible ghosts)
        assert s1["online_count"] == 100
        # The visible roster = real_online + visible_ghosts + fillers, and total visible should equal 100
        visible_total = s1["online_count_real"] + len(s1["visible_ghosts"]) + len(s1["ephemeral_fillers"])
        # depending on impl, online_count_real may already include visible_ghosts. Allow both.
        assert visible_total >= 100 - 1 and visible_total <= 100 + len(s1["visible_ghosts"])
        # Each filler attributes
        palette = {"indigo", "rose", "emerald", "amber", "sky", "violet", "pink", "orange", "lime", "cyan", "fuchsia", "teal"}
        for f in s1["ephemeral_fillers"]:
            assert f["id"].startswith("eph-")
            assert f.get("is_ephemeral") is True
            assert f.get("avatar_color") in palette
            assert "_" in f["username"]
        admin_client.patch(f"{API}/settings", json={"clear_online": True})
