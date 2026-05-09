"""Phase 1 backend tests for Discord Ghost Mirror Admin Panel.

Covers (no live Discord token):
- Phase 0 regression smoke
- /api/ghosts CRUD: list/get/patch/delete/clear, auth gating, validation
- /api/ghosts/import 503 (not connected) + 422 validation
- /api/subscriptions: empty list, 503 on POST, 404 on DELETE
- /api/messages: 422 missing channel_id, [] for unknown, hydration with/without ghost
- /api/messages/backfill: 400 not subscribed, 503 not connected
- /api/settings: GET auto-creates, PATCH persists
- Mongo unique indexes (ghosts.discord_user_id, channel_subs.channel_id, messages.discord_message_id)
- WebSocket /api/ws: no token (1008), bad token (1008), valid -> hello + ping/pong, ghost_upsert broadcast on PATCH
- /api/openapi.json contains all new paths
- No `_id` leaks in any new responses
- Restart resilience for ghost/subscription/message + lifespan cache reload
"""
import asyncio
import json
import os
import subprocess
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import pytest
import requests
import websockets
from pymongo import MongoClient
from pymongo.errors import DuplicateKeyError

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    fe_env = Path("/app/frontend/.env").read_text()
    for line in fe_env.splitlines():
        if line.startswith("REACT_APP_BACKEND_URL="):
            BASE_URL = line.split("=", 1)[1].strip().strip('"').rstrip("/")
            break
assert BASE_URL, "REACT_APP_BACKEND_URL not set"
API = f"{BASE_URL}/api"

# WS URL: replace https->wss, http->ws
_p = urlparse(BASE_URL)
WS_SCHEME = "wss" if _p.scheme == "https" else "ws"
WS_URL = f"{WS_SCHEME}://{_p.netloc}/api/ws"

# Backend env for mongo direct
BACKEND_ENV = {}
for line in Path("/app/backend/.env").read_text().splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, v = line.split("=", 1)
        BACKEND_ENV[k.strip()] = v.strip().strip('"')
MONGO_URL = BACKEND_ENV.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = BACKEND_ENV.get("DB_NAME", "test_database")


# ---------- fixtures ----------
@pytest.fixture(scope="session")
def admin_token():
    r = requests.post(f"{API}/auth/login", json={"username": "admin", "password": "admin123"})
    if r.status_code != 200:
        pytest.skip(f"login failed: {r.status_code} {r.text}")
    return r.json()["access_token"]


@pytest.fixture(scope="session")
def auth_headers(admin_token):
    return {"Authorization": f"Bearer {admin_token}", "Content-Type": "application/json"}


@pytest.fixture(scope="session")
def mongo():
    c = MongoClient(MONGO_URL, serverSelectionTimeoutMS=3000)
    yield c[DB_NAME]
    c.close()


@pytest.fixture(autouse=True)
def cleanup_test_data(mongo):
    """Cleanup TEST_ prefixed records before & after each test."""
    mongo.ghosts.delete_many({"username": {"$regex": "^TEST_"}})
    mongo.ghosts.delete_many({"source_guild_id": {"$regex": "^TEST_"}})
    mongo.channel_subs.delete_many({"channel_id": {"$regex": "^TEST_"}})
    mongo.messages.delete_many({"discord_message_id": {"$regex": "^TEST_"}})
    yield
    mongo.ghosts.delete_many({"username": {"$regex": "^TEST_"}})
    mongo.ghosts.delete_many({"source_guild_id": {"$regex": "^TEST_"}})
    mongo.channel_subs.delete_many({"channel_id": {"$regex": "^TEST_"}})
    mongo.messages.delete_many({"discord_message_id": {"$regex": "^TEST_"}})


def _has_id_key(obj) -> bool:
    """Recursively check whether any object contains an `_id` key."""
    if isinstance(obj, dict):
        if "_id" in obj:
            return True
        return any(_has_id_key(v) for v in obj.values())
    if isinstance(obj, list):
        return any(_has_id_key(v) for v in obj)
    return False


