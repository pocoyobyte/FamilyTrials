"""Phase 2.5 round-3 regression tests — verifies backend health for the 4 bug fixes."""
import os
import json
import pytest
import requests
import websocket  # websocket-client

BASE = os.environ.get("REACT_APP_BACKEND_URL", "https://chat-invite-app.preview.emergentagent.com").rstrip("/")
WS_BASE = BASE.replace("https://", "wss://").replace("http://", "ws://")

ADMIN = {"username": "Hero", "password": "wppq2001.."}


@pytest.fixture(scope="session")
def session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    r = s.post(f"{BASE}/api/auth/login", json=ADMIN)
    assert r.status_code == 200, f"login failed: {r.status_code} {r.text}"
    return s


@pytest.fixture(scope="session")
def me(session):
    r = session.get(f"{BASE}/api/auth/me")
    assert r.status_code == 200
    return r.json()


@pytest.fixture(scope="session")
def main_channel(session):
    r = session.get(f"{BASE}/api/channels")
    assert r.status_code == 200
    chans = r.json()
    assert chans, "no channels"
    main = next((c for c in chans if c["name"].lower() == "main"), chans[0])
    return main


# Backend health
def test_openapi_reachable():
    r = requests.get(f"{BASE}/api/openapi.json")
    assert r.status_code == 200
    assert "paths" in r.json()


def test_login_works(session, me):
    assert me["username"] == "Hero"
    assert me["role"] == "admin"


def test_channels_list(main_channel):
    assert main_channel["name"].lower() == "main"


# BUG-3 backend dependency: mentionable endpoint
def test_mentionable_endpoint(session, main_channel):
    r = session.get(f"{BASE}/api/users/mentionable?channel_id={main_channel['id']}&limit=200")
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data, list)
    assert len(data) > 0
    assert any(u["username"] == "Hero" for u in data)
    # verify user shape used by Message.jsx lookupUser
    u0 = data[0]
    for k in ("id", "username", "avatar_color", "avatar_letter"):
        assert k in u0, f"missing field {k} in mentionable user"


def test_mentionable_limit_200(session, main_channel):
    r = session.get(f"{BASE}/api/users/mentionable?channel_id={main_channel['id']}&limit=200")
    assert r.status_code == 200


# BUG-2 backend: PATCH /api/users/{me} updates avatar fields and broadcasts profile_update via WS
def test_self_patch_avatar(session, me):
    new_color = "#ff00aa"
    r = session.patch(f"{BASE}/api/users/{me['id']}", json={"avatar_color": new_color, "avatar_letter": "Z"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["avatar_color"] == new_color
    assert body["avatar_letter"] == "Z"
    # verify persistence
    r2 = session.get(f"{BASE}/api/auth/me")
    assert r2.json()["avatar_color"] == new_color
    assert r2.json()["avatar_letter"] == "Z"
    # restore Hero
    session.patch(f"{BASE}/api/users/{me['id']}", json={"avatar_color": "#ff4488", "avatar_letter": "H"})


# WS hello + presence_join + profile_update broadcast
def test_ws_hello_and_profile_update(session, me):
    # get jwt cookie token
    token = session.cookies.get("token") or session.cookies.get("access_token")
    if not token:
        # find any cookie
        token = next(iter(session.cookies.values()), None)
    assert token, f"no auth cookie, got {dict(session.cookies)}"
    ws_url = f"{WS_BASE}/api/ws?token={token}"
    ws = websocket.create_connection(ws_url, timeout=10)
    try:
        ws.settimeout(5)
        seen_hello = False
        seen_profile = False
        # collect first hello
        for _ in range(5):
            try:
                msg = json.loads(ws.recv())
            except Exception:
                break
            if msg.get("type") == "hello":
                seen_hello = True
                break
        assert seen_hello, "no hello received"
        # trigger profile_update by PATCH
        session.patch(f"{BASE}/api/users/{me['id']}", json={"avatar_color": "#123456"})
        # try to receive profile_update
        ws.settimeout(6)
        for _ in range(20):
            try:
                msg = json.loads(ws.recv())
            except Exception:
                break
            if msg.get("type") == "profile_update":
                seen_profile = True
                # restore
                break
        # restore Hero color regardless
        session.patch(f"{BASE}/api/users/{me['id']}", json={"avatar_color": "#ff4488"})
        assert seen_profile, "did not receive profile_update broadcast on PATCH"
    finally:
        ws.close()
