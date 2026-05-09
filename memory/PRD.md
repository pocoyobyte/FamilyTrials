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