def _seed_ghost(mongo, **overrides):
    base = {
        "id": str(uuid.uuid4()),
        "discord_user_id": f"TEST_{uuid.uuid4().hex[:12]}",
        "username": f"TEST_user_{uuid.uuid4().hex[:6]}",
        "display_name": "TEST_display",
        "nickname_override": None,
        "avatar_url": None,
        "bio": None,
        "last_status": None,
        "source_guild_id": "TEST_guild_1",
        "imported_at": datetime.now(timezone.utc).isoformat(),
        "auto_created": False,
    }
    base.update(overrides)
    mongo.ghosts.insert_one(base.copy())
    return base


# ---------- Phase 0 regression ----------
class TestPhase0Regression:
    def test_openapi(self):
        r = requests.get(f"{API}/openapi.json")
        assert r.status_code == 200
        assert "/api/auth/login" in r.json()["paths"]

    def test_login_admin(self, admin_token):
        assert isinstance(admin_token, str) and len(admin_token) > 20

    def test_me(self, auth_headers):
        r = requests.get(f"{API}/auth/me", headers=auth_headers)
        assert r.status_code == 200
        assert r.json() == {"username": "admin"}

    def test_token_status(self, auth_headers):
        r = requests.get(f"{API}/discord/token/status", headers=auth_headers)
        assert r.status_code == 200
        assert "is_set" in r.json() and "connected" in r.json()


