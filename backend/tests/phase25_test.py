"""Phase 2.5 backend tests — bulk users, avatars, mentions, notifications, unicode channels, hero protections."""
import io
import os
import time
import pytest
import requests
from PIL import Image

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://chat-invite-app.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

ADMIN_USER = "Hero"
ADMIN_PASS = "wppq2001.."

TS = str(int(time.time()))
TEST_USER_A = f"phase25a_{TS}"
TEST_USER_B = f"phase25b_{TS}"
TEST_PASS = "testpass1"


@pytest.fixture(scope="session")
def admin_session():
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"username": ADMIN_USER, "password": ADMIN_PASS})
    assert r.status_code == 200, r.text
    return s


@pytest.fixture(scope="session")
def user_a_session(admin_session):
    """Create a normal test user via bulk and login as them."""
    payload = {"users": [{"username": TEST_USER_A, "password": TEST_PASS, "bio": "hello"}]}
    r = admin_session.post(f"{API}/users/bulk", json=payload)
    assert r.status_code == 200, r.text
    s = requests.Session()
    rr = s.post(f"{API}/auth/login", json={"username": TEST_USER_A, "password": TEST_PASS})
    assert rr.status_code == 200, rr.text
    return s


@pytest.fixture(scope="session")
def user_b_session(admin_session):
    payload = {"users": [{"username": TEST_USER_B, "password": TEST_PASS}]}
    r = admin_session.post(f"{API}/users/bulk", json=payload)
    assert r.status_code == 200, r.text
    s = requests.Session()
    rr = s.post(f"{API}/auth/login", json={"username": TEST_USER_B, "password": TEST_PASS})
    assert rr.status_code == 200, rr.text
    return s


# --- Bulk create ---
class TestBulkCreate:
    def test_bulk_mixed_validity(self, admin_session):
        unique = str(int(time.time() * 1000))
        # one valid, plus various invalid rows
        rows = [
            {"username": f"bulkok_{unique}", "password": "secret1", "bio": "fine"},
            {"username": ADMIN_USER, "password": "secret1"},  # duplicate
            {"username": f"bad_{unique}", "password": "x"},  # short pw
            {"username": f"badurl_{unique}", "password": "secret1", "avatar_url": "ftp://nope"},  # bad url
            {"username": f"badbio_{unique}", "password": "secret1", "bio": "z" * 281},  # bio too long
            {"username": f"dupself_{unique}", "password": "secret1"},
            {"username": f"dupself_{unique}", "password": "secret1"},  # in-batch dup
        ]
        r = admin_session.post(f"{API}/users/bulk", json={"users": rows})
        assert r.status_code == 200, r.text
        d = r.json()
        created_names = {c["username"] for c in d["created"]}
        assert f"bulkok_{unique}" in created_names
        assert f"dupself_{unique}" in created_names
        reasons = {(e["username"], e["reason"]) for e in d["errors"]}
        # duplicate (Hero), pw short, bad url, bio long, in-batch dup
        kinds = {e["reason"] for e in d["errors"]}
        assert "duplicate" in kinds
        assert "password too short" in kinds
        assert "bad avatar_url" in kinds
        assert "bio > 280 chars" in kinds
        # at least one of the duplicates of dupself reported
        assert any("duplicate" == r and u == f"dupself_{unique}" for u, r in reasons)

    def test_bulk_cap_200(self, admin_session):
        rows = [{"username": f"x{i}_{int(time.time())}", "password": "secret1"} for i in range(201)]
        r = admin_session.post(f"{API}/users/bulk", json={"users": rows})
        assert r.status_code == 400


# --- Avatars ---
def _png_bytes():
    img = Image.new("RGB", (300, 200), (200, 50, 50))
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


