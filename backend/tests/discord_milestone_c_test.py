"""
Milestone C — Discord Mirror frontend port supporting backend bits.
Verifies the Discord admin sub-tab API surface and negative auth.
"""
import os
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://discord-ghost-admin.preview.emergentagent.com").rstrip("/")
ADMIN_USER = "Hero"
ADMIN_PASS = "wppq2001.."
GUILD_ID = "828746399255887904"
CHANNEL_ID = "832041948181168195"


@pytest.fixture(scope="session")
def admin_session():
    s = requests.Session()
    r = s.post(f"{BASE_URL}/api/auth/login",
               json={"username": ADMIN_USER, "password": ADMIN_PASS},
               timeout=10)
    assert r.status_code == 200, r.text
    return s


# --- Negative auth ---

class TestNegativeAuth:
    def test_health_no_cookie(self):
        r = requests.get(f"{BASE_URL}/api/discord/health", timeout=10)
        assert r.status_code in (401, 403)

    def test_ghosts_no_cookie(self):
        r = requests.get(f"{BASE_URL}/api/discord/ghosts?limit=10", timeout=10)
        assert r.status_code in (401, 403)


# --- Discord sub-tab endpoints (admin) ---

class TestDiscordEndpoints:
    def test_health_shape(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/discord/health", timeout=10)
        assert r.status_code == 200, r.text
        data = r.json()
        assert "gateway" in data and "links" in data and "ghosts" in data and "drops" in data
        assert data["gateway"].get("connected") is True
        assert data["links"]["count"] >= 1
        assert data["ghosts"]["total"] >= 50
        for k in ("bot", "command", "empty"):
            assert isinstance(data["drops"].get(k), int)

    def test_token_status(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/discord/token/status", timeout=10)
        assert r.status_code == 200, r.text
        data = r.json()
        # Expect connected as alyssalolita
        assert data.get("connected") is True or data.get("present") is True

    def test_guilds(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/discord/guilds", timeout=10)
        assert r.status_code == 200, r.text
        data = r.json()
        # Find E-Girl World
        guilds = data if isinstance(data, list) else data.get("items", [])
        ids = [str(g.get("id")) for g in guilds]
        assert GUILD_ID in ids

    def test_guild_channels(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/discord/guilds/{GUILD_ID}/channels", timeout=10)
        assert r.status_code == 200, r.text
        data = r.json()
        chans = data if isinstance(data, list) else data.get("items", [])
        ids = [str(c.get("id")) for c in chans]
        assert CHANNEL_ID in ids

    def test_channel_links(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/discord/channels/links", timeout=10)
        assert r.status_code == 200, r.text
        data = r.json()
        links = data if isinstance(data, list) else data.get("items", [])
        assert len(links) >= 1
        # at least one link should reference our discord channel
        found = any(str(l.get("discord_channel_id") or l.get("channel_id") or "") == CHANNEL_ID for l in links)
        assert found, f"links={links}"

    def test_ghosts(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/discord/ghosts?limit=10", timeout=10)
        assert r.status_code == 200, r.text
        data = r.json()
        items = data if isinstance(data, list) else data.get("items", [])
        assert len(items) >= 1
        g0 = items[0]
        # row fields used by GhostsPanel
        for key in ("username",):
            assert key in g0

    def test_settings(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/discord/settings", timeout=10)
        assert r.status_code == 200, r.text
        data = r.json()
        # SettingsPanel reads auto_create_ghosts
        assert "auto_create_ghosts" in data
