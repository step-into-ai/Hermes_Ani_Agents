# Hermes_Ani_Agents

<p align="center">
  <img src="docs/assets/hermes-ani-agents-chopper-preview.png" alt="Hermes_Ani_Agents preview with bundled Chopper demo character" width="100%" />
</p>

<p align="center">
  <strong>Animated local characters for your Hermes Agent and OpenClaw sessions.</strong><br />
  A small React/Express dashboard that turns real local agent activity into status-driven character animations.
</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-f2b96a" />
  <img alt="Node.js" src="https://img.shields.io/badge/node-18%2B-92e6a7" />
  <img alt="Local first" src="https://img.shields.io/badge/local--first-yes-9bbcff" />
  <img alt="Demo character included" src="https://img.shields.io/badge/demo%20character-included-f4a3b8" />
</p>

## What is this?

Hermes_Ani_Agents is a local animated agent office for:

- [Hermes Agent](https://hermes-agent.nousresearch.com/docs) profiles
- optional OpenClaw agents
- local session history and transcript previews
- status-driven character animations

It watches local session files and gateway/runtime logs, then renders your agents as animated characters in a compact office UI.

The default local demo cast is:

- **Lysop** — system / Pi / inventory style agent
- **Zorro** — review / sport / watcher style agent
- **Chopper / Olymp Main** — bundled demo character and default main-agent slot

A fresh clone works even if you do not have those exact profiles. The app discovers whatever Hermes/OpenClaw data exists locally, shows placeholders for missing media, and ships with a ready-to-run **Chopper** animation set so the UI immediately feels alive.

## Highlights

- **Animated agent lobby** — cards switch between idle, thinking, working and error states.
- **Working Room** — focused session list plus transcript/detail view.
- **Archive** — searchable local session history.
- **Live-ish status** — combines session-file freshness with gateway log evidence.
- **OpenClaw bridge** — optional and allowlisted, so it does not scan everything by accident.
- **Private asset overrides** — keep personal/fan-art assets outside Git while still shipping a public demo.
- **Safe backend boundary** — React never reads your filesystem directly; Express sanitizes paths and proxies only allowed files.

## Quick start

```bash
npm install
npm run dev
```

Open:

- Web: <http://127.0.0.1:5732>
- API: <http://127.0.0.1:5733>

Production-style local run:

```bash
npm run build
npm start
```

## Give it to your agent

After cloning the repo, you can ask your local Hermes/OpenClaw agent something like:

```text
Install this project, connect it to my Hermes profiles, then help me add one animation set per agent.
```

The project is intentionally simple:

```bash
git clone <repo-url>
cd Hermes_Ani_Agents
npm install
npm run dev
```

If your Hermes install uses the normal `~/.hermes` layout, that is usually enough.

## Connecting Hermes

By default the app scans:

- `$HERMES_HOME` when set
- `~/.hermes`
- `~/.hermes/profiles/<profile>` directories

For most users:

```bash
npm run dev
```

If your Hermes homes live elsewhere:

```bash
HERMES_ANI_PROFILE_ROOTS=/path/to/.hermes,/another/.hermes npm run dev
```

## Connecting OpenClaw

OpenClaw discovery is intentionally narrow. Allowlist the agents you want to expose:

```bash
OPENCLAW_HOME=/home/you/.openclaw \
HERMES_ANI_OPENCLAW_AGENTS=ted \
npm run dev
```

## Included demo character: Chopper

The repository includes one public demo animation set:

```text
public/assets/agents/sunny-chopper/
  idle-ui.webm       idle-poster.png
  thinking-ui.webm   thinking-poster.png
  working-ui.webm    working-poster.png
  error-ui.webm      error-poster.png
  asset-manifest.json
  ASSET_LICENSE.md
```

Those files are bundled so a fresh install immediately shows an animated character without any private asset setup.

State mapping:

- `idle` — agent is resting / no recent activity
- `thinking` — waiting or processing context
- `working` — active/in-flight work
- `error` — parse/read/runtime issue fallback

## Adding your own characters

For additional characters, or to override the bundled demo, place files in the private asset root:

```text
~/.hermes/private-assets/hermes-ani-agents/public/assets/agents/
  sunny-lysop/
    idle-ui.webm
    thinking-ui.webm
    working-ui.webm
    error-ui.webm
    idle-poster.png
    thinking-poster.png
    working-poster.png
    error-poster.png
  sunny-zorro/
    ...
  sunny-chopper/
    ...
```

Private files are checked before bundled public assets, so you can replace any character without editing code.

You can also choose a different private root:

```bash
HERMES_ANI_PRIVATE_ASSETS_ROOT=/path/to/private-assets/hermes-ani-agents/public/assets npm run dev
```

Recommended asset format:

- transparent VP9 WebM for animation: `<state>-ui.webm`
- transparent PNG poster fallback: `<state>-poster.png`
- square-ish source around 544×544 works well

## Configuration

Copy the example env file if you need custom paths or ports:

```bash
cp .env.example .env
```

Common variables:

```text
HERMES_ANI_API_PORT=5733
HERMES_ANI_API_HOST=127.0.0.1
HERMES_ANI_WEB_HOST=127.0.0.1
HERMES_ANI_STATUS_POLL_MS=1000
HERMES_ANI_ACTIVE_MS=8000
HERMES_ANI_GATEWAY_BUSY_MS=7200000
HERMES_ANI_WAITING_MS=600000
HERMES_ANI_PROFILE_ROOTS=/path/to/.hermes,/another/.hermes
HERMES_ANI_OPENCLAW_AGENTS=ted
HERMES_ANI_PRIVATE_ASSETS_ROOT=/path/to/private-assets/hermes-ani-agents/public/assets
HERMES_ANI_ALLOWED_HOSTS=example.local,example.ts.net
```

Legacy `HERMES_ROOM_*` variables are still accepted for compatibility.

## API

- `GET /api/health` — backend health, watcher count and current time
- `GET /api/profiles` — discovered profiles with session counts and current status
- `GET /api/profile-statuses` — lightweight live status endpoint for low-latency animation changes
- `GET /api/sessions?profile=<id>&q=<query>` — normalized session summaries
- `GET /api/sessions/:profileId/:sessionId` — transcript detail
- `GET /api/events` — SSE events (`sessions_changed`, `profile_status_changed`, `watch_error`)
- `GET /api/private-assets/...` — read-only media proxy with path traversal checks

## Status model

Hermes_Ani_Agents does not pretend to have true token-streaming visibility. It shows bounded runtime evidence:

- `active` / working — gateway accepted an inbound message without a newer response marker, or a session file is very fresh
- `waiting` / thinking — the latest visible session message is from the user and still inside `HERMES_ANI_WAITING_MS`
- `idle` / resting — no recent evidence of work
- `error` — session parsing/read error

## Security note

Hermes_Ani_Agents is designed as a **local dashboard**.

Keep the API bound to `127.0.0.1` unless you are on a trusted private network or put authentication in front of it. Session endpoints expose local transcript summaries/details, so do not publish the API directly to the internet.

The private asset endpoint only serves allowlisted media extensions and checks normalized real paths before reading files.

## Open-source publishing checklist

Before publishing:

1. Check `git status --ignored` and confirm only intended files are tracked.
2. Keep `.env`, logs, `dist/`, `node_modules/` and non-redistributable/private character assets out of Git.
3. The bundled `public/assets/agents/sunny-chopper/` demo set is intentionally included.
4. Only add more character assets when you have redistribution rights.
5. Run:

```bash
npm run check
npm audit --omit=dev
npm pack --dry-run
```

Initial publish from an existing GitHub repo:

```bash
git add .
git commit -m "Initial open source release"
git remote add origin git@github.com:<user>/<repo>.git
git push -u origin main
```

## License

MIT for the application code.

The bundled `sunny-chopper` folder is the public demo asset set for this repository and includes its own notice in `public/assets/agents/sunny-chopper/ASSET_LICENSE.md`. Other character/media assets may have separate rights and are not automatically covered unless explicitly stated.
