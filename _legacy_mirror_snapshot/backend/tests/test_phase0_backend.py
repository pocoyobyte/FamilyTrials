"""Phase 0 backend tests for Discord Ghost Mirror Admin Panel.

Covers (no live Discord token):
- /api/openapi.json, /api/, /api/health
- /api/auth/login (success, wrong pw, unknown user, malformed body)
- /api/auth/me (no token, bad token, valid token)
- /api/discord/* auth gating (401 without bearer)
- /api/discord/token (validation/rejection, no persistence on bad token)
- /api/discord/token/status (default + after rejection)
- /api/discord/guilds, /channels, /members, /users when not connected (503)
- DELETE /api/discord/token idempotency
- Restart resilience (idempotent admin seed, single-doc) using direct Mongo + supervisor
- .env bootstrap (JWT_SECRET, TOKEN_ENCRYPTION_KEY)
- No mongo _id leakage in responses
"""

import json
import os
import subprocess
import time
from pathlib import Path

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/") if os.environ.get("REACT_APP_BACKEND_URL") else None

# Fallback: read from frontend .env directly (test agent process may not have it)
if not BASE_URL:
    fe_env = Path("/app/frontend/.env").read_text()
    for line in fe_env.splitlines():
        if line.startswith("REACT_APP_BACKEND_URL="):
            BASE_URL = line.split("=", 1)[1].strip().strip('"').rstrip("/")
            break

assert BASE_URL, "REACT_APP_BACKEND_URL not set"
API = f"{BASE_URL}/api"

# Read backend .env for direct DB checks
BACKEND_ENV = {}
for line in Path("/app/backend/.env").read_text().splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, v = line.split("=", 1)
        BACKEND_ENV[k.strip()] = v.strip().strip('"')

MONGO_URL = BACKEND_ENV.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = BACKEND_ENV.get("DB_NAME", "test_database")


# ---------- fixtures ----------
@pytest.fixture(scope="session")
def client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="session")
def admin_token(client):
    r = client.post(f"{API}/auth/login", json={"username": "admin", "password": "admin123"})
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


# ---------- meta / health ----------
class TestMeta:
    def test_openapi_spec(self, client):
        r = client.get(f"{API}/openapi.json")
        assert r.status_code == 200, r.text
        spec = r.json()
        assert spec.get("openapi", "").startswith("3.")
        assert "paths" in spec and isinstance(spec["paths"], dict)
        # sanity: a few of our routes are present
        assert "/api/auth/login" in spec["paths"]
        assert "/api/discord/token" in spec["paths"]

    def test_root_identity(self, client):
        r = client.get(f"{API}/")
        assert r.status_code == 200
        body = r.json()
        assert body.get("service") == "ghost-mirror"
        assert body.get("phase") == 0
        assert body.get("status") == "ok"

    def test_health_initial(self, client):
        r = client.get(f"{API}/health")
        assert r.status_code == 200
        body = r.json()
        assert body == {"ok": True, "discord_connected": False}


# ---------- auth ----------
class TestAuth:
    def test_login_success(self, client):
        r = client.post(f"{API}/auth/login", json={"username": "admin", "password": "admin123"})
        assert r.status_code == 200, r.text
        body = r.json()
        assert isinstance(body.get("access_token"), str) and len(body["access_token"]) > 20
        assert body.get("token_type") == "bearer"
        assert body.get("user", {}).get("username") == "admin"
        # No internal _id leakage
        assert "_id" not in json.dumps(body)

    def test_login_wrong_password(self, client):
        r = client.post(f"{API}/auth/login", json={"username": "admin", "password": "wrong"})
        assert r.status_code == 401
        assert "credential" in r.json().get("detail", "").lower()

    def test_login_unknown_user(self, client):
        r = client.post(f"{API}/auth/login", json={"username": "nobody", "password": "whatever"})
        assert r.status_code == 401

    def test_login_malformed_body(self, client):
        r = client.post(f"{API}/auth/login", json={"foo": "bar"})
        assert r.status_code == 422

    def test_me_without_bearer(self, client):
        r = requests.get(f"{API}/auth/me")
        assert r.status_code == 401

    def test_me_with_invalid_bearer(self, client):
        r = requests.get(f"{API}/auth/me", headers={"Authorization": "Bearer not-a-jwt"})
        assert r.status_code == 401

    def test_me_with_valid_bearer(self, auth_headers):
        r = requests.get(f"{API}/auth/me", headers=auth_headers)
        assert r.status_code == 200
        body = r.json()
        assert body == {"username": "admin"}
        # No internal _id leakage
        assert "_id" not in body


