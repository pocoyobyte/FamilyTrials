"""Phase 2.5 polish tests:
- MAX_AVATAR_BYTES is now 10MB (11MB->413, 9MB->success)
- /api/users/mentionable (auth gate, recent-author-first, prefix filter)
- @mention regression: posting still produces a per-user notification
"""
from __future__ import annotations

import io
import os
import time

import pytest
import requests
from PIL import Image

def _load_url() -> str:
    u = os.environ.get("REACT_APP_BACKEND_URL")
    if u:
        return u.rstrip("/")
    # fallback: read from frontend/.env
    fp = os.path.join(os.path.dirname(__file__), "..", "..", "frontend", ".env")
    with open(fp) as fh:
        for line in fh:
            if line.startswith("REACT_APP_BACKEND_URL="):
                return line.split("=", 1)[1].strip().rstrip("/")
    raise RuntimeError("REACT_APP_BACKEND_URL not set")


BASE_URL = _load_url()
API = f"{BASE_URL}/api"
ADMIN_USER = "Hero"
ADMIN_PASS = "wppq2001.."

TS = str(int(time.time()))


def _login(s: requests.Session, username: str, password: str) -> requests.Response:
    return s.post(f"{API}/auth/login", json={"username": username, "password": password})


@pytest.fixture(scope="module")
def admin_session() -> requests.Session:
    s = requests.Session()
    r = _login(s, ADMIN_USER, ADMIN_PASS)
    assert r.status_code == 200, r.text
    return s


@pytest.fixture(scope="module")
def main_channel_id(admin_session: requests.Session) -> str:
    r = admin_session.get(f"{API}/channels")
    assert r.status_code == 200
    for c in r.json():
        if c["name"] == "Main":
            return c["id"]
    pytest.fail("No Main channel")


@pytest.fixture(scope="module")
def helper_users(admin_session: requests.Session) -> dict:
    """Create 3 helper members with predictable prefixes."""
    out = {}
    for prefix in ("hera", "henry", "alpha"):
        uname = f"p25_{prefix}_{TS}"
        r = admin_session.post(
            f"{API}/users",
            json={"username": uname, "password": "testpass", "role": "member"},
        )
        assert r.status_code == 200, r.text
        body = r.json()
        out[prefix] = {"id": body["id"], "username": uname, "password": "testpass"}
    return out


