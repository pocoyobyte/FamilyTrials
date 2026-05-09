# InviteChat — Product Requirements Document

## Original problem statement
We're building **InviteChat** — a Discord-style invite-only real-time chat with a single
all-powerful admin (FARM stack: FastAPI + React + Mongo). Web app, must be responsive
on mobile web. Phase 1 of 4: build auth, single `Main` channel, real-time chat, profile
sidebar, no admin panel / fake users / type-as-user yet.

Reference screenshot: `https://customer-assets.emergentagent.com/job_0aa94a6f-3bcf-4a8f-9c81-f119e854efbd/artifacts/12tabs4m_8E08AD8E-4B92-456F-AF93-6CD391AB14D1.png`

## Architecture (high level)
- **Backend**: FastAPI single file `/app/backend/server.py`, async MongoDB via Motor,
  JWT in httpOnly cookie (PyJWT + bcrypt), in-memory `ConnectionManager` for WebSocket
  presence + broadcast, all routes under `/api`, openapi at `/api/openapi.json`.
- **Frontend**: React Router, axios with `withCredentials: true`, native WebSocket,
  Tailwind + shadcn/ui (Sheet for mobile drawer), Manrope (headings) + IBM Plex Sans
  (body) via Google Fonts.
- **Auth**: custom JWT (HS256, 7-day expiry) signed with `JWT_SECRET`, set as
  `httpOnly; Secure; SameSite=lax` cookie. Cross-origin allowed via
  `allow_origin_regex='.*'` + `allow_credentials=True` so cookies work in preview.
- **Realtime**: WebSocket `/api/ws` accepts auth via cookie or `?token=<jwt>`. On
  connect, broadcasts `presence_join`. On disconnect, `presence_leave`. On `send`,
  persists message + broadcasts `message` to all sockets.

## User personas
- **Hero (admin)**: seeded singleton, can mint invite codes, posts in any channel
  (including future read-only ones).
- **Member**: created via invite-redeem only. Reads/writes in `Main` unless muted.

## Core requirements (Phase 1, static)
- JWT-cookie auth; logout clears cookie; refresh keeps user logged in.
- Idempotent admin seed `Hero / wppq2001..` and seeded `Main` channel on startup.
- No public signup. Only admin-minted, single-use invite codes create members.
- `is_banned=true` blocks login with HTTP 403 and clear message.
- WebSocket realtime presence + message broadcast (multi-tab supported).
- REST fallback `GET/POST /api/channels/{id}/messages` for non-WS clients.
- Dark Discord-like UI with right sidebar that becomes a Sheet drawer below 768px.

## What's been implemented (2026-05-09 — Phase 1 complete)
**Backend** (`/app/backend/server.py`):
- POST `/api/auth/login`, `/api/auth/redeem`, `/api/auth/logout`
- GET  `/api/auth/me`
- POST `/api/invites` (admin-only, 8-char single-use code)
- GET  `/api/channels`, GET `/api/channels/{id}/messages`,
  POST `/api/channels/{id}/messages` (mute → 403, readonly + non-admin → 403)
- WS   `/api/ws` (cookie or `?token=` query)
- Startup seed: admin Hero, channel Main, unique indexes on username / invite code /
  channel name, compound index on messages
- OpenAPI at `/api/openapi.json`, docs at `/api/docs`

**Frontend** (routes):
- `/`        — Landing (Login + Redeem CTA, glassmorphism over hero bg)
- `/login`   — username + password
- `/redeem`  — code + username + password
- `/chat`    — protected; #Main header, message list, sidebar (online + profile),
  Sheet drawer for mobile, real-time WS, REST fallback
- ProtectedRoute redirects unauthenticated users to `/`

**Verification**:
- 18/18 backend pytest pass (auth, banned, muted, invite mint+redeem variants,
  channel readonly, WS hello/presence/broadcast)
- E2E Playwright validated: landing → login → chat, invite-redeem in 2nd browser,
  real-time presence sync, real-time message broadcast, refresh persistence,
  mobile drawer, banned login 403, logout clickable (was overlapping Emergent badge,
  fixed with `pb-14` on sidebar action list)

## Backlog (P0 → P2 for next phases)
**Phase 2 — Admin panel & channels**
- (P0) Admin route `/admin` with channel CRUD (create / rename / toggle is_readonly /
  delete)
- (P0) UI to invite/ban/mute/unmute users from admin panel
- (P0) Channel switcher in chat header
- (P1) Admin invite-code list view with copy + revoke

**Phase 3 — Identity & customization**
- (P0) Wire profile actions (Set Status / Edit Profile / Change Avatar / Change Username)
- (P1) Avatar upload via object storage
- (P2) Light theme toggle (Appearance currently is a stub)

**Phase 4 — Power tools**
- (P0) Type-as-user for admin
- (P0) Fake online counts / ghost users for admin
- (P1) Message search (header search icon currently a stub)
- (P2) Message edit/delete, threads, reactions

## Next tasks for the agent
1. Phase 2 admin panel + channel CRUD
2. Channel switcher dropdown in chat header
3. UI for invite-code listing
