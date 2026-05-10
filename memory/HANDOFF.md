# Discord Mirror × FamilyTrials — Session Handoff

_Last updated: 2026-05-10. Owner ended this session to start a fresh one._

## Project state

- **Repo**: https://github.com/pocoyobyte/FamilyTrials (post-PR-#1 merged)
- **Architecture**: Mirror functionality fully integrated into FamilyTrials
  under the `mirror/` package + `/api/discord/*` namespace. No separate
  service. Same FastAPI app, same MongoDB, same WS hub.
- **Live-verified**: gateway connect, ghost auto-create, message mirror
  with mentions, replies, stickers, Tenor links, image/embed extraction,
  command + bot filtering, broken-media filtering, edit + delete
  forwarding, presence updates.
- **DB state at last check** (mongo `familytrials`):
  - `messages`: 2,886 mirrored (`discord_message_id` set), 2,888 total
  - `mirror_ghosts`: 301 (`auto_create_ghosts: true`)
  - `channels`: 1 linked — `name="Main"` ↔ `discord_channel_id="832041948181168195"`
  - `discord_token`: singleton present, encrypted_token live, owner is
    `alyssalolita` (id 1361392272612130997)
- **Lint**: frontend src + backend production code clean. Five backend
  warnings remain in pre-existing `tests/` files — unrelated to this work.

## What works (live-verified this session)

- `POST /api/auth/login` (cookie auth) → 200 in ~0.2s.
- `POST /api/discord/token` (server-side, via curl on localhost:8001 AND
  via the public preview URL) → 200 in 1.8–2.1s, returns
  `{is_set:true, connected:true, user:{username:"alyssalolita", …}}`.
  Backend log shows the full chain:
  `POST /api/discord/token: enter (token_len=70, admin=Hero)` →
  `token validated, persisting + starting client (elapsed=0.24s)` →
  `wait_ready=True elapsed=1.80s`.
- Mirror pipeline: `on_message`/`on_message_edit`/`on_message_delete`
  fire correctly, `process_message_create: linked=True` for the linked
  channel and messages persist into `db.messages`.
- WebSocket hub (`ConnectionManager` in `/app/backend/server.py`) —
  every fan-out method (`broadcast`, `broadcast_split`,
  `broadcast_admin_only`, `send_to_user`) now uses `_safe_send` with a
  per-socket `asyncio.wait_for(ws.send_json(payload), timeout=2.0)`
  wrapper. Stale sockets are dropped, never block siblings. Mirror
  pipeline uses the same `ws_manager` so it inherits the safety.
- `validate_token` in `mirror/client.py`: bounded with
  `asyncio.wait_for(probe.login(token), timeout=8.0)` and
  `asyncio.wait_for(probe.close(), timeout=3.0)`. Total POST worst
  case: 8s validate + 12s wait_ready = 20s, comfortably under axios's
  30s default.

## Known bugs / open items

### P0 — must fix in next session before more redesign

1. **Browser-side toast spam on token save**
   Owner clicked Connect, saw three stacked error toasts:
   - "Could not load users"
   - "Something went wrong, please try again"
   - "Could not save token"

   Server-side curl POST `/api/discord/token` returns 200 in 2s. The
   `Could not load users` toast is the smoking gun — that's the roster
   endpoint failing, which then cascades into the global axios
   interceptor toast (`Something went wrong…`) and the panel-level
   toast (`Could not save token`).

   **Hypothesis (not yet verified)**: the roster endpoint (`/api/users`
   or wherever Feature 1 merges mirror_ghosts into the FT user list)
   500s on at least one mirror_ghost row. Could be:
   - `bio` is null and a Pydantic field is non-Optional
   - `last_status` is something the response model doesn't accept (bot
     statuses sometimes come through as `dnd`, `idle`, `online`,
     `offline`, but a Discord member can also report `streaming`,
     `invisible`, etc.)
   - `avatar_url` is null on some auto-created ghost
   - Some `created_at` is a `datetime` not iso-string

   **Reproduction steps for next session**:
   1. `tail -f /var/log/supervisor/backend.err.log` in one terminal
   2. Login as Hero in browser, navigate to `/admin` → Discord Mirror
   3. Watch network tab for ANY 500 response while the page loads
   4. The traceback in the backend log will name the exact line
   5. Fix the schema / mapping at the boundary

   **Frontend graceful-degradation fix also needed**: a single failing
   roster fetch should NOT spam 3 toasts. Two changes:
   - Pass `skipErrorToast: true` to the roster fetch in the consumer
   - If roster fails, render an inline "Couldn't load roster" pill in
     the panel and let the user retry. Don't keep auto-retrying.