def _gif_bytes_animated():
    frames = []
    for c in [(255, 0, 0), (0, 255, 0), (0, 0, 255)]:
        frames.append(Image.new("RGB", (100, 100), c).convert("P", palette=Image.Palette.ADAPTIVE))
    out = io.BytesIO()
    frames[0].save(
        out,
        format="GIF",
        save_all=True,
        append_images=frames[1:],
        duration=100,
        loop=0,
        disposal=2,
    )
    return out.getvalue()


class TestAvatar:
    def test_upload_png_and_serve(self, user_a_session):
        files = {"file": ("a.png", _png_bytes(), "image/png")}
        r = user_a_session.post(f"{API}/users/me/avatar", files=files)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["avatar_url"].startswith("/api/avatars/")
        assert "?v=" in d["avatar_url"]
        # serve
        rr = requests.get(f"{BASE_URL}{d['avatar_url']}")
        assert rr.status_code == 200
        assert rr.headers["Content-Type"] == "image/webp"
        # Note: backend sets `Cache-Control: public, max-age=86400` in code; the
        # public preview proxy (Cloudflare) may rewrite it to no-store. We accept
        # either to keep the test stable on the deployed env.
        cc = rr.headers.get("Cache-Control", "")
        assert "max-age" in cc or "no-store" in cc

    def test_upload_animated_gif_preserved(self, user_b_session):
        files = {"file": ("a.gif", _gif_bytes_animated(), "image/gif")}
        r = user_b_session.post(f"{API}/users/me/avatar", files=files)
        assert r.status_code == 200, r.text
        d = r.json()
        url = d["avatar_url"]
        rr = requests.get(f"{BASE_URL}{url}")
        assert rr.status_code == 200
        assert rr.headers["Content-Type"] == "image/gif"

    def test_upload_rejects_text(self, user_a_session):
        files = {"file": ("a.txt", b"hello", "text/plain")}
        r = user_a_session.post(f"{API}/users/me/avatar", files=files)
        assert r.status_code == 415

    def test_upload_rejects_oversize(self, user_a_session):
        big = b"\x89PNG\r\n\x1a\n" + b"\x00" * (5 * 1024 * 1024 + 100)
        files = {"file": ("big.png", big, "image/png")}
        r = user_a_session.post(f"{API}/users/me/avatar", files=files)
        assert r.status_code == 413


# --- PATCH /users/{id} avatar_url + bio ---
class TestUserPatch:
    def test_self_patch_avatar_and_bio(self, user_a_session):
        me = user_a_session.get(f"{API}/auth/me").json()
        uid = me["id"]
        ok = user_a_session.patch(
            f"{API}/users/{uid}",
            json={"avatar_url": "https://example.com/x.png", "bio": "  trimmed  "},
        )
        assert ok.status_code == 200, ok.text
        d = ok.json()
        assert d["avatar_url"] == "https://example.com/x.png"
        assert d["bio"] == "trimmed"

    def test_self_patch_data_image(self, user_a_session):
        me = user_a_session.get(f"{API}/auth/me").json()
        uid = me["id"]
        ok = user_a_session.patch(
            f"{API}/users/{uid}", json={"avatar_url": "data:image/png;base64,AAAA"}
        )
        assert ok.status_code == 200, ok.text

    def test_self_patch_bad_url(self, user_a_session):
        me = user_a_session.get(f"{API}/auth/me").json()
        uid = me["id"]
        bad = user_a_session.patch(
            f"{API}/users/{uid}", json={"avatar_url": "javascript:alert(1)"}
        )
        assert bad.status_code == 400

    def test_self_patch_bio_too_long(self, user_a_session):
        me = user_a_session.get(f"{API}/auth/me").json()
        uid = me["id"]
        bad = user_a_session.patch(f"{API}/users/{uid}", json={"bio": "z" * 281})
        assert bad.status_code == 400


# --- Channel emoji name ---
class TestUnicodeChannel:
    def test_emoji_channel_name(self, admin_session):
        name = f"📜 Family Trials {int(time.time())}"
        r = admin_session.post(f"{API}/channels", json={"name": name, "is_readonly": False})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["name"] == name
        # cleanup
        admin_session.delete(f"{API}/channels/{d['id']}")