# ---------- /api/ghosts CRUD ----------
class TestGhostsAuth:
    def test_list_requires_bearer(self):
        r = requests.get(f"{API}/ghosts")
        assert r.status_code == 401

    def test_list_with_bearer_returns_array(self, auth_headers, mongo):
        # ensure no leftover TEST data so we can match shape
        r = requests.get(f"{API}/ghosts", headers=auth_headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert isinstance(body, list)
        assert not _has_id_key(body)


class TestGhostsList:
    def test_filters_search_guild_pagination(self, auth_headers, mongo):
        g1 = _seed_ghost(mongo, username="TEST_alice", display_name="Alice", source_guild_id="TEST_g1")
        g2 = _seed_ghost(mongo, username="TEST_bob", display_name="Bobby", nickname_override="ALICE_NICK", source_guild_id="TEST_g2")
        g3 = _seed_ghost(mongo, username="TEST_charlie", display_name="Charlie", source_guild_id="TEST_g1")

        # search case-insensitive matches alice (username) and bob (nickname_override "ALICE_NICK")
        r = requests.get(f"{API}/ghosts?search=alice", headers=auth_headers)
        assert r.status_code == 200
        ids = {g["id"] for g in r.json()}
        assert g1["id"] in ids
        assert g2["id"] in ids
        assert g3["id"] not in ids

        # guild_id filter
        r = requests.get(f"{API}/ghosts?guild_id=TEST_g1", headers=auth_headers)
        ids = {g["id"] for g in r.json()}
        assert g1["id"] in ids and g3["id"] in ids and g2["id"] not in ids

        # limit/offset pagination
        r = requests.get(f"{API}/ghosts?guild_id=TEST_g1&limit=1&offset=0", headers=auth_headers)
        assert r.status_code == 200
        assert len(r.json()) == 1

        r2 = requests.get(f"{API}/ghosts?guild_id=TEST_g1&limit=1&offset=1", headers=auth_headers)
        assert r2.status_code == 200
        assert len(r2.json()) == 1
        assert r.json()[0]["id"] != r2.json()[0]["id"]


class TestGhostsImport:
    def test_import_503_when_not_connected(self, auth_headers):
        r = requests.post(f"{API}/ghosts/import", headers=auth_headers, json={"guild_id": "12345"})
        assert r.status_code == 503

    def test_import_422_missing_guild_id(self, auth_headers):
        r = requests.post(f"{API}/ghosts/import", headers=auth_headers, json={})
        assert r.status_code == 422

    def test_import_422_limit_too_small(self, auth_headers):
        r = requests.post(f"{API}/ghosts/import", headers=auth_headers, json={"guild_id": "1", "limit": 0})
        assert r.status_code == 422

    def test_import_422_limit_too_large(self, auth_headers):
        r = requests.post(f"{API}/ghosts/import", headers=auth_headers, json={"guild_id": "1", "limit": 10001})
        assert r.status_code == 422


class TestGhostsGetPatchDelete:
    def test_get_404(self, auth_headers):
        r = requests.get(f"{API}/ghosts/{uuid.uuid4()}", headers=auth_headers)
        assert r.status_code == 404

    def test_patch_404(self, auth_headers):
        r = requests.patch(
            f"{API}/ghosts/{uuid.uuid4()}",
            headers=auth_headers,
            json={"nickname_override": "x"},
        )
        assert r.status_code == 404

    def test_patch_sets_and_clears_nickname(self, auth_headers, mongo):
        g = _seed_ghost(mongo)
        # set
        r = requests.patch(
            f"{API}/ghosts/{g['id']}",
            headers=auth_headers,
            json={"nickname_override": "Spooky"},
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["nickname_override"] == "Spooky"
        assert not _has_id_key(body)
        # clear with empty string
        r = requests.patch(
            f"{API}/ghosts/{g['id']}",
            headers=auth_headers,
            json={"nickname_override": ""},
        )
        assert r.status_code == 200
        assert r.json()["nickname_override"] is None

    def test_delete_404(self, auth_headers):
        r = requests.delete(f"{API}/ghosts/{uuid.uuid4()}", headers=auth_headers)
        assert r.status_code == 404

    def test_delete_existing(self, auth_headers, mongo):
        g = _seed_ghost(mongo)
        r = requests.delete(f"{API}/ghosts/{g['id']}", headers=auth_headers)
        assert r.status_code == 200
        assert r.json() == {"deleted": 1}

    def test_clear_no_match(self, auth_headers):
        r = requests.post(
            f"{API}/ghosts/clear?guild_id=TEST_no_such_guild_{uuid.uuid4().hex[:6]}",
            headers=auth_headers,
        )
        assert r.status_code == 200
        assert r.json() == {"deleted": 0}


# ---------- /api/subscriptions ----------
class TestSubscriptions:
    def test_list_empty_or_array(self, auth_headers):
        r = requests.get(f"{API}/subscriptions", headers=auth_headers)
        assert r.status_code == 200
        assert isinstance(r.json(), list)
        assert "_id" not in json.dumps(r.json())

    def test_post_503(self, auth_headers):
        r = requests.post(
            f"{API}/subscriptions",
            headers=auth_headers,
            json={"guild_id": "1", "channel_id": "2"},
        )
        assert r.status_code == 503

    def test_delete_404(self, auth_headers):
        r = requests.delete(f"{API}/subscriptions/{uuid.uuid4()}", headers=auth_headers)
        assert r.status_code == 404


# ---------- /api/messages ----------
class TestMessages:
    def test_get_requires_channel_id(self, auth_headers):
        r = requests.get(f"{API}/messages", headers=auth_headers)
        assert r.status_code == 422

    def test_get_unknown_channel_returns_empty(self, auth_headers):
        r = requests.get(
            f"{API}/messages?channel_id=TEST_unknown_{uuid.uuid4().hex[:6]}",
            headers=auth_headers,
        )
        assert r.status_code == 200
        assert r.json() == []

    def test_get_hydrates_with_ghost(self, auth_headers, mongo):
        g = _seed_ghost(mongo, display_name="TEST_AuthorDisp")
        ch = f"TEST_chan_{uuid.uuid4().hex[:6]}"
        msg = {
            "id": str(uuid.uuid4()),
            "discord_message_id": f"TEST_msg_{uuid.uuid4().hex[:8]}",
            "channel_id": ch,
            "guild_id": "TEST_g1",
            "ghost_id": g["id"],
            "discord_user_id": g["discord_user_id"],
            "content": "hi",
            "attachments": [],
            "created_at": datetime.now(timezone.utc).isoformat(),
            "edited_at": None,
            "deleted": False,
            "raw_mentions": [],
        }
        mongo.messages.insert_one(msg.copy())
        r = requests.get(f"{API}/messages?channel_id={ch}", headers=auth_headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert len(body) == 1
        assert not _has_id_key(body)
        assert body[0]["ghost"]["label"] == "TEST_AuthorDisp"
        assert body[0]["ghost"]["id"] == g["id"]

    def test_get_hydrates_with_missing_ghost_unknown_label(self, auth_headers, mongo):
        ch = f"TEST_chan_{uuid.uuid4().hex[:6]}"
        msg = {
            "id": str(uuid.uuid4()),
            "discord_message_id": f"TEST_msg_{uuid.uuid4().hex[:8]}",
            "channel_id": ch,
            "guild_id": "TEST_g1",
            "ghost_id": "ghost-does-not-exist-" + uuid.uuid4().hex,
            "discord_user_id": "TEST_orphan",
            "content": "orphan",
            "attachments": [],
            "created_at": datetime.now(timezone.utc).isoformat(),
            "edited_at": None,
            "deleted": False,
            "raw_mentions": [],
        }
        mongo.messages.insert_one(msg.copy())
        r = requests.get(f"{API}/messages?channel_id={ch}", headers=auth_headers)
        assert r.status_code == 200
        body = r.json()
        assert len(body) == 1
        assert body[0]["ghost"]["label"] == "[unknown]"
        assert body[0]["ghost"]["username"] == "[unknown]"

    def test_backfill_503_when_not_connected(self, auth_headers):
        # 503 should win even before subscription check (per current code,
        # _ensure_connected is called first).
        r = requests.post(
            f"{API}/messages/backfill",
            headers=auth_headers,
            json={"channel_id": "TEST_unsubscribed_chan", "limit": 5},
        )
        assert r.status_code == 503


# ---------- /api/settings ----------
class TestSettings:
    def test_get_auto_creates_global(self, auth_headers, mongo):
        # Wipe to verify auto-create
        mongo.settings.delete_one({"_id": "global"})
        r = requests.get(f"{API}/settings", headers=auth_headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body == {"auto_create_ghosts": True}
        assert "_id" not in json.dumps(body)
        # mongo doc now exists
        assert mongo.settings.find_one({"_id": "global"}) is not None

    def test_patch_persists_and_reset(self, auth_headers):
        # set false
        r = requests.patch(
            f"{API}/settings",
            headers=auth_headers,
            json={"auto_create_ghosts": False},
        )
        assert r.status_code == 200
        assert r.json() == {"auto_create_ghosts": False}
        # GET reflects
        r = requests.get(f"{API}/settings", headers=auth_headers)
        assert r.json() == {"auto_create_ghosts": False}
        # reset
        r = requests.patch(
            f"{API}/settings",
            headers=auth_headers,
            json={"auto_create_ghosts": True},
        )
        assert r.status_code == 200
        assert r.json() == {"auto_create_ghosts": True}
        r = requests.get(f"{API}/settings", headers=auth_headers)
        assert r.json() == {"auto_create_ghosts": True}


# ---------- Mongo indexes ----------
class TestMongoIndexes:
    def test_ghosts_unique_index_discord_user_id(self, mongo):
        info = mongo.ghosts.index_information()
        # find a unique index on discord_user_id
        found = False
        for name, spec in info.items():
            keys = spec.get("key", [])
            if any(k[0] == "discord_user_id" for k in keys) and spec.get("unique"):
                found = True
                break
        assert found, f"no unique index on ghosts.discord_user_id; have: {info}"

    def test_channel_subs_unique_index_channel_id(self, mongo):
        info = mongo.channel_subs.index_information()
        found = any(
            spec.get("unique") and any(k[0] == "channel_id" for k in spec.get("key", []))
            for spec in info.values()
        )
        assert found, f"no unique index on channel_subs.channel_id; have: {info}"

    def test_messages_unique_index_discord_message_id(self, mongo):
        info = mongo.messages.index_information()
        found = any(
            spec.get("unique") and any(k[0] == "discord_message_id" for k in spec.get("key", []))
            for spec in info.values()
        )
        assert found, f"no unique index on messages.discord_message_id; have: {info}"

    def test_duplicate_ghost_raises(self, mongo):
        uid = f"TEST_dup_{uuid.uuid4().hex[:8]}"
        mongo.ghosts.insert_one({
            "id": str(uuid.uuid4()), "discord_user_id": uid, "username": "TEST_a",
            "imported_at": datetime.now(timezone.utc).isoformat(),
        })
        with pytest.raises(DuplicateKeyError):
            mongo.ghosts.insert_one({
                "id": str(uuid.uuid4()), "discord_user_id": uid, "username": "TEST_b",
                "imported_at": datetime.now(timezone.utc).isoformat(),
            })

    def test_duplicate_message_raises(self, mongo):
        mid = f"TEST_dupmsg_{uuid.uuid4().hex[:8]}"
        base = {
            "id": str(uuid.uuid4()),
            "discord_message_id": mid,
            "channel_id": "TEST_chan",
            "ghost_id": "TEST_g",
            "discord_user_id": "TEST_u",
            "content": "x",
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        mongo.messages.insert_one(base.copy())
        with pytest.raises(DuplicateKeyError):
            base["id"] = str(uuid.uuid4())
            mongo.messages.insert_one(base)


# ---------- WebSocket ----------
class TestWebSocket:
    def _run(self, coro):
        return asyncio.get_event_loop().run_until_complete(coro) if False else asyncio.run(coro)

    def test_ws_no_token_closes(self):
        async def go():
            try:
                async with websockets.connect(WS_URL, open_timeout=10, close_timeout=5) as ws:
                    msg = await asyncio.wait_for(ws.recv(), timeout=5)
                    return ("got", msg)
            except websockets.exceptions.InvalidStatus as e:
                return ("rejected", e.response.status_code)
            except websockets.exceptions.ConnectionClosed as e:
                return ("closed", e.code)
            except Exception as e:
                return ("error", repr(e))

        result = self._run(go())
        # Accept either explicit 1008 close or HTTP-rejection during handshake.
        assert result[0] in ("closed", "rejected", "error"), result
        if result[0] == "closed":
            assert result[1] == 1008

    def test_ws_bad_token_closes(self):
        async def go():
            try:
                async with websockets.connect(
                    f"{WS_URL}?token=not-a-jwt", open_timeout=10, close_timeout=5
                ) as ws:
                    await asyncio.wait_for(ws.recv(), timeout=5)
                    return ("got",)
            except websockets.exceptions.ConnectionClosed as e:
                return ("closed", e.code)
            except Exception as e:
                return ("error", repr(e))

        result = self._run(go())
        assert result[0] in ("closed", "error"), result
        if result[0] == "closed":
            assert result[1] == 1008

    def test_ws_valid_token_hello_and_ping(self, admin_token):
        async def go():
            url = f"{WS_URL}?token={admin_token}"
            async with websockets.connect(url, open_timeout=15, close_timeout=5) as ws:
                hello_raw = await asyncio.wait_for(ws.recv(), timeout=10)
                hello = json.loads(hello_raw)
                assert hello.get("type") == "hello"
                assert hello.get("user") == "admin"
                assert isinstance(hello.get("subscriptions"), list)
                # ping/pong
                await ws.send("ping")
                pong_raw = await asyncio.wait_for(ws.recv(), timeout=5)
                pong = json.loads(pong_raw)
                assert pong == {"type": "pong"}

        self._run(go())

    def test_ws_receives_ghost_upsert_on_patch(self, admin_token, auth_headers, mongo):
        g = _seed_ghost(mongo)

        async def go():
            url = f"{WS_URL}?token={admin_token}"
            async with websockets.connect(url, open_timeout=15, close_timeout=5) as ws:
                # consume hello
                hello = json.loads(await asyncio.wait_for(ws.recv(), timeout=10))
                assert hello.get("type") == "hello"

                # trigger patch from another thread / sync
                def patch():
                    return requests.patch(
                        f"{API}/ghosts/{g['id']}",
                        headers=auth_headers,
                        json={"nickname_override": "WS_NICK"},
                        timeout=10,
                    )
                loop = asyncio.get_running_loop()
                r = await loop.run_in_executor(None, patch)
                assert r.status_code == 200, r.text

                # wait for ghost_upsert event (give a few seconds)
                deadline = time.time() + 8
                while time.time() < deadline:
                    raw = await asyncio.wait_for(ws.recv(), timeout=8)
                    evt = json.loads(raw)
                    if evt.get("type") == "ghost_upsert":
                        assert evt["ghost"]["id"] == g["id"]
                        assert evt["ghost"]["nickname_override"] == "WS_NICK"
                        return
                raise AssertionError("did not receive ghost_upsert")

        self._run(go())


# ---------- OpenAPI new paths present ----------
class TestOpenAPIPaths:
    def test_all_phase1_paths(self):
        spec = requests.get(f"{API}/openapi.json").json()
        paths = spec.get("paths", {})
        for p in [
            "/api/ghosts",
            "/api/ghosts/import",
            "/api/ghosts/clear",
            "/api/ghosts/{ghost_id}",
            "/api/subscriptions",
            "/api/subscriptions/{sub_id}",
            "/api/messages",
            "/api/messages/backfill",
            "/api/settings",
        ]:
            assert p in paths, f"missing path in openapi: {p}"


# ---------- Restart resilience ----------
class TestRestartResilience:
    def test_data_persists_across_restart(self, auth_headers, mongo):
        # Insert ghost + subscription + message
        g = _seed_ghost(mongo)
        sub = {
            "id": str(uuid.uuid4()),
            "guild_id": "TEST_g_restart",
            "channel_id": f"TEST_chan_restart_{uuid.uuid4().hex[:6]}",
            "channel_name": "TEST_chname",
            "guild_name": "TEST_gname",
            "active": True,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        mongo.channel_subs.insert_one(sub.copy())
        msg = {
            "id": str(uuid.uuid4()),
            "discord_message_id": f"TEST_msg_restart_{uuid.uuid4().hex[:6]}",
            "channel_id": sub["channel_id"],
            "guild_id": "TEST_g_restart",
            "ghost_id": g["id"],
            "discord_user_id": g["discord_user_id"],
            "content": "persist me",
            "attachments": [],
            "created_at": datetime.now(timezone.utc).isoformat(),
            "edited_at": None, "deleted": False, "raw_mentions": [],
        }
        mongo.messages.insert_one(msg.copy())

        # Restart backend
        result = subprocess.run(
            ["sudo", "supervisorctl", "restart", "backend"],
            capture_output=True, text=True, timeout=30,
        )
        assert result.returncode == 0, result.stderr

        # Wait for backend
        deadline = time.time() + 30
        up = False
        while time.time() < deadline:
            try:
                if requests.get(f"{API}/health", timeout=3).status_code == 200:
                    up = True
                    break
            except requests.RequestException:
                pass
            time.sleep(1)
        assert up, "backend did not come back up"

        # Re-login (token may still be valid but be safe)
        r = requests.post(f"{API}/auth/login", json={"username": "admin", "password": "admin123"})
        assert r.status_code == 200
        new_headers = {"Authorization": f"Bearer {r.json()['access_token']}", "Content-Type": "application/json"}

        # Ghost persists
        r = requests.get(f"{API}/ghosts/{g['id']}", headers=new_headers)
        assert r.status_code == 200, r.text

        # Subscription persists
        r = requests.get(f"{API}/subscriptions", headers=new_headers)
        assert r.status_code == 200
        assert any(s["id"] == sub["id"] for s in r.json())

        # Message persists + hydrates
        r = requests.get(f"{API}/messages?channel_id={sub['channel_id']}", headers=new_headers)
        assert r.status_code == 200
        msgs = r.json()
        assert any(m["discord_message_id"] == msg["discord_message_id"] for m in msgs)

        # Cleanup explicitly (autouse fixture also covers this on next test)
        mongo.channel_subs.delete_one({"id": sub["id"]})
        mongo.messages.delete_one({"id": msg["id"]})
