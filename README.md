# FamilyTrials / InviteChat

Private, invite-only realtime chat built with a FastAPI backend and React frontend.

The app is centered on a shared room experience with admin controls, member profiles,
mentions, notifications, and richer message interactions. It intentionally does not
add DMs or extra channel concepts beyond the existing shared-channel flow.

## Added In This Update

### Cleaner Minimal UI

- Refreshed the landing page with a sleeker full-screen dark hero.
- Redesigned login and invite redeem screens with tighter spacing, cleaner cards,
  and more modern form styling.
- Kept the interface minimal: no marketing-heavy layout, no extra navigation,
  and no noisy visual decoration.

### Chat Improvements

- Added message search from the chat header.
- Added unread badges in the channel switcher.
- Added copy-message and reply actions on message hover.
- Improved local asset URLs so uploaded media and avatars work correctly in
  local development and production-style deployments.
- Fixed the notification bell pulse so it tracks unread increments correctly.

### Message Replies

- Added Discord-style replies.
- Messages can reference another message with a compact quoted preview.
- The composer shows the message being replied to before sending.
- Clicking a reply preview scrolls back to the referenced message.

### Photos, GIFs, And Emoji

- Added image and GIF uploads for chat messages.
- Supports selecting files from the composer plus button.
- Supports pasting images into the composer.
- Supports drag-and-drop image upload onto the composer area.
- Renders uploaded images/GIFs inline in chat.
- Added a compact emoji picker in the composer.

### Backend Additions

- Added `/api/message-media` upload support.
- Added `/api/message-media/{media_id}` serving for uploaded chat media.
- Messages now support:
  - optional `attachment`
  - optional `reply_to_id`
  - hydrated `reply_to` preview data
- Added message search endpoint:
  - `/api/channels/{channel_id}/messages/search`
- Added an in-memory MongoDB fallback for local development when `MONGO_URL`
  is not set.
- Made auth cookie security configurable so local HTTP development works.

## Local Development

### Frontend

```bash
cd frontend
corepack yarn install
corepack yarn start
```

The frontend runs at:

```text
http://localhost:3000
```

### Backend

```bash
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.server:app --host 0.0.0.0 --port 8000
```

The backend runs at:

```text
http://localhost:8000
```

If `backend/.env` does not define `MONGO_URL`, the backend uses an in-memory
MongoDB-compatible store for local development. This is convenient for testing,
but data resets when the backend restarts.

For persistent data, create `backend/.env` with values like:

```env
MONGO_URL=mongodb://localhost:27017
DB_NAME=familytrials
JWT_SECRET=change-this-secret
COOKIE_SECURE=false
```

Use `COOKIE_SECURE=false` for local HTTP development. Use secure cookies in a
real HTTPS deployment.

## Seed Admin

On startup, the backend seeds the default admin:

```text
Username: Hero
Password: wppq2001..
```

## Verification Used

The latest feature pass was checked with:

```bash
corepack yarn build
python -m py_compile backend/server.py
corepack yarn test --watchAll=false --passWithNoTests
```

Additional local API smoke testing covered admin login, channel fetch, image
upload, media message creation, reply message creation, and media fetch.