2. **`/api/discord/token` POST cascading failure when roster is broken**
   When the page loads and the roster fetch fails, multiple parts of
   the chat shell may go into a half-loaded state where subsequent
   requests interact badly. The token POST itself works (curl proves
   it), but in this corrupted page state the panel's catch fires too.
   Fixing #1 likely fixes this as a side-effect. If not, capture the
   actual network response on the failing browser-side POST.

3. **Channel-deletion leaves discord_channel_id orphan**
   `DELETE /api/channels/{id}` removes the FT channel but doesn't
   unlink the Discord side. Subsequent mirror events for that
   `discord_channel_id` find no FT target and are silently dropped.
   Fix: in the channel delete handler, if `discord_channel_id` was
   set, also remove the link from the in-memory channel-link cache
   in `mirror/pipeline.py` (`unlink_discord_channel(...)`) AND clear
   it from the DB doc before deletion.

### P1 — UI redesign work resumed in mid-flight

The whole-app redesign brief from the owner: Inter everywhere, NO mono
on UI, sentence case, soft tokens, rounded-2xl cards, circular avatars,
rounded-full pill composer, white-alpha hovers, modern chat-app vibe
(Discord redesign, Slack, Telegram Desktop, Linear chat, Beeper).

Status:
- ✅ `tailwind.config.js` — semantic tokens (bg-base, bg-elevated,
  text-primary, accent, accent2 etc.) all in.
- ✅ `index.css` — Inter Variable loaded, JetBrains Mono only on
  `<code>/<kbd>/<samp>/<pre>`. Soft tokens, white-alpha borders, glassy
  toast styling, 150ms message-in fade animation defined.
- ✅ Pages — Landing (minimal centered card), Login, Redeem, Banned all
  rewritten for the modern aesthetic.
- ✅ Avatars — circular `rounded-full` everywhere (Avatar.jsx).
- ✅ Mention pills — single `MENTION_PILL_CLS` shared by native +
  mirror so the ghost illusion holds.
- ✅ Admin shell + tab strip — pill style, sentence case.
- ✅ Discord Mirror sub-tabs — pill style, sentence case.
- ✅ TokenPanel — eye-toggle reveal added (Bug 17).
- ⚠️ **InputBar (composer pill)** — file written in last turn but the
  create_file tool returned Bad Gateway on the response (final 3 calls
  in the trajectory all hit transport errors). The new content MAY have
  landed before the gateway error or may have been lost. NEXT SESSION
  FIRST CHECK: `grep -c "Discord/Telegram-style pill"
  /app/frontend/src/components/chat/InputBar.jsx`.
  - 0 → re-apply the rewrite
  - 1 → it landed; reload + verify visually
- ⚠️ **HealthBar (stat-card grid)** — same situation as InputBar. Last
  rewrite hit Bad Gateway. Check
  `grep -c "stat-card grid" /app/frontend/src/components/admin/discord/HealthBar.jsx`.
- ❌ Channel sidebar polish — channel rows still using older styling;
  spec wants `rounded-xl px-3 py-2 hover:bg-white/[0.03]` with the
  active state using `bg-white/[0.06]` and NO emerald left bar.
- ❌ User roster polish — circular avatars + status dot, group headers
  in muted text size.
- ❌ Message hover actions — owner wants reveal-on-hover small actions
  (reply, copy) right-aligned on the row.
- ❌ Modal/dialog polish — `rounded-3xl` with backdrop blur.
- ❌ Sonner toast left-bar color coding — base index.css has the
  glass-blur but the per-tone left bar 2px isn't applied; needs a
  `[data-sonner-toaster] [data-sonner-toast][data-type="success"]
  { border-left: 2px solid var(--accent); }` block plus error/warn.

## Design system (locked — re-apply in next session)

