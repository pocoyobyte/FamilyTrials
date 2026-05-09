# Discord Ghost Mirror Admin Panel — PRD

## Original Problem Statement (verbatim, condensed)
Admin saves ONE Discord user token (selfbot). The app connects to Discord as that user via `discord.py-self`, lets the admin pick a guild + channels, imports server members as "ghost users" (display-only clones with avatar/name/bio/status), then mirrors live messages from those channels into a web UI where each Discord author is shown as their ghost (or under an editable nickname). Read-only — never sends messages back.

This is a private POC. Owner accepts ToS risk.

## Architecture
- **Backend**: FastAPI + Motor + `discord.py-self` 2.1.0
  - `/api` prefix everywhere; OpenAPI at `/api/openapi.json`
  - Single-admin JWT auth (bcrypt + PyJWT HS256), 12h tokens
  - Discord token encrypted at rest with Fernet
  - Discord client runs as background asyncio task with `chunk_guilds_at_startup=True`
  - Mongo unique indexes: `ghosts.discord_user_id`, `channel_subs.channel_id`, `messages.discord_message_id`
  - Lifespan: seeds admin, bootstraps keys, ensures indexes, loads subscription cache, auto-reconnects Discord if token exists
  - Real-time: in-memory ConnectionManager singleton fans Discord events out to connected admin WebSockets at `/api/ws` (JWT via `?token=` query)
- **Frontend**: React 19 + react-router-dom 7 + Tailwind + lucide-react + axios
  - Dark terminal-style UI (Zinc 950 + Emerald accent, JetBrains Mono headings, IBM Plex Sans body)
  - JWT in `localStorage`; axios interceptors auto-attach + auto-redirect on 401
  - WebSocket hook with auto-reconnect

## Mongo Collections
- `admins`: { username, hashed_password }
- `discord_token`: singleton { encrypted_token, last_set_at }
- `ghosts`: { id, discord_user_id (unique), username, display_name, nickname_override, avatar_url, bio, last_status, source_guild_id, imported_at, auto_created }
- `channel_subs`: { id, guild_id, channel_id (unique), channel_name, guild_name, active, created_at }
- `messages`: { id, discord_message_id (unique), channel_id (idx), guild_id, ghost_id, discord_user_id, content, attachments, created_at, edited_at, deleted, raw_mentions }
- `settings`: { _id: "global", auto_create_ghosts }

## User Personas
- **Admin / Operator** (single user)

## Implemented (Phase 0 + Phase 1, 2026-02-09)

### Phase 0 ✅
- Auth: `/api/auth/{login,me}`
- Token: `/api/discord/token` (POST/GET/DELETE) with Fernet encryption + Discord login validation
- Read-only Discord browse: `/api/discord/guilds`, `/guilds/{id}/channels`, `/guilds/{id}/members`, `/users/{id}`
- Lifespan auto-reconnect on restart
- Frontend: Login, Token, Guilds, Guild Detail
- 29/29 backend tests passing
- Live verified by owner (4/4 manual checks)

### Phase 1 ✅
- **Ghost roster**: `POST /api/ghosts/import`, `GET /api/ghosts` (search, paginate, guild_id filter), `GET/PATCH/DELETE /api/ghosts/{id}`, `POST /api/ghosts/clear`
- **Channel subscriptions**: `POST/GET /api/subscriptions`, `DELETE /api/subscriptions/{id}` — refreshes in-memory cache + broadcasts `subscription_change` event
- **Messages**: `GET /api/messages?channel_id=&limit=&before=` (joined with ghost), `POST /api/messages/backfill` (uses same ghost resolution as live)
- **Settings**: `GET/PATCH /api/settings` with `auto_create_ghosts` toggle
- **Live mirroring**: Discord gateway events `on_message`, `on_message_edit`, `on_message_delete` → ghost resolution → Mongo persistence → WebSocket fan-out
- **Ghost auto-create**: when `auto_create_ghosts=true` and message author has no ghost, creates one and broadcasts `ghost_upsert`. When `false`, message is dropped.
- **WebSocket** `/api/ws?token=<jwt>`: hello + subscriptions on connect, ping/pong keepalive, broadcasts `message_create`, `message_update`, `message_delete`, `ghost_upsert`, `subscription_change`
- **Content sanitization**: custom emoji `<a?:name:id>` → `:name:`; stickers ignored; standard unicode passthrough
- **Attachments**: stored as Discord CDN URLs with content_type, rendered inline as `<img>`/`<video>` or download link
- **Frontend**: Ghosts (import + inline-edit nickname + delete + clear), Channels (subscribe/unsubscribe + active subs panel), Live (tabs per sub + WS-driven message stream + backfill button + auto-scroll), Settings (auto-create toggle)
- **Indexes** auto-created on lifespan startup
- **38/38 backend tests passing** (Phase 1 suite + WebSocket auth + broadcast verification + restart resilience)

## Out of scope (deferred / never)
- Sending messages back to Discord (NEVER — read-only)
- Reactions, threads, voice, DMs
- Multi-admin / RBAC
- Custom emoji image rendering, stickers
- Mobile app

## Phase 2 Backlog (P1 — quality-of-life)
- [ ] Bio fetch on-demand caching (24h TTL) wired in UI
- [ ] Member pagination for guilds with >1000 members
- [ ] Message search / filter / export
- [ ] WebSocket presence/typing events
- [ ] Bulk ghost import (multi-guild parallel)

## Known Cosmetic Issues
- Benign passlib/bcrypt `__about__` warning on every startup. No functional impact.
- PyNaCl voice warning — expected, voice not used.

## Next Tasks (recommended order)
1. **Owner reconnect Discord token + verify Phase 1 live**: ghost import → subscribe → live message → edit → delete → ghost rename → auto-create OFF behaviour.
2. Begin Phase 2 backlog if desired, otherwise treat as feature-complete for the POC.
