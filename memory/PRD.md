# InviteChat — Product Requirements Document

## Original problem statement
We're building **InviteChat** — a Discord-style invite-only real-time chat with a single
all-powerful admin (FARM stack: FastAPI + React + Mongo). Web app, must be responsive
on mobile web. 4 phases. Reference screenshot:
`https://customer-assets.emergentagent.com/job_0aa94a6f-3bcf-4a8f-9c81-f119e854efbd/artifacts/12tabs4m_8E08AD8E-4B92-456F-AF93-6CD391AB14D1.png`

## Architecture
- **Backend**: single-file FastAPI at `/app/backend/server.py`, async Motor MongoDB,
  PyJWT + bcrypt, Pillow for image processing, in-memory `ConnectionManager` for WS
  presence + broadcast + per-user mention push, all routes under `/api`, openapi at
  `/api/openapi.json`. CORS via `allow_origin_regex` with credentials so httpOnly
  cookies survive cross-origin.
- **Frontend**: React Router, axios with `withCredentials`, native WebSocket,
  Tailwind + shadcn/ui, sonner toasts, react-markdown + remark-gfm + rehype-sanitize
  for messages, Manrope (headings) + IBM Plex Sans (body).

## What's implemented

### Phase 1 (2026-05-09) — JWT/cookie auth, seeded Hero admin + Main channel,
invite-redeem, real-time WS, REST fallback, mobile-responsive sidebar drawer.

### Phase 2 (2026-05-09) — Admin panel (Users / Channels / Invites tabs with
inline edit, batch action bar, single-step confirms), channel switcher in chat
header, member-side profile self-service inline panels, expanded WS broadcasts
(presence/profile/channel CRUD/user_banned/muted/removed). Phase-3 hook:
`impersonate_user_id` accepted by REST + WS message send (admin-only).

### Phase 2.5 (2026-05-09)
**Backend**
- `POST /users/me/avatar` — multipart upload (PNG/JPEG/WEBP/GIF). Static rasters
  center-cropped + resized to 256×256 webp; animated GIFs preserved as gif (≤512×512
  enforced). 5 MB cap. Pillow `MAX_IMAGE_PIXELS=64M` decompression-bomb guard.
- `GET /api/avatars/{user_id}` serves binary with `Cache-Control: public, max-age=86400`.
- User model: `avatar_url`, `bio` (≤280 chars). PATCH /users accepts both for self.
  `avatar_url` allows http(s):// (≤4 KB) or `data:image/...` (≤200 KB for base64).
- `POST /users/bulk` — admin atomic-per-row bulk create (≤200 rows), per-row reasons
  on error.
- Notifications: `notifications` collection. Mention parsing `@([A-Za-z0-9_.]{2,24})`
  inside `_store_and_broadcast_message`; per-user `mention` WS event. Endpoints:
  `GET /notifications` (with `unread_count`), `POST /notifications/{id}/read`,
  `POST /notifications/read-all`.
- Messages now include `avatar_url_snapshot` + `mentioned_user_ids`.
- Channel-name validator relaxed: 1–64 chars, only rejects control chars (allows
  emoji + spaces + unicode like `📜 Family Trials - Core Rules`).

**Frontend**
- `MarkdownText` — sanitised markdown render of message bodies (bold, italic,
  strike, inline code, code blocks, links, lists, blockquote, h1-3). XSS-safe via
  rehype-sanitize allowlist. `@user` tokens highlighted; current-user highlight is
  amber, others indigo.
- `Avatar` — image (with onError fallback) + colored letter; always circular with
  `object-cover` so any source dimensions fit cleanly.
- `UserPopover` — clicking a username/avatar shows the user's mini card with bio.
- `BellMenu` — replaces the old profile icon. Bell with unread badge, Unread/All
  tabs, Mark all read, click-to-jump (switches channel + scrolls + animate-mention-pulse).
- `InputBar` — textarea, auto-grows up to 6 lines. Enter sends, Shift+Enter newline.
- `BulkCreate` — admin Users tab gets a Bulk Create toggle; multi-line CSV with
  live valid/invalid preview table.
- Edit Profile panel adds bio textarea (char counter), avatar URL input, and
  Upload PNG/JPEG/WEBP/GIF button using `/api/users/me/avatar`.
- Mention accent on messages: `data-mentions-me="true"` + amber left-border + bg.
- Cursor polish: body `cursor: default` globally; pointer only on
  `button/a/[role="button"]/select`; text only on `input/textarea/contenteditable`.

**Bug fixes**
- *Profile panel rendered twice (stacked):* removed `setSidebarOpen(true)` from
  `handlePanelOpen`; mobile `<Sheet>` now `md:hidden` so desktop aside and mobile
  drawer never both mount the panel. A single back-arrow click cleanly closes.

**Verified (iteration_3)**
- 19/19 backend pytest pass + previous 27/27 phase 2 + 18/18 phase 1.
- Frontend Playwright: duplicate-panel fix verified (1 panel mounted, sheet
  hidden at md+), markdown render, bell menu, Shift+Enter, bulk create live
  preview, cursor pass.
- Polish hardening after testing-agent code review: `Image.MAX_IMAGE_PIXELS`
  decompression-bomb cap; `avatar_url` data: cap raised to 200 KB.

## Backlog

### Phase 3 — Power tools (next)
- (P0) Type-as-user UI for admin (REST + WS `impersonate_user_id` already wired)
- (P0) Fake online counts / ghost users (admin overlay)
- (P1) Header search → message search
- (P2) Message edit / delete, threads, reactions

### Phase 4 — Polish
- (P1) `<a href="/admin">` for middle-click open-in-new-tab on Admin link
- (P1) Per-user reason strings in `/users/batch`
- (P2) Light theme toggle (Appearance currently a stub)
- (P2) Avatar URL data: cap may need rethink — alternatively force upload route
- (P2) @autocomplete popover while typing `@`
- (P3) Split server.py into routers (>1500 lines)
- (P3) Case-insensitive unique index on `users.username` (today is case-sensitive)

## Next tasks for the agent
1. Phase 3 admin power tools (type-as-user, fake counts, ghosts)
2. Header search → message search