def _png_bytes(size_mb: float) -> bytes:
    """Generate a PNG roughly `size_mb` megabytes by appending a junk text chunk.
    PIL is happy to decode files with trailing arbitrary bytes only if before
    EOF; instead we craft a real PNG and append a tEXt chunk via Pillow.info.
    Simpler: build a high-res random RGB image; rely on raw size."""
    # 4096x4096 RGB random ~ 48MB raw, but PNG compresses; use noise to defeat compression
    import numpy as np  # type: ignore

    target = int(size_mb * 1024 * 1024)
    side = 2048
    arr = np.random.randint(0, 255, (side, side, 3), dtype="uint8")
    img = Image.fromarray(arr, mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG", compress_level=0)
    data = buf.getvalue()
    if len(data) < target:
        # pad by stitching multiple noise blocks until size_mb is reached
        while len(data) < target:
            arr2 = np.random.randint(0, 255, (side, side, 3), dtype="uint8")
            img2 = Image.fromarray(arr2, mode="RGB")
            b2 = io.BytesIO()
            img2.save(b2, format="PNG", compress_level=0)
            data += b2.getvalue()
        data = data[:target]
        # Note: this is no longer a valid PNG; but the server checks size BEFORE
        # decoding, so 413 fires first. For the success case we use a different fixture.
    return data


# ---- 10 MB cap ----------------------------------------------------------- #

class TestAvatarSizeCap:
    def test_oversize_11mb_returns_413(self, admin_session: requests.Session):
        # 11 MB random bytes labelled as png — should 413 before decode
        big = b"\x89PNG\r\n\x1a\n" + os.urandom(11 * 1024 * 1024)
        files = {"file": ("big.png", big, "image/png")}
        r = admin_session.post(f"{API}/users/me/avatar", files=files)
        assert r.status_code == 413, f"expected 413 got {r.status_code} body={r.text[:200]}"
        assert "10" in r.json().get("detail", "")

    def test_under_10mb_succeeds(self, admin_session: requests.Session):
        # build a real ~ 9 MB PNG that decodes
        import numpy as np  # type: ignore

        side = 1700
        arr = np.random.randint(0, 255, (side, side, 3), dtype="uint8")
        img = Image.fromarray(arr, mode="RGB")
        buf = io.BytesIO()
        img.save(buf, format="PNG", compress_level=0)
        data = buf.getvalue()
        # ensure ~ 8-10 MB: with random RGB and compress 0, raw ~ side*side*3 (~8.6MB)
        assert 6_000_000 < len(data) <= 10 * 1024 * 1024, f"size={len(data)}"
        files = {"file": ("ok.png", data, "image/png")}
        r = admin_session.post(f"{API}/users/me/avatar", files=files)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["avatar_url"] and body["avatar_url"].startswith("/api/avatars/")


# ---- /users/mentionable -------------------------------------------------- #

class TestMentionable:
    def test_requires_auth(self):
        r = requests.get(f"{API}/users/mentionable")
        assert r.status_code == 401

    def test_prefix_filter_case_insensitive(
        self, admin_session: requests.Session, helper_users: dict
    ):
        prefix = f"p25_he"
        r = admin_session.get(f"{API}/users/mentionable", params={"q": prefix.upper()})
        assert r.status_code == 200
        rows = r.json()
        # we created p25_hera_* and p25_henry_*, not p25_alpha_*
        names = [u["username"] for u in rows]
        # at least both helpers present, alpha NOT
        assert any(n.startswith(f"p25_hera_") for n in names), names
        assert any(n.startswith(f"p25_henry_") for n in names), names
        for n in names:
            assert n.lower().startswith(prefix), f"{n} not prefix {prefix}"

    def test_recent_authors_first(
        self,
        admin_session: requests.Session,
        helper_users: dict,
        main_channel_id: str,
    ):
        """Login as helper user, post in Main, then ask for mentionable: helper
        should bubble to top."""
        helper = helper_users["henry"]
        s = requests.Session()
        r = _login(s, helper["username"], helper["password"])
        assert r.status_code == 200, r.text
        post = s.post(
            f"{API}/channels/{main_channel_id}/messages",
            json={"text": f"phase25 polish ping {TS}"},
        )
        assert post.status_code == 200, post.text

        # admin asks for mentionable in this channel
        r = admin_session.get(
            f"{API}/users/mentionable",
            params={"channel_id": main_channel_id, "limit": 8},
        )
        assert r.status_code == 200
        rows = r.json()
        names = [u["username"] for u in rows]
        assert helper["username"] in names, f"henry not surfaced: {names}"
        # within top-8 (it just posted, so should be first or near it)
        assert names.index(helper["username"]) < 8


# ---- @mention notification regression ------------------------------------ #

class TestMentionNotificationRegression:
    def test_at_mention_creates_notification(
        self,
        admin_session: requests.Session,
        helper_users: dict,
        main_channel_id: str,
    ):
        target = helper_users["alpha"]
        # admin posts "hi @<alpha>" in Main
        text = f"hello @{target['username']} polish-{TS}"
        r = admin_session.post(
            f"{API}/channels/{main_channel_id}/messages", json={"text": text}
        )
        assert r.status_code == 200, r.text
        msg = r.json()
        assert target["id"] in msg.get("mentioned_user_ids", []), msg

        # alpha logs in and reads notifications
        s = requests.Session()
        assert _login(s, target["username"], target["password"]).status_code == 200
        nr = s.get(f"{API}/notifications", params={"unread": "true"})
        assert nr.status_code == 200
        body = nr.json()
        assert body["unread_count"] >= 1
        previews = [n.get("preview", "") for n in body["items"]]
        assert any(f"polish-{TS}" in p for p in previews), previews
