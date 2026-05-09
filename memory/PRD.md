# InviteChat — Product Requirements Document

## Original problem statement
We're building **InviteChat** — a Discord-style invite-only real-time chat with a single
all-powerful admin (FARM stack: FastAPI + React + Mongo). Web app, must be responsive
on mobile web. 4 phases. Reference screenshot:
`https://customer-assets.emergentagent.com/job_0aa94a6f-3bcf-4a8f-9c81-f119e854efbd/artifacts/12tabs4m_8E08AD8E-4B92-456F-AF93-6CD391AB14D1.png`

## Architecture
- **Backend**: single-file FastAPI at `/app/backend/server.py`, async Motor MongoDB,
  PyJWT + bcrypt, in-memory `ConnectionManager` for WS presence + broadcast, all
  routes under `/api`, openapi at `/api/openapi.json`. CORS via `allow_origin_regex`
  with credentials so httpOnly cookies survive cross-origin.
- **Frontend**: React Router, axios with `withCredentials`, native WebSocket, Tailwind
  + shadcn/ui, sonner toasts, Manrope (headings) + IBM Plex Sans (body).
- **Auth**: JWT (HS256, 7-day) in `httpOnly; Secure; SameSite=lax` cookie.

## User personas
- **Hero (admin)**: seeded singleton. Generates invites. Posts in any channel
  (including read-only). Protected from ban / mute / demote / removal.
- **Member**: created via invite-redeem or admin Create User. Reads/writes in
  channels they have access to.

## What's implemented

### Phase 1 (2026-05-09)
- JWT cookie auth (login, redeem, logout, me)
- Idempotent admin seed `Hero / wppq2001..` + seeded `Main` channel
- POST `/invites` (admin) generates single-use 8-char codes
- WebSocket `/api/ws` with cookie/token auth, presence, broadcast
- REST fallback `GET/POST /channels/{id}/messages`
- Discord-style dark UI: landing, login, redeem, chat with right sidebar +
  Sheet drawer below 768px

### Phase 2 (2026-05-09)
**Backend**
- Admin user CRUD: `GET/POST /users`, `PATCH /users/{id}` (admin or self),
  `DELETE /users/{id}`, `POST /users/batch`. Self-edit silently drops admin-only
  fields. Username uniqueness enforced. Hero protected from ban / mute / demote /
  removal.
- Admin channel CRUD: `POST /channels`, `PATCH /channels/{id}`,
  `DELETE /channels/{id}`, `POST /channels/{id}/clear`. Main can't be renamed
  or deleted.
- Admin invite list + revoke: `GET /invites`, `POST /invites/{code}/revoke`
- Multi-channel WS send: `{type:"send", channel_id, text, impersonate_user_id?}`.
  `impersonate_user_id` is admin-only and currently a Phase-3 plug-and-play hook.
- New WS broadcasts: `presence_update`, `profile_update`, `channel_created`,
  `channel_updated`, `channel_deleted`, `channel_cleared`, `user_banned`,
  `user_muted`, `user_removed`, `user_created`. Banned/removed users force-kicked.

**Frontend**
- `/admin` — tabbed admin panel (admin-only)
  - **Users**: search + filter chips + select-all + per-row inline edit + sticky
    BatchActionBar with Ban/Unban/Mute/Unmute/Set status/Remove. Inline Create User.
  - **Channels**: inline create, rename, toggle readonly, clear (with one-step
    confirm), delete (with one-step confirm). Main has Delete hidden.
  - **Invites**: Generate new (auto-copies to clipboard), per-row Copy Code /
    Copy Link / Revoke. Status pills (ready / used / revoked).
- Channel switcher dropdown in chat header replaces static `# Main`. Lists all
  channels, lock icon for readonly, "Create channel" entry visible only to admin.
- Inline profile panels (no modal, no new route): Set Status, Edit Profile,
  Change Avatar, Change Username — wired to PATCH /users/{id} with WS-broadcast
  profile_update so other clients update live.
- Appearance shows toast "More themes coming soon".
- Read-only channels for non-admins replace input bar with "this channel is
  read-only" pill. Admins keep their input.
- `/redeem?code=ABCDEFGH` pre-fills the invite code from URL.
- Sidebar gets an Admin link (indigo) above "Set Status", visible only to admins.
- WS event handlers: presence_update, profile_update, channel_*, user_banned/
  muted/removed (kicks self to landing with toast).
- Toaster (sonner) added globally for inline feedback.

**Verified (iteration_2)**
- 27/27 backend pytest pass + previous 18/18 phase 1
- Frontend e2e Playwright: channel switcher, admin panel tabs, /redeem?code=,
  inline edit row, batch actions, invite revoke, channel CRUD all confirmed.
- Polish fixes after testing: backend now 403s on `is_muted=true` for Hero; UI
  hides "you are muted" message for admins (server bypasses anyway).

## Backlog

### Phase 3 — Power tools (next)
- (P0) Type-as-user UI for admin (REST + WS already accept `impersonate_user_id`)
- (P0) Fake online counts / ghost users (admin-controlled overlay)
- (P1) Header search icon → message search
- (P2) Message edit / delete, threads, reactions

### Phase 4 — Polish
- (P0) Sidebar Admin entry as `<a href="/admin">` for middle-click open-in-new-tab
- (P1) Per-user reason strings in `/users/batch` (skipped vs error) so the
  BatchActionBar can surface "Hero excluded" etc.
- (P1) Light theme toggle (Appearance currently a stub)
- (P2) Avatar upload via object storage

## Next tasks for the agent
1. Phase 3 admin power tools (type-as-user, fake counts, ghosts)
2. Per-batch-result reasons + sidebar `<a href>` polish
