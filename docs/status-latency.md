# Hermes_Ani_Agents status latency

Session JSONL files are often written only after a response is finished. Hermes_Ani_Agents therefore uses two layers:

1. **Gateway log state** — profile-local `logs/gateway.log` is parsed for `gateway.run: inbound message:` and `gateway.run: response ready:` lines. If inbound is newer than response inside `HERMES_ANI_GATEWAY_BUSY_MS`, the profile is `active`.
2. **Session file state** — `sessions/*.jsonl` modification time and latest visible role provide recent/waiting/idle state. User-last sessions only stay `waiting` inside `HERMES_ANI_WAITING_MS` (default 10 minutes), so old unfinished chats do not look active forever.

The backend emits `profile_status_changed` SSE events and exposes `GET /api/profile-statuses`. The frontend also polls that endpoint every `HERMES_ANI_STATUS_POLL_MS` (default 1000ms) so animation changes even if `fs.watch()` misses a write.

Legacy `HERMES_ROOM_*` environment variables are still accepted.
