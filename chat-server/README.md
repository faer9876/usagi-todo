# Usagi Chat Server

Self-hosted 1:1 chat backend for Usagi Todo (Supabase-compatible schema in `../chat/supabase/schema.sql`).

## Run

```bash
export USAGI_CHAT_SEED_PASSWORD='...'   # required once to create ybkim / yelin
export USAGI_CHAT_PORT=8787
node server.js
```

Do not commit passwords. Default listen: `0.0.0.0:8787`.

## API

- `POST /auth/login` `{ login_id, password }`
- `GET /me`, `POST /presence/heartbeat`
- `GET|POST /messages`, `POST /messages/read`
- `GET|POST /stickers` (multipart `file`)
- `GET /push/vapid-public-key`
- `POST /push/subscribe` `{ subscription, device }` — store Web Push endpoint for closed-app reminders
- `DELETE /push/subscribe` `{ endpoint }`
- `WS /ws?token=...` events: `message.new`, `presence.updated`, `sticker.new`

Reminder worker polls `user_todos` every 30s and sends Web Push when a remindAt is due.
