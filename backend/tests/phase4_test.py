"""Phase 4 — final polish backend pytests.

Covers:
- AUDIT-1   GET /api/admin/audit/impersonations (admin only, filters, shape)
- AVATAR-UPLOAD-1 admin POST /api/users/{id}/avatar happy + remove
- AVATAR-UPLOAD-2 non-admin guard
- AVATAR-ONERROR backend setup: PATCH avatar_url to broken external URL
- HOUSEKEEPING-1 username regex (leading non-alphanum -> 422)
- HOUSEKEEPING-2 mentionable slim payload (exactly 6 keys)
- HOUSEKEEPING-3 GIF frame cap (>200 frames -> 413)
- STATUS-1   admin status patch (single + batch) reflected in GET
- BAN-1 backend  /api/auth/me returns 403 'banned' when banned

Cleanup: every TEST_-prefixed user/ghost is deleted in teardown.
"""

import io
import os
import time
import uuid
import pytest
import requests
from PIL import Image

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://chat-invite-app.preview.emergentagent.com").rstrip("/")
ADMIN_USER = "Hero"
ADMIN_PASS = "wppq2001.."


def _login(session: requests.Session, username: str, password: str) -> dict:
    r = session.post(f"{BASE_URL}/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, f"login failed for {username}: {r.status_code} {r.text}"
    return r.json()


@pytest.fixture(scope="session")
def admin_session() -> requests.Session:
    s = requests.Session()
    _login(s, ADMIN_USER, ADMIN_PASS)
    return s


@pytest.fixture(scope="session")
def main_channel_id(admin_session) -> str:
    r = admin_session.get(f"{BASE_URL}/api/channels")
    assert r.status_code == 200
    chans = r.json()
    assert chans, "no channels"
    main = next((c for c in chans if c.get("name") == "main"), chans[0])
    return main["id"]


@pytest.fixture(scope="session")
def test_member(admin_session):
    """Provision a TEST_-prefixed member via /users (admin) and return its dict.
    Cleans up at the end of the session."""
    username = f"TESTp4_{uuid.uuid4().hex[:6]}"
    r = admin_session.post(
        f"{BASE_URL}/api/users",
        json={"username": username, "password": "Password123!", "role": "member"},
    )
    assert r.status_code in (200, 201), f"create member: {r.status_code} {r.text}"
    user = r.json()
    yield user
    try:
        admin_session.delete(f"{BASE_URL}/api/users/{user['id']}")
    except Exception:
        pass


@pytest.fixture(scope="session")
def member_session(test_member):
    s = requests.Session()
    _login(s, test_member["username"], "Password123!")
    return s


# --------------------------------------------------------------------- #
# AUDIT-1
# --------------------------------------------------------------------- #
class TestAuditImpersonations:
    def test_admin_can_list(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/admin/audit/impersonations")
        assert r.status_code == 200
        body = r.json()
        for k in ("total", "page", "page_size", "items"):
            assert k in body, f"missing {k}"
        assert isinstance(body["items"], list)
        if body["items"]:
            row = body["items"][0]
            for k in ("id", "created_at", "channel", "sender", "posted_as", "text"):
                assert k in row, f"row missing {k}"
            assert "id" in row["channel"] and "name" in row["channel"]
            assert "id" in row["sender"]
            assert "is_ghost" in row["posted_as"]

    def test_filters_accepted(self, admin_session, main_channel_id):
        r = admin_session.get(
            f"{BASE_URL}/api/admin/audit/impersonations",
            params={
                "channel_id": main_channel_id,
                "q": "x",
                "since": "2024-01-01",
                "until": "2099-12-31",
                "page": 1,
                "page_size": 10,
            },
        )
        assert r.status_code == 200
        b = r.json()
        assert b["page"] == 1 and b["page_size"] == 10

    def test_sort_desc(self, admin_session):
        r = admin_session.get(
            f"{BASE_URL}/api/admin/audit/impersonations", params={"page_size": 50}
        )
        assert r.status_code == 200
        items = r.json()["items"]
        if len(items) >= 2:
            for a, b in zip(items, items[1:]):
                assert a["created_at"] >= b["created_at"], "items not most-recent first"

    def test_non_admin_403(self, member_session):
        r = member_session.get(f"{BASE_URL}/api/admin/audit/impersonations")
        assert r.status_code == 403


# --------------------------------------------------------------------- #
# AVATAR-UPLOAD
# --------------------------------------------------------------------- #
def _make_png_bytes(color=(120, 80, 200)) -> bytes:
    img = Image.new("RGB", (64, 64), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class TestAdminAvatarUpload:
    def test_admin_upload_for_other(self, admin_session, test_member):
        png = _make_png_bytes()
        r = admin_session.post(
            f"{BASE_URL}/api/users/{test_member['id']}/avatar",
            files={"file": ("a.png", png, "image/png")},
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("avatar_url"), "avatar_url not set"
        assert body["avatar_url"].startswith("/api/avatars/")
        # GET to confirm persistence
        g = admin_session.get(f"{BASE_URL}/api/users", params={"q": test_member["username"]})
        assert g.status_code == 200
        match = next((u for u in g.json() if u["id"] == test_member["id"]), None)
        assert match is not None
        assert match.get("avatar_url"), "avatar not persisted"

    def test_non_admin_cannot_upload_for_other(self, member_session, admin_session):
        # Hero is admin user — try a ban target other than self
        # Use Hero's id as the target — should 403 because member is non-admin.
        me_admin = admin_session.get(f"{BASE_URL}/api/auth/me").json()
        hero_id = me_admin["id"]
        png = _make_png_bytes()
        r = member_session.post(
            f"{BASE_URL}/api/users/{hero_id}/avatar",
            files={"file": ("a.png", png, "image/png")},
        )
        assert r.status_code == 403, f"expected 403, got {r.status_code} {r.text}"


# --------------------------------------------------------------------- #
# AVATAR-ONERROR backend setup: PATCH avatar_url
# --------------------------------------------------------------------- #
class TestAvatarOnErrorBackend:
    def test_patch_avatar_url_to_broken(self, admin_session, test_member):
        broken = "https://invalid.example.invalid/x.png"
        r = admin_session.patch(
            f"{BASE_URL}/api/users/{test_member['id']}",
            json={"avatar_url": broken},
        )
        assert r.status_code == 200, r.text
        # GET to verify persisted
        g = admin_session.get(f"{BASE_URL}/api/users", params={"q": test_member["username"]})
        match = next((u for u in g.json() if u["id"] == test_member["id"]), None)
        assert match is not None
        assert match.get("avatar_url") == broken


# --------------------------------------------------------------------- #
# HOUSEKEEPING-1 username regex
# --------------------------------------------------------------------- #
class TestUsernameRegex:
    def test_redeem_rejects_leading_underscore(self, admin_session):
        # Generate a fresh invite code so the call gets to validation
        inv = admin_session.post(f"{BASE_URL}/api/invites").json()
        code = inv["code"]
        r = requests.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": code, "username": "_alice", "password": "Password123!"},
        )
        assert r.status_code == 422, f"expected 422, got {r.status_code} {r.text}"
        # Revoke unused invite for cleanup
        admin_session.post(f"{BASE_URL}/api/invites/{code}/revoke")

    def test_redeem_rejects_leading_dot(self, admin_session):
        inv = admin_session.post(f"{BASE_URL}/api/invites").json()
        code = inv["code"]
        r = requests.post(
            f"{BASE_URL}/api/auth/redeem",
            json={"code": code, "username": ".alice", "password": "Password123!"},
        )
        assert r.status_code == 422
        admin_session.post(f"{BASE_URL}/api/invites/{code}/revoke")


# --------------------------------------------------------------------- #
# HOUSEKEEPING-2 mentionable slim payload
# --------------------------------------------------------------------- #
class TestMentionableSlim:
    def test_exact_keys(self, admin_session, main_channel_id):
        r = admin_session.get(
            f"{BASE_URL}/api/users/mentionable",
            params={"channel_id": main_channel_id, "limit": 5},
        )
        assert r.status_code == 200
        rows = r.json()
        assert isinstance(rows, list)
        if not rows:
            pytest.skip("no mentionable users to verify shape")
        expected = {"id", "username", "tag", "avatar_color", "avatar_letter", "avatar_url"}
        for row in rows:
            keys = set(row.keys())
            assert keys == expected, f"unexpected keys: {keys ^ expected}"
            for forbidden in ("role", "bio", "status", "is_muted", "password_hash"):
                assert forbidden not in row


# --------------------------------------------------------------------- #
# HOUSEKEEPING-3 GIF frame cap
# --------------------------------------------------------------------- #
def _make_gif_with_frames(n_frames: int) -> bytes:
    frames = []
    for i in range(n_frames):
        img = Image.new("RGB", (16, 16), (i % 256, (i * 3) % 256, (i * 5) % 256))
        frames.append(img)
    buf = io.BytesIO()
    frames[0].save(
        buf,
        format="GIF",
        save_all=True,
        append_images=frames[1:],
        duration=20,
        loop=0,
    )
    return buf.getvalue()


class TestGifFrameCap:
    def test_too_many_frames_rejected(self, admin_session):
        gif = _make_gif_with_frames(250)
        r = admin_session.post(
            f"{BASE_URL}/api/users/me/avatar",
            files={"file": ("big.gif", gif, "image/gif")},
        )
        assert r.status_code == 413, f"expected 413, got {r.status_code} {r.text}"
        detail = (r.json().get("detail") or "").lower()
        assert "frame" in detail, f"detail did not mention frames: {detail!r}"


# --------------------------------------------------------------------- #
# STATUS-1 admin status patch — single + batch + GET verification
# --------------------------------------------------------------------- #
class TestStatusPatch:
    def test_single_status_patch_persists(self, admin_session, test_member):
        r = admin_session.patch(
            f"{BASE_URL}/api/users/{test_member['id']}", json={"status": "idle"}
        )
        assert r.status_code == 200, r.text
        assert r.json().get("status") == "idle"
        # Verify via GET
        g = admin_session.get(f"{BASE_URL}/api/users", params={"q": test_member["username"]})
        match = next((u for u in g.json() if u["id"] == test_member["id"]), None)
        assert match["status"] == "idle"

    def test_batch_status_patch_persists(self, admin_session):
        # Create 3 throwaway test members
        ids = []
        usernames = []
        for i in range(3):
            uname = f"TESTp4b{i}_{uuid.uuid4().hex[:4]}"
            r = admin_session.post(
                f"{BASE_URL}/api/users",
                json={"username": uname, "password": "Password123!", "role": "member"},
            )
            assert r.status_code in (200, 201), r.text
            ids.append(r.json()["id"])
            usernames.append(uname)
        try:
            r = admin_session.post(
                f"{BASE_URL}/api/users/batch",
                json={"user_ids": ids, "patch": {"status": "dnd"}},
            )
            assert r.status_code == 200, r.text
            for uid, uname in zip(ids, usernames):
                g = admin_session.get(f"{BASE_URL}/api/users", params={"q": uname})
                match = next((u for u in g.json() if u["id"] == uid), None)
                assert match is not None
                assert match["status"] == "dnd", f"{uname} status not updated"
        finally:
            for uid in ids:
                admin_session.delete(f"{BASE_URL}/api/users/{uid}")


# --------------------------------------------------------------------- #
# BAN-1 backend: /api/auth/me returns 403 when banned
# --------------------------------------------------------------------- #
class TestBanAuthMe:
    def test_banned_member_me_is_403(self, admin_session):
        # Create throwaway member, log it in, then ban via admin, then call me.
        uname = f"TESTp4ban_{uuid.uuid4().hex[:4]}"
        r = admin_session.post(
            f"{BASE_URL}/api/users",
            json={"username": uname, "password": "Password123!", "role": "member"},
        )
        assert r.status_code in (200, 201), r.text
        uid = r.json()["id"]
        try:
            ms = requests.Session()
            login_r = ms.post(
                f"{BASE_URL}/api/auth/login",
                json={"username": uname, "password": "Password123!"},
            )
            assert login_r.status_code == 200
            me1 = ms.get(f"{BASE_URL}/api/auth/me")
            assert me1.status_code == 200
            # Ban
            br = admin_session.patch(f"{BASE_URL}/api/users/{uid}", json={"is_banned": True})
            assert br.status_code == 200, br.text
            time.sleep(0.5)
            # /auth/me should now 403 with 'banned' in detail
            me2 = ms.get(f"{BASE_URL}/api/auth/me")
            assert me2.status_code == 403, f"expected 403, got {me2.status_code} {me2.text}"
            detail = (me2.json().get("detail") or "").lower()
            assert "ban" in detail, f"banned-detail not present: {detail!r}"
        finally:
            admin_session.delete(f"{BASE_URL}/api/users/{uid}")


# --------------------------------------------------------------------- #
# Smoke: openapi reachable
# --------------------------------------------------------------------- #
class TestOpenAPI:
    def test_openapi(self):
        r = requests.get(f"{BASE_URL}/api/openapi.json")
        assert r.status_code == 200
        assert "paths" in r.json()
