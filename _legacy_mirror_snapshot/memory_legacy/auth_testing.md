# Discord Ghost Mirror — Auth Testing

## Auth flow
1. POST `/api/auth/login` with JSON body `{ "username": "admin", "password": "admin123" }`.
2. Response: `{ "access_token": "<JWT>", "token_type": "bearer", "user": { "username": "admin" } }`.
3. Send `Authorization: Bearer <JWT>` on every protected endpoint.
4. JWT expiry: 12 hours (HS256). Secret stored in `/app/backend/.env` as `JWT_SECRET` (auto-generated on first boot).
5. Bad credentials → 401. Missing/invalid bearer on protected route → 401. Frontend will auto-redirect to `/login`.

## Curl recipe
```bash
API="$REACT_APP_BACKEND_URL/api"   # or http://localhost:8001/api locally

# 1. login
TOKEN=$(curl -s -X POST "$API/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin123"}' \
  | python3 -c "import sys,json;print(json.load(sys.stdin)['access_token'])")

# 2. /me
curl -s "$API/auth/me" -H "Authorization: Bearer $TOKEN"

# 3. discord token status (no token set yet)
curl -s "$API/discord/token/status" -H "Authorization: Bearer $TOKEN"

# 4. set the discord user token (validates against Discord first)
curl -s -X POST "$API/discord/token" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"token":"<REAL_DISCORD_USER_TOKEN>"}'

# 5. list guilds (requires connected)
curl -s "$API/discord/guilds" -H "Authorization: Bearer $TOKEN"

# 6. channels + members for a guild
curl -s "$API/discord/guilds/<guild_id>/channels" -H "Authorization: Bearer $TOKEN"
curl -s "$API/discord/guilds/<guild_id>/members?limit=100" -H "Authorization: Bearer $TOKEN"

# 7. fetch single user (with bio)
curl -s "$API/discord/users/<user_id>" -H "Authorization: Bearer $TOKEN"

# 8. clear discord token + disconnect
curl -s -X DELETE "$API/discord/token" -H "Authorization: Bearer $TOKEN"
```

## Error contracts
- Invalid Discord token on POST /api/discord/token  → **400** `{"detail":"Invalid Discord token: ..."}` (token NOT stored).
- Empty token / shorter than 10 chars on POST       → **422** (Pydantic validation).
- Calling /api/discord/* when not connected         → **503** `{"detail":"Discord client not connected"}`.
- Calling /api/discord/* with no/invalid bearer     → **401**.
- guild_id not in cache                             → **404** `{"detail":"guild not found"}`.

## Self-recovery
- On backend restart, if a stored encrypted token exists, the lifespan handler decrypts it and re-starts the gateway client in the background.
