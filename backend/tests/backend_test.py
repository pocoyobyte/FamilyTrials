"""
InviteChat Phase 1 — Backend test suite.

Covers:
- Auth: login (success/wrong/banned), logout, me
- Invites: 401 unauthenticated, 403 non-admin, 200 admin
- Redeem: success, used code, unknown code, duplicate username
- Channels: list, messages GET/POST, mute -> 403
- OpenAPI reachable
- WebSocket: hello frame, presence join/leave, broadcast
"""

import asyncio
import json
import os
import uuid

import pytest
import requests
import websockets
from motor.motor_asyncio import AsyncIOMotorClient

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/") if os.environ.get(
    "REACT_APP_BACKEND_URL"
) else None
# Fall back: read from frontend/.env directly
if not BASE_URL:
    with open("/app/frontend/.env") as f:
        for line in f:
            if line.startswith("REACT_APP_BACKEND_URL="):
                BASE_URL = line.split("=", 1)[1].strip().rstrip("/")
                break

WS_URL = BASE_URL.replace("https://", "wss://").replace("http://", "ws://") + "/api/ws"

MONGO_URL = "mongodb://localhost:27017"
DB_NAME = "test_database"


# --------------------------------------------------------------------------- #
# Shared fixtures
# --------------------------------------------------------------------------- #


@pytest.fixture(scope="session")
def admin_session():
    """A requests.Session that is logged in as admin Hero."""
    s = requests.Session()
    r = s.post(f"{BASE_URL}/api/auth/login", json={"username": "Hero", "password": "wppq2001.."})
    assert r.status_code == 200, f"admin login failed: {r.status_code} {r.text}"
    return s


@pytest.fixture(scope="session")
def member_session(admin_session):
    """Mint an invite as admin, redeem it as a brand-new member."""
    inv = admin_session.post(f"{BASE_URL}/api/invites")
    assert inv.status_code == 200, f"invite mint failed: {inv.text}"
    code = inv.json()["code"]

    s = requests.Session()
    username = f"TEST_member_{uuid.uuid4().hex[:6]}"
    r = s.post(
        f"{BASE_URL}/api/auth/redeem",
        json={"code": code, "username": username, "password": "memberpass123"},
    )
    assert r.status_code == 200, f"redeem failed: {r.text}"
    s._username = username  # type: ignore
    s._password = "memberpass123"  # type: ignore
    return s


# --------------------------------------------------------------------------- #
# Auth
# --------------------------------------------------------------------------- #


