# InviteChat — Product Requirements Document

## Original problem statement
Discord-style invite-only real-time chat with a single all-powerful admin (FARM
stack: FastAPI + React + Mongo). 4 phases. Phase 3 (type-as-user, fake counts,
ghosts) NOT YET STARTED — currently still in Phase 2.5.

## Architecture
- **Backend** `/app/backend/server.py`: FastAPI single file, async Motor MongoDB,
  PyJWT + bcrypt, Pillow image processing (with `MAX_IMAGE_PIXELS=64M` bomb guard),
  in-memory `ConnectionManager` for WS presence + broadcast + per-user mention push.
  All routes under `/api`, openapi at `/api/openapi.json`. CORS via
  `allow_origin_regex` with credentials so httpOnly cookies survive cross-origin.
- **Frontend**: React Router, axios with `withCredentials`, native WebSocket,
  Tailwind + shadcn/ui, sonner toasts (with `closeButton`), react-easy-crop for
  avatar cropping. Manrope (headings) + IBM Plex Sans (body).

## What's implemented

### Phase 1 — auth + seeded admin + Main channel + WS chat (2026-05-09)
### Phase 2 — admin panel + channel CRUD + invite mgmt + member self-edit (2026-05-09)
### Phase 2.5 — markdown, avatars, mentions, bulk users, cursor polish (2026-05-09)
## Phase 4 — final polish & ship (2026-05-09) — verified

## Fix Pass — Bugs 11/12/13/14 (2026-05-09) — verified

### Bug 11 — Ghost rename cascade — was always working; owner's test was a false negative
**Root cause finding**: live test instrumented every link of the chain (server-side INFO + browser console.info) and confirmed end-to-end: PATCH → `broadcast_ghost_upsert` → `manager.broadcast` (1 socket) → FE WS handler → `setMirrorGhosts` → `mirrorLookup` recompute → MessageBody/Message re-render with new label → `sentinel 'CASCADE_OK_3961' visible after PATCH: True`.

The owner's manual test almost certainly picked a ghost whose label wasn't rendered in the visible window (only ~50 messages render at a time; the cascade re-labels existing visible occurrences). Reproduced this with my own first test run picking 'Valentine' which had no visible references — sentinel never appeared even though the chain was firing perfectly.

**Diagnostic logs preserved** for next time:
- Backend `mirror.pipeline.broadcast_ghost_upsert` logs `ghost_upsert broadcast → discord_user_id=X label=Y nickname_override=Z sockets=N`
- Backend `mirror.routes_ghosts.patch_ghost` logs `patch_ghost: invoking broadcast_ghost_upsert`
- Frontend `Chat.jsx case "ghost_upsert"` console.info logs `[mirror] ghost_upsert recv <did> → <label>`

### Bug 12 — Stickers
- New helpers in `mirror/attachments.py`:
  - `_sticker_to_attachment(sticker)` — handles png/apng/gif (lottie dropped silently); apng/gif both flagged `display_as_gif: true`
  - `extract_validated_stickers(message_stickers)` — HEAD-validates each sticker URL; logs captures
  - `strip_sticker_urls_from_content(content, stickers)` — strips both direct (`media.discordapp.net/stickers/<id>.<ext>`) and proxied (`images-ext-1.discordapp.net/external/.../stickers/<id>.<ext>`) forms
  - `extract_synthetic_stickers_from_content(content)` — **fallback** for the actual reported bug: when a user pastes a sticker URL, Discord generates an embed with a signed proxy URL that 401s by the time we HEAD it; this fallback recognises sticker URLs in content directly, extracts (id, ext), builds the unsigned direct CDN URL, and HEAD-validates. Either we capture as a real attachment OR (HEAD fails for deleted stickers) at minimum strip the URL so it never leaks
- `mirror/pipeline.py` `process_message_create` and `process_message_edit` now call the sticker chain after embed extraction; `_pick_thumb_from_discord` extended with `discord_stickers` arg for live-fetched parent reply quotes

### Bug 13 — Chat scroll dead space
- `MessageList.jsx` className changed from `flex flex-col gap-1 px-2 py-4 sm:px-4` to `flex min-h-full flex-col justify-end gap-1 px-2 py-4 sm:px-4`. Inner list now stretches to fill the scroll host (no dead area on light-volume channels) AND messages anchor to the bottom (chat-style — newer messages push older up)
- Verified live in egw-mirror (52 mirrored messages) and Main (52 native+mirrored): list height matches scroll height, no overflow phantom space

