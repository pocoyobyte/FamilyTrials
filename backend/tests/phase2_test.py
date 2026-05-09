"""
InviteChat Phase 2 — Backend test suite.

Covers NEW endpoints/behaviors:
- GET /api/users (admin list w/ filters: q, banned, muted)
- POST /api/users (admin create)
- PATCH /api/users/{id} as admin (full fields) and as self (drops admin-only)
- PATCH username uniqueness 409
- Hero protection: ban/demote/delete -> 403
- POST /api/users/batch
- Channels CRUD: create dup 409, rename Main 400, delete Main 400, clear, delete non-Main
- Invites: list, revoke -> redeem revoked = 400
- WS broadcasts: presence_update on status patch, user_banned + kick, channel_created
- WS multi-channel send + readonly rejects non-admin
- REST POST messages with impersonate_user_id (admin only honors it)
"""

import asyncio
import json
import os
import uuid

import pytest
import requests
import websockets

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/") if os.environ.get(
    "REACT_APP_BACKEND_URL"
) else None
if not BASE_URL:
    with open("/app/frontend/.env") as f:
        for line in f:
            if line.startswith("REACT_APP_BACKEND_URL="):
                BASE_URL = line.split("=", 1)[1].strip().rstrip("/")
                break

WS_URL = BASE_URL.replace("https://", "wss://").replace("http://", "ws://") + "/api/ws"


# ----- fixtures ----- #

@pytest.fixture(scope="module")
def admin():
    s = requests.Session()
    r = s.post(f"{BASE_URL}/api/auth/login", json={"username": "Hero", "password": "wppq2001.."})
    assert r.status_code == 200, r.text
    return s


@pytest.fixture(scope="module")
def hero_id(admin):
    return admin.get(f"{BASE_URL}/api/auth/me").json()["id"]