class TestAuth:
    def test_login_success(self):
        s = requests.Session()
        r = s.post(f"{BASE_URL}/api/auth/login", json={"username": "Hero", "password": "wppq2001.."})
        assert r.status_code == 200
        data = r.json()
        assert data["username"] == "Hero"
        assert data["role"] == "admin"
        assert "id" in data
        # cookie was set
        assert "access_token" in s.cookies

    def test_login_wrong_password(self):
        r = requests.post(f"{BASE_URL}/api/auth/login", json={"username": "Hero", "password": "wrong"})
        assert r.status_code == 401

    def test_login_banned_user(self):
        # create a user via redeem, flip is_banned=true in mongo, attempt login
        admin = requests.Session()
        admin.post(f"{BASE_URL}/api/auth/login", json={"username": "Hero", "password": "wppq2001.."})
        inv = admin.post(f"{BASE_URL}/api/invites").json()

        username = f"TEST_banned_{uuid.uuid4().hex[:6]}"
        s = requests.Session()
        r = s.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": inv["code"], "username": username, "password": "bannedpass"},
        )
        assert r.status_code == 200

        async def _ban():
            client = AsyncIOMotorClient(MONGO_URL)
            await client[DB_NAME].users.update_one({"username": username}, {"$set": {"is_banned": True}})
            client.close()

        asyncio.get_event_loop().run_until_complete(_ban())

        r = requests.post(f"{BASE_URL}/api/auth/login", json={"username": username, "password": "bannedpass"})
        assert r.status_code == 403
        assert "banned" in r.json()["detail"].lower()

    def test_me_unauthenticated(self):
        r = requests.get(f"{BASE_URL}/api/auth/me")
        assert r.status_code == 401

    def test_me_authenticated(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/auth/me")
        assert r.status_code == 200
        assert r.json()["username"] == "Hero"

    def test_logout_clears_cookie(self):
        s = requests.Session()
        s.post(f"{BASE_URL}/api/auth/login", json={"username": "Hero", "password": "wppq2001.."})
        assert "access_token" in s.cookies
        r = s.post(f"{BASE_URL}/api/auth/logout")
        assert r.status_code == 200
        # cookie should be cleared in next /me call
        r2 = requests.get(f"{BASE_URL}/api/auth/me")
        assert r2.status_code == 401


# --------------------------------------------------------------------------- #
# Invites & redeem
# --------------------------------------------------------------------------- #


class TestInvites:
    def test_invite_unauthenticated_401(self):
        r = requests.post(f"{BASE_URL}/api/invites")
        assert r.status_code == 401

    def test_invite_member_403(self, member_session):
        r = member_session.post(f"{BASE_URL}/api/invites")
        assert r.status_code == 403

    def test_invite_admin_200(self, admin_session):
        r = admin_session.post(f"{BASE_URL}/api/invites")
        assert r.status_code == 200
        data = r.json()
        assert "code" in data
        assert len(data["code"]) == 8
        assert "created_at" in data

    def test_redeem_used_code_400(self, admin_session):
        code = admin_session.post(f"{BASE_URL}/api/invites").json()["code"]
        username = f"TEST_redeem_{uuid.uuid4().hex[:6]}"
        r1 = requests.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": code, "username": username, "password": "pw123456"},
        )
        assert r1.status_code == 200
        # second attempt
        r2 = requests.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": code, "username": f"TEST_redeem2_{uuid.uuid4().hex[:6]}", "password": "pw123456"},
        )
        assert r2.status_code == 400

    def test_redeem_unknown_code_404(self):
        r = requests.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": "ZZZZZZZZ", "username": f"TEST_x_{uuid.uuid4().hex[:6]}", "password": "pw123456"},
        )
        assert r.status_code == 404

    def test_redeem_duplicate_username_409(self, admin_session):
        c1 = admin_session.post(f"{BASE_URL}/api/invites").json()["code"]
        c2 = admin_session.post(f"{BASE_URL}/api/invites").json()["code"]
        username = f"TEST_dup_{uuid.uuid4().hex[:6]}"
        r1 = requests.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": c1, "username": username, "password": "pw123456"},
        )
        assert r1.status_code == 200
        r2 = requests.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": c2, "username": username, "password": "pw123456"},
        )
        assert r2.status_code == 409


# --------------------------------------------------------------------------- #
# Channels & messages
# --------------------------------------------------------------------------- #


class TestChannels:
    def test_list_channels(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/channels")
        assert r.status_code == 200
        chs = r.json()
        assert any(c["name"] == "Main" for c in chs)
        main = next(c for c in chs if c["name"] == "Main")
        assert "id" in main and "is_readonly" in main

    def test_post_message_and_get(self, admin_session):
        chs = admin_session.get(f"{BASE_URL}/api/channels").json()
        cid = next(c for c in chs if c["name"] == "Main")["id"]

        text = f"TEST_msg_{uuid.uuid4().hex[:6]}"
        post = admin_session.post(f"{BASE_URL}/api/channels/{cid}/messages", json={"text": text})
        assert post.status_code == 200
        msg = post.json()
        assert msg["text"] == text
        assert msg["username_snapshot"] == "Hero"
        assert msg["channel_id"] == cid
        assert "id" in msg and "created_at" in msg

        # GET should include it (last 50, ascending)
        get = admin_session.get(f"{BASE_URL}/api/channels/{cid}/messages")
        assert get.status_code == 200
        rows = get.json()
        assert len(rows) <= 50
        assert any(r["text"] == text for r in rows)
        # ascending order
        if len(rows) >= 2:
            assert rows[0]["created_at"] <= rows[-1]["created_at"]

    def test_muted_user_403(self, admin_session):
        # create a fresh member, mute via mongo, attempt to post
        inv = admin_session.post(f"{BASE_URL}/api/invites").json()
        username = f"TEST_muted_{uuid.uuid4().hex[:6]}"
        s = requests.Session()
        r = s.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": inv["code"], "username": username, "password": "mutedpass"},
        )
        assert r.status_code == 200

        async def _mute():
            client = AsyncIOMotorClient(MONGO_URL)
            await client[DB_NAME].users.update_one({"username": username}, {"$set": {"is_muted": True}})
            client.close()

        asyncio.get_event_loop().run_until_complete(_mute())

        chs = s.get(f"{BASE_URL}/api/channels").json()
        cid = next(c for c in chs if c["name"] == "Main")["id"]
        r2 = s.post(f"{BASE_URL}/api/channels/{cid}/messages", json={"text": "should fail"})
        assert r2.status_code == 403


