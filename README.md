# Meet — AI-native video conferencing

Premium conferencing platform with an AI layer: AI co-host for massive meetings, multi-layer AI hiring funnel with anti-cheat, education mode, and meeting-time governance. Full plan: `docs/plan.md`.

## Structure

```
apps/
  backend/   NestJS modular monolith (auth, meetings, chat, ai, interviews, integrity)
  web/       React + Vite + LiveKit components
docs/        Plan and architecture docs
```

## Prerequisites

- Node.js ≥ 20
- LiveKit server — easiest for local dev:
  ```sh
  # macOS
  brew install livekit
  livekit-server --dev
  ```
  `--dev` mode uses API key `devkey` / secret `secret` on `ws://localhost:7880` — matching `.env.example`.
  (Alternative: create a free project at https://cloud.livekit.io and use its credentials.)

## Run

```sh
npm install
cp .env.example apps/backend/.env
npm run dev          # starts backend :3001 + web :5173
```

Open http://localhost:5173 in two browser tabs, create a meeting in one, join with the room code in the other. Allow camera/mic.

## Scripts

- `npm run dev` — backend + web with hot reload
- `npm run build` — production builds
- `npm run typecheck` — TS checks across workspaces

## Features (Phase 1)

- Multi-party video/audio, screen share, custom room UI
- **Chat**: persistent, edit/delete own messages, host moderation delete, reply-to, history for late joiners
- **Host controls**: server-enforced mute (revokes publish permission), remove participant
- **Waiting room**: on by default; guests wait until admitted (People panel → Admit/Deny; toggleable)
- **Live captions (CC)**: browser speech recognition per participant (Chrome/Safari; no API keys), broadcast to the room, finals persisted as the meeting transcript (`GET /api/captions/:room/transcript`) — this transcript store is what Phase 2 AI features read
- **Recording**: host-only start/stop via LiveKit egress — requires the egress worker:
  ```sh
  # optional; recording only. Requires Docker + Redis. See https://docs.livekit.io/home/self-hosting/egress/
  docker run --rm -e EGRESS_CONFIG_FILE=/egress.yaml -v $(pwd)/egress.yaml:/egress.yaml livekit/egress
  ```
  Without it, the Record button returns a clear "not configured" message; everything else works.

## Roadmap (short)

- **Phase 0** ✅ — working multi-party call
- **Phase 1** ✅ — chat (delete/edit/reply), host controls, waiting room, captions/transcript, recording hooks
- **Phase 2** — AI co-host: live summary, Q&A auto-answer, question clustering
- **Phase 2.5** — agenda/time governance, real-time content safety
- **Phase 3+** — AI hiring funnel (profile intel → proctored OA → AI interview), integrity engine

See `docs/plan.md` for the full plan, architecture, and compliance notes.