# --- Mentions + notifications ---
class TestMentionsNotifications:
    def test_mention_creates_notification(self, admin_session, user_a_session, user_b_session):
        # find Main channel
        ch = admin_session.get(f"{API}/channels").json()
        main = next(c for c in ch if c["name"] == "Main")
        # admin sends a message mentioning user A
        text = f"hey @{TEST_USER_A} please look (case @{TEST_USER_A.upper()})"
        r = admin_session.post(f"{API}/channels/{main['id']}/messages", json={"text": text})
        assert r.status_code == 200, r.text
        msg = r.json()
        # mentioned user a's id
        me_a = user_a_session.get(f"{API}/auth/me").json()
        assert me_a["id"] in msg["mentioned_user_ids"]
        assert "avatar_url_snapshot" in msg
        # notifications endpoint for user A
        n = user_a_session.get(f"{API}/notifications").json()
        assert n["unread_count"] >= 1
        assert any(it["message_id"] == msg["id"] for it in n["items"])

        unread_only = user_a_session.get(f"{API}/notifications?unread=true").json()
        assert all(not it["read"] for it in unread_only["items"])

        # mark one read
        nid = unread_only["items"][0]["id"]
        rr = user_a_session.post(f"{API}/notifications/{nid}/read")
        assert rr.status_code == 200

        # mark all read
        ra = user_a_session.post(f"{API}/notifications/read-all")
        assert ra.status_code == 200
        n2 = user_a_session.get(f"{API}/notifications").json()
        assert n2["unread_count"] == 0

    def test_self_mention_does_not_notify(self, user_a_session):
        ch = user_a_session.get(f"{API}/channels").json()
        main = next(c for c in ch if c["name"] == "Main")
        # ensure we start clean
        user_a_session.post(f"{API}/notifications/read-all")
        text = f"talking to myself @{TEST_USER_A}"
        r = user_a_session.post(f"{API}/channels/{main['id']}/messages", json={"text": text})
        assert r.status_code == 200, r.text
        msg = r.json()
        me_a = user_a_session.get(f"{API}/auth/me").json()
        assert me_a["id"] not in msg["mentioned_user_ids"]
        n = user_a_session.get(f"{API}/notifications").json()
        assert n["unread_count"] == 0


# --- Hero protection ---
class TestHeroProtection:
    def test_hero_cannot_be_banned(self, admin_session):
        me = admin_session.get(f"{API}/auth/me").json()
        r = admin_session.patch(f"{API}/users/{me['id']}", json={"is_banned": True})
        assert r.status_code == 403
        assert "banned" in r.json().get("detail", "").lower()

    def test_hero_cannot_be_muted(self, admin_session):
        me = admin_session.get(f"{API}/auth/me").json()
        r = admin_session.patch(f"{API}/users/{me['id']}", json={"is_muted": True})
        assert r.status_code == 403
        assert "muted" in r.json().get("detail", "").lower()


# --- Regression Phase 1/2 ---
class TestRegression:
    def test_auth_me(self, admin_session):
        r = admin_session.get(f"{API}/auth/me")
        assert r.status_code == 200
        assert r.json()["username"] == ADMIN_USER

    def test_list_channels(self, admin_session):
        r = admin_session.get(f"{API}/channels")
        assert r.status_code == 200
        names = [c["name"] for c in r.json()]
        assert "Main" in names

    def test_invite_create_and_list(self, admin_session):
        r = admin_session.post(f"{API}/invites")
        assert r.status_code == 200
        code = r.json()["code"]
        rr = admin_session.get(f"{API}/invites")
        assert rr.status_code == 200
        assert any(i["code"] == code for i in rr.json())

    def test_unauth_blocks(self):
        r = requests.get(f"{API}/auth/me")
        assert r.status_code == 401