### Bug 14 — "Made with Emergent" badge
- `frontend/public/index.html` rewritten to remove: the `#emergent-badge` `<a>` element, the `assets.emergent.sh/scripts/emergent-main.js` script tag, and the "A product of emergent.sh" meta description (replaced with neutral "InviteChat")
- Live DOM check confirms: zero `emergent`-related elements anywhere


## Discord Ghost Mirror — Milestone C: Frontend Port (2026-05-09) — verified

Frontend surface for the Discord mirror, plus operational health endpoint
and live-relabeling WS frames. NO restyle (per brief — that's M-D).

### Backend additions (5 small additive edits, 1 new module)
- `mirror/pipeline.py` — added `drop_counters` dict (bot/command/empty/head_failed); `broadcast_ghost_upsert(ghost)`, `_ghost_summary_for_wire(g)`, `hydrate_mention_ghosts(db, doc)`, `hydrate_mirror_messages(db, rows)`. `_broadcast_message(doc, frame_type=...)` now hydrates `mention_ghosts` onto the wire payload and supports `mirror_message_update`. New `_broadcast_message_delete(doc)`. ghost_upsert wired into `resolve_or_create_ghost` (auto-create), `routes_ghosts.import_ghosts` (manual import), `routes_ghosts.patch_ghost` (rename), `routes_admin.resolve_stale_mentions` (each resolved).
- `mirror/routes_health.py` — NEW. `GET /api/discord/health` returns gateway/links/ghosts/drops/server_time. Registered in `mirror.__init__.register`.
- `server.py` — `MessageOut` and `MessageReplyPreview` extended with optional mirror fields (`mentions`, `attachments_extra`, `mention_ghosts`, `discord_*_id`, `is_mirror`, `deleted`, `edited_at`, `attachment_thumb_url`). `channel_messages` and `search_channel_messages` endpoints call `mirror.pipeline.hydrate_mirror_messages(db, rows)` after `_hydrate_reply_previews(rows)` — additive, no-op for native rows.

### Frontend additions (7 new files, 5 surgical edits)
- `components/admin/DiscordTab.jsx` — entry; 4 sub-tabs (Token / Channel Links / Mirror Ghosts / Settings)
- `components/admin/discord/HealthBar.jsx` — sticky 4-cell strip; 10s poll of /api/discord/health
- `components/admin/discord/TokenPanel.jsx` — set / status / disconnect; password-style input; sonner toasts
- `components/admin/discord/LinksPanel.jsx` — left FT-channel list + right detail + create-from-discord dialog + backfill button
- `components/admin/discord/GhostsPanel.jsx` — table with inline blur-to-save nickname_override, import dialog, clear/resolve-stale
- `components/admin/discord/SettingsPanel.jsx` — auto_create_ghosts toggle
- `components/chat/MirrorAttachments.jsx` — multi-tile renderer with display_as_gif + 3-stage fallback (video → img → unavailable)
- `pages/Admin.jsx` — added 7th tab id=`discord` + DiscordTab import (Cable icon)
- `components/chat/MessageBody.jsx` — full rewrite: `MIRROR_PLACEHOLDER_RE` (`/@@MENTION_(\d+)@@/g`) processed BEFORE native `@username` regex; resolves via `mirrorLookup`; renders `[data-testid="chat-mirror-mention-pill"]` (indigo styling, distinct from FT-native blue/yellow)
- `components/chat/Message.jsx` — full rewrite: live ghost re-resolve via `mirrorLookup` for both author + reply-quote labels; `<MirrorAttachments>` after `<MessageMedia>`; reply preview shows 24×24 thumb when `attachment_thumb_url`; soft-delete renders `[message deleted]`; `data-mirror`/`data-deleted` attributes
- `components/chat/MessageList.jsx` — added `mirrorLookup` prop pass-through
- `pages/Chat.jsx` — added `mirrorGhosts` cache state + `ingestMirrorGhosts` + `mirrorLookup`; **`fetchedChannelsRef` separates fetch-completion from cache** (fixes the regression where WS-seeded cache inhibited historical fetch); WS handlers for `mirror_message_update` (replace by id) / `mirror_message_delete` (mark deleted) / `ghost_upsert` (cache update → React re-renders all visible mention placeholders + reply quotes live)

### Iteration 9 → 10 fix-up
- Channel-switch was rendering only 5-8 messages: the old `if (messagesByChannel[ch]) return` guard tripped because WS arrivals had already seeded the cache before the user switched in. Fixed via `fetchedChannelsRef = useRef(new Set())` decoupling fetch-completion from cache, and using `mergeMessagesIntoChannel` for dedupe-merge with WS rows.
- 415s on Mirror Ghosts: misattribution. Backend curl tests confirm PATCH always returns 200 with proper Content-Type. The single console 415 is Discord's CDN refusing an animated gif avatar at size=1024 — external. Defensive `{}` body added to `clearGhosts.api.post(url, {})`.

### Acceptance verification (live, iteration_10)
- T1 channel-switch via dropdown: 55 messages, 41 reply previews, 1 attachments_extra (Tenor MP4 tile), 0 `@@MENTION_` leaks, 1 fetch call ✓
- T2 back-and-forth: 57 preserved, 0 re-fetch ✓
- T3 fresh load → direct: 53 messages, 36 replies, 1 fetch ✓
- T4 inline edit: PATCH 200 both directions, "Saved." toast both, 0 4xx ✓
- mirror_message_delete: 5 deleted mirror messages in DB; FE renders `[message deleted]` placeholder when in view ✓
- HealthBar: gateway connected, 1 link, 100+ ghosts, drop counters running (bot/command/empty correctly bucketed)

### Backend Discord state at end of M-C
- Gateway: connected as alyssalolita
- Links: 1 (egw-mirror ↔ #🎇┃main-chat in E-Girl World)
- Mirror ghosts: 100+ (all auto-created)
- Mirror messages in egw-mirror: 860 (29 with attachments_extra, 643 with reply_to, 5 deleted)
- Drop counters running cleanly (no head_failed in normal operation)


## Discord Ghost Mirror — Milestone B: Backend Port (2026-05-09) — verified

The standalone Discord Ghost Mirror has been ported into FamilyTrials as a
new `mirror/` package under `/app/backend/`. Read-only, selfbot-driven
(`discord.py-self`). Owner has accepted Discord ToS risk; no UI disclaimers.

### Files
- `mirror/__init__.py` — `register(...)` factory wires routers + lifespan hooks
- `mirror/context.py` — late-bound FT-deps holder (db, ws_manager, require_admin, MessageAttachment, etc.)
- `mirror/client.py` — `DiscordClientManager` (singleton; gateway as background asyncio task)
- `mirror/crypto.py` — Fernet token encryption (`TOKEN_ENCRYPTION_KEY` auto-bootstrapped to `.env`)
- `mirror/attachments.py` — HEAD-validation + Tenor/Giphy embed extraction + `display_as_gif` heuristic
- `mirror/pipeline.py` — sanitize → mention transform → ghost resolve → reply build → FT-shaped doc → broadcast
- `mirror/routes_token.py` `routes_lookup.py` `routes_ghosts.py` `routes_subs.py` `routes_settings.py` `routes_admin.py`

### Routes (17 new under `/api/discord/*`, every one gated by `require_admin`)
- Token: `POST/GET-status/DELETE /token`
- Lookup: `GET /guilds`, `/guilds/{id}/channels`, `/guilds/{id}/members`, `/users/{id}`
- Ghosts: full CRUD + `/import` + `/clear`
- Channel-link: `POST /channels/link`, `/unlink`, `GET /channels/links`, `POST /channels/create-from-discord`
- Backfill: `POST /channels/{ft_channel_id}/backfill?limit=N`
- Settings: `GET/PATCH /settings` (auto_create_ghosts toggle)
- Admin: `POST /admin/resolve-stale-mentions`

### Server.py wiring (3 minimal edits, no rewrites)
- `MessageAttachment._url` validator relaxed to also allow Discord/Tenor/Giphy/Imgur CDNs
- `on_startup` calls `mirror.startup_hook()` (after seed_admin + seed_main_channel)
- `on_shutdown` calls `mirror.shutdown_hook()`
- `mirror.register(api_router, db=db, ws_manager=manager, require_admin=require_admin, MessageAttachment=MessageAttachment, avatar_color_for=avatar_color_for, avatar_letter_for=avatar_letter_for, now_utc=now_utc)` before `app.include_router(api_router)`

### Schema decisions (no namespace collisions)
- Discord ghosts → `db.mirror_ghosts` (NOT `db.users`/`db.ghosts`)
- Mirror settings → `db.mirror_settings` single doc
- Token → `db.discord_token` single doc, encrypted
- Subscriptions → dropped `db.channel_subs`; replaced with nullable `discord_channel_id` field on FT's `db.channels`
- Messages → reuse FT's `db.messages` with new sparse fields:
  - `discord_message_id` (sparse-unique), `discord_user_id`, `discord_guild_id`, `discord_channel_id`
  - `mentions[{discord_user_id, ghost_id}]`, `attachments_extra[]`
  - `is_mirror: true`, `deleted: false`, `edited_at`
  - `attachment` (FT PR#1 single-image slot, populated for first image-like Discord attachment)
  - `reply_to` extended with `discord_message_id`, `discord_user_id`, `attachment_thumb_url`

### Indexes (created at startup)
- `db.mirror_ghosts.discord_user_id` UNIQUE
- `db.mirror_ghosts.source_guild_id`
- `db.channels.discord_channel_id` UNIQUE+SPARSE
- `db.messages.discord_message_id` UNIQUE+SPARSE

### Broadcast strategy
- Mirror create → `manager.broadcast({"type": "message", "message": doc})` — same FT-native frame; FT FE dedupes by `id`.
- Mirror edit → re-broadcast `"message"`; FT FE silently dedupes (correct for M-B since FT FE has no edit handler yet; M-C will add one).
- Mirror delete → persist `deleted:true`, no broadcast (M-C will introduce a delete frame).

### Acceptance verification (live, 2026-05-09)
- Hero login → cookie auth → 17 `/api/discord/*` routes live in openapi
- POST /api/discord/token (test token) → connected as `alyssalolita` (id 1361392272612130997)
- 9 guilds returned, target guild 828746399255887904 present
- 106 text channels, target 832041948181168195 (🎇┃main-chat) present
- create-from-discord → FT channel `egw-mirror` created and linked
- backfill?limit=30 → 29 messages persisted (1 filtered as bot/cmd/empty)
- FT-native `/api/channels/{ft_id}/messages` returns mirrored docs blended in chronological order
- Live gateway path: 31 docs after backfill → 46 docs after restart, fully transparent (no manual re-link, no manual reconnect)
- Reply chain verified: parent author resolved through gateway, excerpt + thumbnail + extended fields populated

### Frontend status
Untouched. FT's existing chat UI renders mirrored messages' text + username_snapshot + avatars correctly. `attachments_extra`, mention placeholders, and `display_as_gif` will render after Milestone C.


### A. Admin impersonation audit log
- Backend: `GET /api/admin/audit/impersonations` (admin-only) with filters
  `sender_id`, `posted_as_id`, `channel_id`, `q` (substring), `since`,
  `until`, paginated (50/page, max 200). Each row joins admin sender,
  posted-as user (with `is_ghost`), and channel info — UI renders without
  follow-up calls.
- Frontend: new `Audit` admin tab with all filter controls, debounced
  search, paginated table, "Jump to message" wired through
  `/chat?channel=<id>&jump=<msg_id>` → Chat.jsx switches channel + scrolls.

### B. Ban / Mute end-to-end UX
- New `/banned` route + `Banned.jsx` full-screen card (data-testid=banned-page).
  Defensive `/auth/logout` on mount.
- WS `user_banned` handler in Chat.jsx now uses
  `window.location.replace('/banned')` to win the race against
  `setUser(null)` triggering ProtectedRoute to "/". Verified via
  multi-browser flow: ban → member URL flips to `/banned` within ~2s.
- New axios response interceptor (`installAxiosErrorInterceptor`):
  any 403 with `detail` containing "ban" force-redirects to `/banned`,
  any 5xx / network failure surfaces a generic toast.
- Muted state UX: composer keeps the same shape (no layout jump). When
  `is_muted`, textarea is disabled with placeholder
  `"You are muted in this server."` and send button is disabled. Verified
  via multi-browser: disabled=True, placeholder matches; unmute reverts
  to `"Type a message..."` with no refresh.

### C. Mobile responsive sweep
- `/admin` nav is now `overflow-x-auto` (6 tabs scroll horizontally on
  narrow viewports). Main container is `min-w-0 overflow-x-hidden` so the
  internal table's `overflow-x-auto` actually contains overflow instead of
  forcing the page wide.
- `/chat` at 375px has `body_width === window_width` (no horizontal
  overflow), IdentityPicker collapses to icon-only, mobile drawer reaches
  the sidebar.

### D. Visual polish
- `Avatar` onError fallback: image errors silently fall back to the
  colored letter circle. Added a `useEffect` that resets the `broken`
  flag whenever `url` changes so a fresh upload after a previous broken
  image renders correctly.
- Error toasts wired centrally through axios interceptor.
- Loading + busy states already present on async actions
  (avatar upload, bulk create, ghost generate, settings save) via the
  existing `setBusy` patterns; the new `AdminAvatarUploader` swaps its
  icon to a `Loader2` spinner during upload.

### E. Quality-of-life additions
- `IdentityPicker` recents persisted in `sessionStorage`
  (`invitechat:typeas:recent`); refresh keeps the order, tab close clears.
- Brand label "InviteChat" (`data-testid=chat-header-brand`) sits subtly
  in the top-left of the chat header on `sm+`, hidden on mobile.
- Channel switcher highlight: active row gets `data-active="true"` plus
  indigo accent + bold label + Check icon.
- Bell pulse (`@keyframes bellpulse` in index.css) — unread climbing
  triggers a 1.2s amber glow on the bell button. Pure visual.
- Admin avatar upload: new `POST /api/users/{id}/avatar` (multipart,
  admin-only) reuses the self-upload pipeline (10MB cap, PNG/JPEG/WEBP →
  256x256 webp, GIF preserved with frame cap). New `AdminAvatarUploader`
  component wired into UsersTab `InlineEditor` and GhostsTab `GhostRow`
  inline-edit with the same circular cropper. Remove button PATCHes
  `avatar_url: null`. Live updates via existing `profile_update`
  broadcast.

### F. Housekeeping
- `MENTION_RE` tightened to `@[A-Za-z0-9][A-Za-z0-9_.\-]{1,23}` — must
  start with alnum, matches the username creation regex.
- `validate_username` and `_ghost_username_ok` now reject usernames
  starting with `_` / `.` / `-`.
- `/users/mentionable` payload slimmed via `mention_view(u)` — returns
  exactly `{id, username, tag, avatar_color, avatar_letter, avatar_url}`.
  No `role`, `bio`, `status`, `is_muted`.
- GIF frame cap: `MAX_GIF_FRAMES = 200`. Avatar upload of a GIF with more
  frames returns 413 with a clear message.
- **Bug fix bundled (status patch live update):** `_apply_patch` now
  syncs `manager._users[id]` with the fresh user record on update and
  triggers `broadcast_presence_snapshot()` whenever a status / role /
  avatar / ban change happens. Verified: Hero PATCH `{status:"dnd"}` →
  member's online-list dot in Hero's chat sidebar turns red within ~2s
  with no refresh. Same for batch.
- **Skipped (per scope):** the optional `server.py` router split.
  Defer-able, would eat the whole sprint and risk regressions.

### Verified
- 15/15 backend pytest PASS (audit, admin avatar upload, status fix,
  mention slim, GIF frame cap, banned/muted broadcasts).
- Multi-browser smoke: BAN-1 (member→/banned), MUTE-1 (composer toggle
  with no refresh), STATUS-1 (admin sidebar dot color flips live),
  AVATAR-ONERROR (broken external URL → letter fallback + correct
  recovery on next valid URL).



### BLOCKER fix — non-admin clients no longer see admin telemetry
- New helper `_serialize_snapshot_for(snap, is_admin)`:
  - Admin: full snapshot (`online_count_override`, `online_count_real`,
    `real_online_count`, `total_members_count_override`,
    `total_members_count_real`, `visible_ghosts`, `ephemeral_fillers`,
    pre-merged `online` array with `is_ghost`/`is_ephemeral` decorations).
  - Non-admin: stripped to `{online_count, total_members_count, online}`
    only. Each entry in `online` carries only the public-facing keys
    (`id, username, tag, role, avatar_color, avatar_letter, avatar_url,
    status`) — NO `is_ghost`, NO `is_ephemeral`.
- `compute_presence_snapshot()` now also returns a pre-merged `online`
  array (real online + visible ghosts + ephemeral fillers, capped to
  `online_count`) so clients render straight from `snapshot.online`
  without any client-side merging that could leak admin metadata.
- New `manager.broadcast_split(admin_payload, member_payload)` and
  `manager.broadcast_admin_only(payload)` helpers serialize per
  recipient based on the connection's `role`.
- Three audience-aware delivery points wired up:
  1. `/api/settings/public` — GET serializes for the requester's role.
  2. WS `hello` — serializes for the connecting user's role.
  3. WS `settings_update` — `broadcast_presence_snapshot()` builds two
     payloads and dispatches via `broadcast_split`.
- `ghost_created` / `ghost_updated` / `ghost_deleted` events are now
  `broadcast_admin_only` — non-admin clients learn about ghosts only
  through the audience-stripped `settings_update` snapshot, where
  ghost rows are indistinguishable from real users.
- Ephemeral filler ids are now UUID-shaped
  (`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`, sha256-derived from a
  global seed) so members can't pattern-match a `eph-` namespace.

### Smaller fix — explicit null clears overrides
- `PATCH /api/settings {online_count_override: null}` (and same for
  `total_members_count_override`) now actually clears. We use
  `body.model_fields_set` to distinguish "field absent from body" from
  "field explicitly set to None"; presence-and-None means clear.
  `clear_online` / `clear_total` flags still work for back-compat.

### Verification
- 4/4 REST acceptance checks (admin GET full / non-admin GET stripped /
  uuid-shaped fillers / null PATCH clears) — all passed via curl.
- 5/5 WS acceptance checks (admin hello full, member hello stripped,
  settings_update broadcast member-stripped, ghost_created admin-only,
  member settings_update zero leaks of forbidden strings) — all passed
  via a Python websockets script.
- Forbidden-string scan on every member-shape payload returns `[]`
  for: `is_ghost`, `is_ephemeral`, `online_count_override`,
  `total_members_count_override`, `online_count_real`,
  `total_members_count_real`, `real_online_count`,
  `impersonated_by_user_id`, `visible_ghosts`, `ephemeral_fillers`.

### Frontend
- `Chat.jsx`'s `displayedOnlineList` now reads `presenceSnapshot.online`
  directly. The legacy "merge sortedOnline + visible_ghosts +
  ephemeral_fillers" branch is kept only as a 1-frame fallback before
  the first hello arrives (and only includes real WS-connected users in
  that case, so no ghost decorations leak).

## Phase 3 — Admin god-mode (2026-05-09) — verified

### Feature 1: Type-as-user (admin)
- **Backend**: `MessageIn.impersonate_user_id` body field on
  `POST /api/channels/{id}/messages` (query param kept for back-compat). WS
  `send` frame accepts `impersonate_user_id`. Both paths: 403 when caller is
  non-admin, 400 when target is missing/banned. Persisted message records
  `impersonated_by_user_id = caller.id` (audit-only — never broadcast to
  clients).
- **Backend**: `GET /api/admin/typeable?q&limit=200` (admin-only) returns
  real users + persistent ghosts (banned excluded) with `is_ghost` flag.
- **Frontend**: `IdentityPicker.jsx` — pill inline with composer, opens a
  searchable popover. Pinned "Reset to me" item, ArrowUp/Down + Enter +
  Esc keyboard nav. Client-side prefix filter (no per-keystroke fetches).
  Ordering: most-recently-typed-as → recent posters in current channel →
  alphabetical. Visual cue while impersonating: amber ring around composer
  + "typing as @username  RESET" hint above it. Selection is session-local
  (resets to me on refresh).

### Feature 2: Fake online / total counts
- **Backend**: `app_settings` singleton doc (`id="global"`) with
  `online_count_override` and `total_members_count_override` (both nullable).
  - `GET /api/settings/public` (any auth) → `compute_presence_snapshot()`
    returns `{online_count, online_count_real, total_members_count,
    total_members_count_real, ..._override, visible_ghosts,
    ephemeral_fillers}`.
  - `PATCH /api/settings` (admin) supports `online_count_override`,
    `total_members_count_override`, `clear_online`, `clear_total`. Validates
    range 0..100000. Broadcasts `settings_update` over WS so all clients
    re-render in <2s.
- **Frontend**: new `Stats` admin tab with live "Real / Visible (FAKED)"
  preview, two number inputs, save/reset per row.

### Feature 3: Ghost users
- **Backend**: `users.is_ghost = true` flag (no separate collection — keeps
  the existing user-shape APIs working). Constraints: `password_hash=null`,
  `role="member"`, login + WS resolver reject ghosts. Excluded from
  `/api/users` list by default (`include_ghosts=true` to include).
- **Backend endpoints (admin-only)**: `GET/POST/PATCH/DELETE /api/ghosts`
  + `POST /api/ghosts/bulk` (`count` for random or `usernames` list, max
  200, broadcasts `ghost_created` per insert).
- **Backend ephemeral fillers**: `_ephemeral_ghost(idx)` deterministic from
  a global seed (`hashlib.sha256("invitechat-ephemeral-ghost-v1|<idx>")`)
  — same roster for every client, persistent across refresh, NOT stored in
  DB. Plausible names from adjective+noun+3-digit suffix wordlists. Mixed
  online/idle/dnd statuses.
- **Backend visible-online math**: real online (excluding `invisible`) +
  persistent ghosts with `ghost_visible_online=true`, padded with ephemeral
  fillers up to override count. Override < real_online clamps the list.
- **Frontend**: new `Ghosts` admin tab — inline create form (with random
  username dice icon, status select, visible-online checkbox, optional bio),
  bulk-create section (random N or paste list), table of all ghosts with
  inline edit + visibility toggle + delete.
- **Frontend sidebar**: visible roster = real online → visible ghosts →
  ephemeral fillers, capped to `online_count`. Admin viewers see a small
  fuchsia ghost icon on each ghost row (`data-testid="online-row-ghost-mark"`);
  non-admin viewers don't, so ghosts are indistinguishable.
- **Frontend chat**: `IdentityPicker` consumes `/api/admin/typeable` so admins
  can post as any persistent ghost. Ephemeral fillers are not in the typeable
  list (they don't exist as DB rows).

### Files added
- `/app/frontend/src/components/chat/IdentityPicker.jsx`
- `/app/frontend/src/components/admin/StatsTab.jsx`
- `/app/frontend/src/components/admin/GhostsTab.jsx`

### Files changed (Phase 3)
- `/app/backend/server.py` (helpers, models, ~10 endpoints, login + WS guards,
  message author audit field, `/users` ghost filter, hello+broadcast snapshot)
- `/app/frontend/src/pages/Admin.jsx` (Ghosts + Stats tabs)
- `/app/frontend/src/pages/Chat.jsx` (snapshot state, displayed roster,
  typeable + impersonateAs, sendMessage `impersonate_user_id`)
- `/app/frontend/src/components/chat/InputBar.jsx` (IdentityPicker integration,
  amber ring while impersonating)
- `/app/frontend/src/components/chat/SidebarContent.jsx` (header reads
  `onlineCount` from snapshot, ghost icon for admin viewers)

### Phase 2.5 polish round 4 (2026-05-09) — verified
- **BUG-5 bio overflow (P0)** — `UserPopover` bio div now has
  `max-h-32 overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word]`
  plus popover container `max-w-[calc(100vw-2rem)]`. Username row also
  `break-words [overflow-wrap:anywhere]` so unbroken usernames don't bleed
  out. Verified: 280-char single `x` token wraps inside popover (`scrollHeight`
  > `clientHeight=128px`, internal scroll engaged), popover stays 288px wide
  on a 1920px viewport.
- **BUG-6 role label (P0)** — single source of truth `userRoleLine(user)` in
  `/app/frontend/src/lib/userRole.js`. Maps to:
  - admin → "Administrator" (`text-indigo-300`)
  - banned → "Banned" (`text-red-400`)
  - muted member → "Member · Muted" (member muted, "Muted" in `text-amber-400`)
  - regular member → "Member" (`text-neutral-500`)
  Used in `UserPopover` (`data-testid=user-popover-role`) and `SidebarContent`
  YOUR PROFILE (`data-testid=profile-self-role`). Online-list ADMIN badge
  stays conditional — only renders when `u.role === "admin"`.
- **Clear avatar (follow-up)** —
  - Backend `_validate_patch_for_actor` now allows `avatar_url=None` to pass
    through (only field exempted from the "drop None" filter). Empty string
    `""` already mapped to `None` downstream. Verified with curl: PATCH null →
    persists null; PATCH "" → persists null; PATCH http(s) URL → persists URL.
  - Frontend `EditProfilePanel` replaces the old "remove image (use letter)"
    inline link with a real **Remove avatar** button
    (`data-testid=profile-edit-avatar-remove-btn`) that immediately PATCHes
    `{avatar_url: null}` via `onSave`, then refreshes auth state. Visual
    revert to letter avatar happens within ~1s via WS `profile_update`.

### Phase 2.5 polish round 3 (2026-05-09) — verified
- **BUG-1 chat layout cutoff (P0)** — single shrink-0 wrapper around header,
  scroll host has `[scroll-padding-top:4rem]`. Visual + Playwright confirm no
  header/input occlusion on 1920px and 375px.
- **BUG-2 live avatars (P0)** — `Message.jsx` resolves author via
  `lookupUser(message.user_id)` from a running `userMap` patched on every WS
  `profile_update`. Cross-browser smoke: Browser A logged in as Hero sees
  Browser B's member message avatar swap from amber/L → indigo/Z within <2s of
  PATCH `/api/users/{id}` with no page refresh. Snapshot fields kept as fallback
  for deleted users.
- **BUG-3 instant @-mention (P0)** — `Chat.jsx` prefetches
  `/api/users/mentionable?channel_id&limit=200` once per channel switch and on
  WS events. `InputBar.jsx` filters client-side. Playwright: popover opens in
  34ms after `@`, 0 network calls per keystroke.
- **BUG-4 toast X (P1)** — CSS forces `[data-close-button]` to
  `right:-8px; top:-8px; left:auto; opacity:1 !important`. Computed-style
  assertions pass on Hero "Appearance" toast.

### Phase 2.5 polish (round 1+2, 2026-05-09)

**Fix 1 — markdown trimmed** to ONLY `**bold**` + `*italic*` + newlines + @mentions.
`MarkdownText` replaced by `MessageBody` (custom inline parser, no react-markdown).
Strike, code, headings, lists, blockquotes, autolinks all render as plain text.

**Fix 2 — @-mention autocomplete**
- New endpoint `GET /api/users/mentionable?channel_id&q&limit` returns recent
  channel posters first (latest-first, deduped), then alphabetical fill, with
  case-insensitive prefix filter on `q`.
- `MentionAutocomplete` popover anchored above the input bar; ArrowUp/Down +
  Enter/Tab/Esc + click select; debounced ~120 ms fetch as user types after `@`.
- Inserts `@<exact_username> ` (trailing space) at the caret.

**Fix 3 — Mention pills**
- `MessageBody` resolves each `@username` against the running `userMap` (online
  users + author snapshots + current user). Resolved → blue pill (others) or
  yellow pill (self, plus amber bubble accent). Unresolved → plain text.
- Pills are clickable buttons that open `UserPopover` with the resolved profile.

**Fix 4 — Chat layout cutoff**
- Proper flex chain with `min-h-0` from the chat-page root through the main
  column to the scroll host. Header `shrink-0`, scroll `flex-1 min-h-0`, input
  `shrink-0`.
- Auto-scroll: keep a `wasNearBottomRef` flag (≤100px from bottom) recorded on
  scroll. On message added, scroll to bottom only if user was near bottom; on
  channel switch, always scroll to bottom; on send-by-self, force-scroll.

**Fix 5 — Avatar upload 10 MB + cropper**
- Backend `MAX_AVATAR_BYTES = 10 MB`. Frontend pre-upload check matches.
- New `AvatarCropper` modal (react-easy-crop) — circular crop, 1:1, drag + zoom
  slider, Save/Cancel + Esc close + click-outside close. Sends cropped PNG to
  the existing endpoint; backend still resizes to 256×256 webp.
- Animated GIFs skip the cropper to preserve animation.

**Fix 6 — Toast X close button**
- `<Toaster closeButton />` in App.js + global CSS override forcing
  `[data-sonner-toast] [data-close-button] { opacity: 1 !important }` so the
  X is always visible (default sonner behaviour shows on hover only).

**Bonus bug fix carried in same round**
- Profile panel Save buttons were clipped by the persistent Emergent badge —
  added `pb-14` on the Save button rows for both `StatusPanel` and
  `EditProfilePanel`. Fully clickable now.

**Verified (iteration_4)**
- Backend pytest 6/6 (10 MB upload, mentionable filter+order+auth, mention
  notification regression).
- Frontend Playwright: all 6 fixes confirmed end-to-end.
- Phase 1/2/2.5 (45+19+19 prior tests) still green.

## Backlog

### Phase 3 — Power tools (next, on hold)
- (P0) Type-as-user UI for admin (REST + WS already accept `impersonate_user_id`)
- (P0) Fake online counts / ghost users (admin overlay)
- (P1) Header search → message search

### Phase 4 — Polish
- (P1) Tighten `MENTION_RE` producer to `^[A-Za-z0-9][A-Za-z0-9_.]{1,23}` so it
  matches the username creation validator
- (P1) `/api/users/mentionable` payload slim-down to `{id,username,avatar_*}`
- (P1) Animated-GIF frame-count cap
- (P1) Per-row reason strings on `/users/batch` so BatchActionBar can show
  "Hero excluded"
- (P2) Light theme toggle (Appearance currently a stub)
- (P2) Sidebar Admin entry as `<a href="/admin">` for middle-click new-tab
- (P3) Split server.py (1565 lines) into `/routers/{auth,users,channels,
  notifications,avatars}.py` + `deps.py`
- (P3) Case-insensitive unique index on `users.username`

## Next tasks for the agent
1. Phase 3 power tools when user is ready
2. P1 polish items above