def _new_member(admin, prefix="m"):
    inv = admin.post(f"{BASE_URL}/api/invites").json()
    s = requests.Session()
    uname = f"TEST_{prefix}_{uuid.uuid4().hex[:6]}"
    r = s.post(f"{BASE_URL}/api/auth/redeem",
               json={"code": inv["code"], "username": uname, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    s._uname = uname
    s._uid = r.json()["id"]
    s._pw = "passw0rd"
    return s


def _jwt_for(username, password):
    s = requests.Session()
    r = s.post(f"{BASE_URL}/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200
    return s.cookies.get("access_token")


# ----- /api/users (admin list/create/patch) ----- #

class TestUsersAdmin:
    def test_list_users_admin(self, admin):
        r = admin.get(f"{BASE_URL}/api/users")
        assert r.status_code == 200
        rows = r.json()
        assert any(u["username"] == "Hero" for u in rows)
        h = next(u for u in rows if u["username"] == "Hero")
        for k in ("id", "role", "is_banned", "is_muted", "online", "tag", "avatar_color"):
            assert k in h

    def test_list_users_q_filter(self, admin):
        r = admin.get(f"{BASE_URL}/api/users", params={"q": "her"})
        assert r.status_code == 200
        usernames = [u["username"].lower() for u in r.json()]
        assert all("her" in u for u in usernames)
        assert any(u == "hero" for u in usernames)

    def test_list_users_member_403(self, admin):
        m = _new_member(admin, "list")
        r = m.get(f"{BASE_URL}/api/users")
        assert r.status_code == 403

    def test_create_user_admin(self, admin):
        uname = f"TEST_cre_{uuid.uuid4().hex[:6]}"
        r = admin.post(f"{BASE_URL}/api/users",
                       json={"username": uname, "password": "secretsecret", "tag": "9999"})
        assert r.status_code == 200, r.text
        u = r.json()
        assert u["username"] == uname
        assert u["tag"] == "9999"
        assert u["role"] == "member"
        # GET to verify persistence
        rows = admin.get(f"{BASE_URL}/api/users", params={"q": uname}).json()
        assert any(x["username"] == uname for x in rows)

    def test_create_user_duplicate_409(self, admin):
        uname = f"TEST_dup_{uuid.uuid4().hex[:6]}"
        admin.post(f"{BASE_URL}/api/users", json={"username": uname, "password": "secretsecret"})
        r = admin.post(f"{BASE_URL}/api/users", json={"username": uname, "password": "secretsecret"})
        assert r.status_code == 409

    def test_patch_user_admin_all_fields(self, admin):
        m = _new_member(admin, "pa")
        new_tag = "1234"
        r = admin.patch(f"{BASE_URL}/api/users/{m._uid}",
                        json={"tag": new_tag, "avatar_color": "rose", "is_muted": True,
                              "status": "idle"})
        assert r.status_code == 200, r.text
        u = r.json()
        assert u["tag"] == new_tag
        assert u["avatar_color"] == "rose"
        assert u["is_muted"] is True
        assert u["status"] == "idle"

    def test_patch_self_drops_admin_only(self, admin):
        m = _new_member(admin, "sd")
        # member tries to set admin/role/is_banned/is_muted on themselves -> silently dropped
        r = m.patch(f"{BASE_URL}/api/users/{m._uid}",
                    json={"role": "admin", "is_banned": True, "is_muted": True,
                          "tag": "0007", "status": "dnd"})
        assert r.status_code == 200, r.text
        u = r.json()
        assert u["role"] == "member"
        assert u["is_banned"] is False
        assert u["is_muted"] is False
        assert u["tag"] == "0007"
        assert u["status"] == "dnd"

    def test_patch_self_cannot_edit_other(self, admin):
        m1 = _new_member(admin, "x1")
        m2 = _new_member(admin, "x2")
        r = m1.patch(f"{BASE_URL}/api/users/{m2._uid}", json={"tag": "0000"})
        assert r.status_code == 403

    def test_patch_username_uniqueness_409(self, admin):
        m1 = _new_member(admin, "u1")
        m2 = _new_member(admin, "u2")
        r = admin.patch(f"{BASE_URL}/api/users/{m2._uid}",
                        json={"username": m1._uname})
        assert r.status_code == 409

    def test_hero_cannot_be_banned(self, admin, hero_id):
        r = admin.patch(f"{BASE_URL}/api/users/{hero_id}", json={"is_banned": True})
        assert r.status_code == 403
        assert "hero" in r.json()["detail"].lower()

    def test_hero_cannot_be_demoted(self, admin, hero_id):
        r = admin.patch(f"{BASE_URL}/api/users/{hero_id}", json={"role": "member"})
        assert r.status_code == 403

    def test_hero_cannot_be_deleted(self, admin, hero_id):
        r = admin.delete(f"{BASE_URL}/api/users/{hero_id}")
        assert r.status_code == 403

    def test_batch_patch_skips_hero(self, admin, hero_id):
        m = _new_member(admin, "bt")
        r = admin.post(f"{BASE_URL}/api/users/batch",
                       json={"user_ids": [hero_id, m._uid], "patch": {"is_muted": True}})
        assert r.status_code == 200
        data = r.json()
        # Hero ban-protected only; muting Hero is technically allowed by hero_guard
        # (hero_guard only blocks ban/demote/remove). So both should update.
        # Test with is_banned to assert skip behavior:
        r2 = admin.post(f"{BASE_URL}/api/users/batch",
                        json={"user_ids": [hero_id, m._uid], "patch": {"is_banned": True}})
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["skipped"] >= 1  # Hero skipped
        assert d2["updated"] >= 1  # member banned
        # cleanup: unban member
        admin.patch(f"{BASE_URL}/api/users/{m._uid}", json={"is_banned": False})

    def test_delete_user(self, admin):
        m = _new_member(admin, "del")
        uid = m._uid
        r = admin.delete(f"{BASE_URL}/api/users/{uid}")
        assert r.status_code == 200
        rows = admin.get(f"{BASE_URL}/api/users", params={"q": m._uname}).json()
        assert not any(u["id"] == uid for u in rows)


# ----- channels CRUD ----- #

class TestChannelsAdmin:
    def test_create_channel_and_dup(self, admin):
        name = f"TEST{uuid.uuid4().hex[:6]}"
        r = admin.post(f"{BASE_URL}/api/channels", json={"name": name, "is_readonly": False})
        assert r.status_code == 200, r.text
        cid = r.json()["id"]
        # dup
        r2 = admin.post(f"{BASE_URL}/api/channels", json={"name": name})
        assert r2.status_code == 409
        # cleanup
        admin.delete(f"{BASE_URL}/api/channels/{cid}")

    def test_rename_main_400(self, admin):
        chs = admin.get(f"{BASE_URL}/api/channels").json()
        main = next(c for c in chs if c["name"] == "Main")
        r = admin.patch(f"{BASE_URL}/api/channels/{main['id']}", json={"name": "Renamed"})
        assert r.status_code == 400

    def test_delete_main_400(self, admin):
        chs = admin.get(f"{BASE_URL}/api/channels").json()
        main = next(c for c in chs if c["name"] == "Main")
        r = admin.delete(f"{BASE_URL}/api/channels/{main['id']}")
        assert r.status_code == 400

    def test_patch_channel_readonly_and_rename(self, admin):
        name = f"TEST{uuid.uuid4().hex[:6]}"
        cid = admin.post(f"{BASE_URL}/api/channels", json={"name": name}).json()["id"]
        new_name = f"TEST{uuid.uuid4().hex[:6]}"
        r = admin.patch(f"{BASE_URL}/api/channels/{cid}",
                        json={"name": new_name, "is_readonly": True})
        assert r.status_code == 200
        d = r.json()
        assert d["name"] == new_name
        assert d["is_readonly"] is True
        admin.delete(f"{BASE_URL}/api/channels/{cid}")

    def test_clear_channel(self, admin):
        name = f"TEST{uuid.uuid4().hex[:6]}"
        cid = admin.post(f"{BASE_URL}/api/channels", json={"name": name}).json()["id"]
        admin.post(f"{BASE_URL}/api/channels/{cid}/messages", json={"text": "hello1"})
        admin.post(f"{BASE_URL}/api/channels/{cid}/messages", json={"text": "hello2"})
        r = admin.post(f"{BASE_URL}/api/channels/{cid}/clear")
        assert r.status_code == 200
        assert r.json()["deleted"] >= 2
        msgs = admin.get(f"{BASE_URL}/api/channels/{cid}/messages").json()
        assert msgs == []
        admin.delete(f"{BASE_URL}/api/channels/{cid}")

    def test_delete_non_main(self, admin):
        name = f"TEST{uuid.uuid4().hex[:6]}"
        cid = admin.post(f"{BASE_URL}/api/channels", json={"name": name}).json()["id"]
        r = admin.delete(f"{BASE_URL}/api/channels/{cid}")
        assert r.status_code == 200
        chs = admin.get(f"{BASE_URL}/api/channels").json()
        assert not any(c["id"] == cid for c in chs)


# ----- invites ----- #

class TestInvitesPhase2:
    def test_list_invites_admin(self, admin):
        admin.post(f"{BASE_URL}/api/invites")
        r = admin.get(f"{BASE_URL}/api/invites")
        assert r.status_code == 200
        rows = r.json()
        assert isinstance(rows, list) and len(rows) > 0
        sample = rows[0]
        for k in ("code", "created_at", "revoked", "redeemed_by"):
            assert k in sample

    def test_revoke_invite_then_redeem_400(self, admin):
        inv = admin.post(f"{BASE_URL}/api/invites").json()
        code = inv["code"]
        rv = admin.post(f"{BASE_URL}/api/invites/{code}/revoke")
        assert rv.status_code == 200
        # try redeeming -> 400
        r = requests.post(f"{BASE_URL}/api/auth/redeem",
                          json={"code": code, "username": f"TEST_rv_{uuid.uuid4().hex[:6]}",
                                "password": "abcdef1"})
        assert r.status_code == 400


# ----- impersonate_user_id REST ----- #

class TestImpersonate:
    def test_admin_impersonates_member(self, admin):
        m = _new_member(admin, "imp")
        chs = admin.get(f"{BASE_URL}/api/channels").json()
        cid = next(c for c in chs if c["name"] == "Main")["id"]
        text = f"TEST_imp_{uuid.uuid4().hex[:6]}"
        r = admin.post(
            f"{BASE_URL}/api/channels/{cid}/messages",
            params={"impersonate_user_id": m._uid},
            json={"text": text},
        )
        assert r.status_code == 200, r.text
        assert r.json()["username_snapshot"] == m._uname

    def test_member_impersonate_ignored(self, admin):
        m = _new_member(admin, "imp2")
        m2 = _new_member(admin, "imp3")
        chs = admin.get(f"{BASE_URL}/api/channels").json()
        cid = next(c for c in chs if c["name"] == "Main")["id"]
        text = f"TEST_impm_{uuid.uuid4().hex[:6]}"
        r = m.post(
            f"{BASE_URL}/api/channels/{cid}/messages",
            params={"impersonate_user_id": m2._uid},
            json={"text": text},
        )
        assert r.status_code == 200
        assert r.json()["username_snapshot"] == m._uname  # ignored


# ----- websocket events ----- #

class TestWSPhase2:
    def test_presence_update_and_channel_created(self, admin):
        admin_token = _jwt_for("Hero", "wppq2001..")
        m = _new_member(admin, "ws")
        member_token = _jwt_for(m._uname, m._pw)

        async def run():
            ws_a = await websockets.connect(f"{WS_URL}?token={admin_token}")
            ws_b = await websockets.connect(f"{WS_URL}?token={member_token}")
            try:
                # consume hellos
                await asyncio.wait_for(ws_a.recv(), timeout=5)
                await asyncio.wait_for(ws_b.recv(), timeout=5)
                # drain join events
                async def drain(ws, t=1.0):
                    try:
                        while True:
                            await asyncio.wait_for(ws.recv(), timeout=t)
                    except Exception:
                        pass
                await drain(ws_a, 1.0)
                await drain(ws_b, 1.0)

                # member updates their own status -> presence_update broadcast
                m.patch(f"{BASE_URL}/api/users/{m._uid}", json={"status": "idle"})
                got_pu = False
                for _ in range(8):
                    try:
                        evt = json.loads(await asyncio.wait_for(ws_a.recv(), timeout=3))
                    except asyncio.TimeoutError:
                        break
                    if evt.get("type") == "presence_update" and evt.get("user_id") == m._uid:
                        assert evt["status"] == "idle"
                        got_pu = True
                        break
                assert got_pu, "missed presence_update"

                # admin creates a channel -> channel_created broadcast
                ch_name = f"TEST{uuid.uuid4().hex[:6]}"
                cr = admin.post(f"{BASE_URL}/api/channels", json={"name": ch_name})
                assert cr.status_code == 200
                got_cc = False
                for _ in range(8):
                    try:
                        evt = json.loads(await asyncio.wait_for(ws_b.recv(), timeout=3))
                    except asyncio.TimeoutError:
                        break
                    if evt.get("type") == "channel_created" and evt["channel"]["name"] == ch_name:
                        got_cc = True
                        break
                assert got_cc, "missed channel_created"
                admin.delete(f"{BASE_URL}/api/channels/{cr.json()['id']}")
            finally:
                await ws_a.close()
                await ws_b.close()

        asyncio.run(run())

    def test_ban_kicks_socket(self, admin):
        m = _new_member(admin, "kk")
        member_token = _jwt_for(m._uname, m._pw)

        async def run():
            ws_b = await websockets.connect(f"{WS_URL}?token={member_token}")
            try:
                await asyncio.wait_for(ws_b.recv(), timeout=5)  # hello
                # admin bans
                r = admin.patch(f"{BASE_URL}/api/users/{m._uid}", json={"is_banned": True})
                assert r.status_code == 200
                # ws should close shortly
                closed = False
                for _ in range(8):
                    try:
                        await asyncio.wait_for(ws_b.recv(), timeout=2)
                    except websockets.ConnectionClosed:
                        closed = True
                        break
                    except asyncio.TimeoutError:
                        break
                assert closed or ws_b.closed
            finally:
                try:
                    await ws_b.close()
                except Exception:
                    pass

        asyncio.run(run())

    def test_ws_send_to_channel_and_readonly_blocks_member(self, admin):
        # create a readonly channel
        name = f"TEST{uuid.uuid4().hex[:6]}"
        ch = admin.post(f"{BASE_URL}/api/channels",
                        json={"name": name, "is_readonly": True}).json()
        cid = ch["id"]
        m = _new_member(admin, "ro")
        member_token = _jwt_for(m._uname, m._pw)

        async def run():
            ws_b = await websockets.connect(f"{WS_URL}?token={member_token}")
            try:
                await asyncio.wait_for(ws_b.recv(), timeout=5)  # hello
                await ws_b.send(json.dumps({"type": "send", "channel_id": cid, "text": "blocked"}))
                got_err = False
                for _ in range(6):
                    try:
                        evt = json.loads(await asyncio.wait_for(ws_b.recv(), timeout=2))
                    except asyncio.TimeoutError:
                        break
                    if evt.get("type") == "error" and "read-only" in evt.get("message", "").lower():
                        got_err = True
                        break
                assert got_err, "missed read-only error frame"
            finally:
                await ws_b.close()
            # admin can still send
            admin_token = _jwt_for("Hero", "wppq2001..")
            ws_a = await websockets.connect(f"{WS_URL}?token={admin_token}")
            try:
                await asyncio.wait_for(ws_a.recv(), timeout=5)
                text = f"TEST_ro_{uuid.uuid4().hex[:6]}"
                await ws_a.send(json.dumps({"type": "send", "channel_id": cid, "text": text}))
                got = False
                for _ in range(8):
                    try:
                        evt = json.loads(await asyncio.wait_for(ws_a.recv(), timeout=3))
                    except asyncio.TimeoutError:
                        break
                    if evt.get("type") == "message" and evt["message"]["text"] == text:
                        got = True
                        break
                assert got, "admin send to readonly failed"
            finally:
                await ws_a.close()

        asyncio.run(run())
        admin.delete(f"{BASE_URL}/api/channels/{cid}")