# --------------------------------------------------------------------------- #
# OpenAPI
# --------------------------------------------------------------------------- #


class TestOpenAPI:
    def test_openapi_reachable(self):
        r = requests.get(f"{BASE_URL}/api/openapi.json")
        assert r.status_code == 200
        spec = r.json()
        paths = spec.get("paths", {})
        # spot-check critical paths
        for p in [
            "/api/auth/login",
            "/api/auth/redeem",
            "/api/auth/logout",
            "/api/auth/me",
            "/api/invites",
            "/api/channels",
            "/api/channels/{channel_id}/messages",
        ]:
            assert p in paths, f"missing {p} in openapi"


# --------------------------------------------------------------------------- #
# WebSocket
# --------------------------------------------------------------------------- #


def _jwt_for(username: str, password: str) -> str:
    """Login via REST then extract the cookie value (which is the JWT)."""
    s = requests.Session()
    r = s.post(f"{BASE_URL}/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return s.cookies.get("access_token")


class TestWebSocket:
    def test_ws_hello_frame(self):
        token = _jwt_for("Hero", "wppq2001..")

        async def run():
            async with websockets.connect(f"{WS_URL}?token={token}") as ws:
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
                assert msg["type"] == "hello"
                assert msg["user"]["username"] == "Hero"
                assert isinstance(msg["online"], list)

        asyncio.get_event_loop().run_until_complete(run())

    def test_ws_presence_and_broadcast(self, admin_session):
        # create a fresh member for second socket
        inv = admin_session.post(f"{BASE_URL}/api/invites").json()
        m_username = f"TEST_ws_{uuid.uuid4().hex[:6]}"
        s = requests.Session()
        s.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": inv["code"], "username": m_username, "password": "wspass123"},
        )
        admin_token = _jwt_for("Hero", "wppq2001..")
        member_token = _jwt_for(m_username, "wspass123")

        async def run():
            ws_a = await websockets.connect(f"{WS_URL}?token={admin_token}")
            try:
                # consume hello
                hello_a = json.loads(await asyncio.wait_for(ws_a.recv(), timeout=5))
                assert hello_a["type"] == "hello"

                # connect 2nd user
                ws_b = await websockets.connect(f"{WS_URL}?token={member_token}")
                try:
                    hello_b = json.loads(await asyncio.wait_for(ws_b.recv(), timeout=5))
                    assert hello_b["type"] == "hello"

                    # admin should receive presence_join for member
                    saw_join = False
                    for _ in range(5):
                        try:
                            evt = json.loads(await asyncio.wait_for(ws_a.recv(), timeout=3))
                        except asyncio.TimeoutError:
                            break
                        if evt.get("type") == "presence_join" and evt["user"]["username"] == m_username:
                            saw_join = True
                            break
                    assert saw_join, "did not receive presence_join"

                    # member sends a message — admin should get the broadcast
                    text = f"TEST_ws_msg_{uuid.uuid4().hex[:6]}"
                    await ws_b.send(json.dumps({"type": "send", "text": text}))

                    saw_msg = False
                    for _ in range(8):
                        try:
                            evt = json.loads(await asyncio.wait_for(ws_a.recv(), timeout=3))
                        except asyncio.TimeoutError:
                            break
                        if evt.get("type") == "message" and evt["message"]["text"] == text:
                            saw_msg = True
                            assert evt["message"]["username_snapshot"] == m_username
                            break
                    assert saw_msg, "did not receive broadcast message"
                finally:
                    await ws_b.close()

                # after b disconnects, admin should get presence_leave
                saw_leave = False
                for _ in range(5):
                    try:
                        evt = json.loads(await asyncio.wait_for(ws_a.recv(), timeout=3))
                    except asyncio.TimeoutError:
                        break
                    if evt.get("type") == "presence_leave":
                        saw_leave = True
                        break
                assert saw_leave, "did not receive presence_leave"
            finally:
                await ws_a.close()

        asyncio.get_event_loop().run_until_complete(run())