# ---------- discord auth gating (401 without bearer) ----------
class TestDiscordAuthGating:
    @pytest.mark.parametrize("method,path", [
        ("GET", "/discord/token/status"),
        ("POST", "/discord/token"),
        ("DELETE", "/discord/token"),
        ("GET", "/discord/guilds"),
        ("GET", "/discord/guilds/123/channels"),
        ("GET", "/discord/guilds/123/members?limit=100"),
        ("GET", "/discord/users/456"),
    ])
    def test_requires_bearer(self, method, path):
        url = f"{API}{path}"
        if method == "POST":
            r = requests.post(url, json={"token": "x" * 20})
        elif method == "DELETE":
            r = requests.delete(url)
        else:
            r = requests.get(url)
        assert r.status_code == 401, f"{method} {path} => {r.status_code}"


# ---------- discord token mgmt ----------
class TestDiscordToken:
    def test_status_default_no_token(self, auth_headers, mongo):
        # Make sure no token doc exists first (best effort)
        mongo.discord_token.delete_one({"_id": "singleton"})
        r = requests.get(f"{API}/discord/token/status", headers=auth_headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body == {"is_set": False, "connected": False, "user": None}
        assert "_id" not in json.dumps(body)

    def test_post_token_empty_string_422(self, auth_headers):
        # Pydantic min_length=10
        r = requests.post(f"{API}/discord/token", headers=auth_headers, json={"token": ""})
        assert r.status_code == 422

    def test_post_token_too_short_422(self, auth_headers):
        r = requests.post(f"{API}/discord/token", headers=auth_headers, json={"token": "short"})
        assert r.status_code == 422

    def test_post_token_invalid_returns_400_and_not_stored(self, auth_headers, mongo):
        # Ensure starting state clean
        mongo.discord_token.delete_one({"_id": "singleton"})
        bogus = "this_is_definitely_not_a_real_discord_token_xxxxxxxxxxxx"
        r = requests.post(
            f"{API}/discord/token",
            headers=auth_headers,
            json={"token": bogus},
            timeout=30,
        )
        assert r.status_code == 400, f"expected 400, got {r.status_code}: {r.text}"
        detail = r.json().get("detail", "")
        assert "Invalid Discord token" in detail
        # Verify NOT stored
        r2 = requests.get(f"{API}/discord/token/status", headers=auth_headers)
        assert r2.status_code == 200
        assert r2.json()["is_set"] is False
        # Direct DB check
        assert mongo.discord_token.find_one({"_id": "singleton"}) is None

    def test_delete_token_idempotent(self, auth_headers):
        r = requests.delete(f"{API}/discord/token", headers=auth_headers)
        assert r.status_code == 200
        body = r.json()
        assert body == {"is_set": False, "connected": False, "user": None}


# ---------- discord 503 when not connected ----------
class TestDiscordNotConnected:
    def test_guilds_503(self, auth_headers):
        r = requests.get(f"{API}/discord/guilds", headers=auth_headers)
        assert r.status_code == 503
        assert "not connected" in r.json().get("detail", "").lower()

    def test_channels_503(self, auth_headers):
        r = requests.get(f"{API}/discord/guilds/12345/channels", headers=auth_headers)
        assert r.status_code == 503

    def test_members_503(self, auth_headers):
        r = requests.get(f"{API}/discord/guilds/12345/members?limit=100", headers=auth_headers)
        assert r.status_code == 503

    def test_users_503(self, auth_headers):
        r = requests.get(f"{API}/discord/users/12345", headers=auth_headers)
        assert r.status_code == 503


# ---------- env bootstrap + idempotent seed + restart resilience ----------
class TestRestartResilience:
    def test_env_bootstrapped(self):
        env_text = Path("/app/backend/.env").read_text()
        assert "JWT_SECRET=" in env_text
        assert "TOKEN_ENCRYPTION_KEY=" in env_text
        # Both should be non-empty
        assert BACKEND_ENV.get("JWT_SECRET")
        assert BACKEND_ENV.get("TOKEN_ENCRYPTION_KEY")

    def test_admins_collection_has_exactly_one_doc(self, mongo):
        count = mongo.admins.count_documents({"username": "admin"})
        assert count == 1, f"expected 1 admin, got {count}"

    def test_restart_keeps_login_working_and_idempotent_seed(self, client, mongo):
        before = mongo.admins.count_documents({})
        # Restart backend via supervisor
        result = subprocess.run(
            ["sudo", "supervisorctl", "restart", "backend"],
            capture_output=True, text=True, timeout=30,
        )
        assert result.returncode == 0, result.stderr

        # Wait for backend to come back up
        deadline = time.time() + 30
        up = False
        while time.time() < deadline:
            try:
                r = requests.get(f"{API}/health", timeout=3)
                if r.status_code == 200:
                    up = True
                    break
            except requests.RequestException:
                pass
            time.sleep(1)
        assert up, "backend did not come back up after restart"

        # Login still works
        r = client.post(f"{API}/auth/login", json={"username": "admin", "password": "admin123"})
        assert r.status_code == 200, r.text

        # Admin doc count unchanged (idempotent seed)
        after = mongo.admins.count_documents({})
        assert after == before, f"admins changed across restart: {before} -> {after}"
        assert mongo.admins.count_documents({"username": "admin"}) == 1