| Token | Value |
| --- | --- |
| `--bg-base` | `#0a0a0c` |
| `--bg-elevated` | `#111114` |
| `--bg-hover` | `rgba(255,255,255,0.03)` |
| `--bg-active` | `rgba(255,255,255,0.06)` |
| `--bg-input` | `#16161a` |
| `--border-subtle` | `rgba(255,255,255,0.06)` |
| `--border-default` | `rgba(255,255,255,0.10)` |
| `--text-primary` | `#f5f5f7` |
| `--text-secondary` | `#a1a1aa` |
| `--text-muted` | `#6b7280` |
| `--accent` | `#10b981` (emerald-500, used sparingly) |
| `--accent-hover` | `#059669` |
| `--accent-soft` | `rgba(16,185,129,0.10)` |
| `--accent-soft-strong` | `rgba(16,185,129,0.18)` (mention pills) |
| `--danger` | `#ef4444` |

Shape language: cards `rounded-2xl`, modals `rounded-3xl`, primary CTA
`rounded-full`, secondary `rounded-lg`, inputs `rounded-xl`, avatars
ALWAYS `rounded-full`. Borders `1px solid var(--border-subtle)`. Soft
layered shadows on cards: `shadow-[0_1px_2px_rgba(0,0,0,0.4),0_8px_32px_rgba(0,0,0,0.25)]`.
Animations 150ms color / 200ms transform-opacity.

Typography: Inter Variable for ALL UI surfaces. JetBrains Mono Variable
ONLY on `<code>/<kbd>/<samp>/<pre>`. Sentence case everywhere — no all
caps labels, no `uppercase tracking-[0.X em]`.

Reference vibes: Discord modern redesign, Slack, Telegram Desktop,
Linear chat, Beeper. If a screenshot doesn't read like one of those,
keep iterating.

## What MUST not change

- Mirror messages stay indistinguishable from native FT messages — the
  only `data-mirror` attribute is for testing, no visual differentiation.
- All mirror functionality (ghost auto-create, mentions, replies,
  stickers, embeds, command/bot filter, broken-media filter, edits,
  deletes, presence) preserves.
- Cookie-based JWT auth stays as-is.
- No backend behaviour changes during pure-style passes.

## Test credentials

Current contents of `/app/memory/test_credentials.md`:
- FT admin: `Hero` / `wppq2001..`
- Discord token: see `DISCORD_TEST_TOKEN` line in test_credentials.md
- Test guild: `828746399255887904`
- Test channel: `832041948181168195` (currently linked to FT "Main")

## Backend lifecycle reminders

- Supervisor process names: `backend`, `frontend`. Restart with
  `sudo supervisorctl restart backend` only after `.env` or
  `requirements.txt` changes — code edits hot-reload.
- The Discord client is auto-started on app startup if a token is
  present (lifespan in `server.py`). On token replace via `POST
  /api/discord/token`, the manager `stop()`s the previous client
  before `start()`ing the new one. Stop is idempotent.
- Channel-link cache (`mirror/pipeline.py`) is rehydrated on app
  startup from `db.channels.find({discord_channel_id: {$ne: null}})`.

## Resume plan for next session

1. **Pod health check** — `sudo supervisorctl status`, `mongosh
   "mongodb://localhost:27017/familytrials" --eval "db.runCommand({ping:1})"`,
   curl `/api/discord/health`.
2. **Verify mid-flight rewrites landed** — grep tags in InputBar.jsx
   and HealthBar.jsx as noted above. Re-apply if missing.
3. **FIRST FIX: roster endpoint 500** — find the failing mirror_ghost
   mapping. Likely `/api/users` (admin) or the chat presence snapshot
   path. Read backend traceback. Fix at the boundary.
4. **SECOND FIX: graceful-degrade on roster failure** — pass
   `skipErrorToast: true` and inline a retry pill instead of toasting.
5. **THIRD FIX: channel-deletion cleanup** — unlink Discord side in
   `DELETE /api/channels/{id}` handler.
6. **FOURTH: re-verify token connect end-to-end via Playwright** with
   the real Discord token. Watch backend log + browser network
   simultaneously. Confirm 200 + status update + no toast spam.
7. **THEN** resume redesign sweep — channel sidebar, user roster,
   message hover actions, modal polish, sonner left-bar color coding,
   admin Users/Audit/Stats/Invites/Ghosts tab card-ification.
8. Take fresh screenshots: Landing, Login, Chat (with mirror messages
   visible), Admin Discord Mirror tab. Visual gut-check against the
   reference vibes; if it doesn't read like a polished modern chat
   product, iterate before declaring done.
