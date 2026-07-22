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

## Features

**Core conferencing (Phase 1)**
- Multi-party video/audio, screen share, custom room UI, adaptive streaming (simulcast/dynacast) for lossy networks
- **Chat**: persistent, edit/delete own messages, host moderation delete, reply-to, history for late joiners
- **Host controls**: server-enforced mute (revokes publish permission), remove participant
- **Waiting room**: on by default; guests wait until admitted (People panel → Admit/Deny; toggleable)
- **Live captions (CC)**: browser speech recognition per participant (Chrome/Safari; no API keys), finals persisted as the meeting transcript — the store all AI features read
- **Recording**: host start/stop via LiveKit egress (needs the egress worker container; clean "not configured" message without it)

**AI co-host (Phase 2 / 2.5)** — set `AI_PROVIDER` + `AI_API_KEY` in `apps/backend/.env` (anthropic / openai / gemini)
- **Summarize meeting** and **Catch me up** (since you joined) — grounded strictly in the transcript
- **Q&A at scale**: AI answers transcript-grounded questions instantly with a confidence gate, clusters duplicate questions (×N), escalates the rest to the host; questions are never lost
- **Meeting-time governance**: optional topic/agenda/duration at creation; host-only elapsed/planned chip; "Check agenda progress" → per-item status, off-topic detection, wrap-up/extend/refocus recommendation (AI recommends, host decides)
- **Speech content safety, two tiers**: profanity/threat tripwire, then LLM context confirmation (clinical/educational usage is NOT flagged — any language); strike-based server mute, private warning first, always host-reversible
- **Engagement analytics** (interaction-based, no camera surveillance): per-participant minutes/speaking/chat/questions + composite score; post-meeting report with decisions, action items, and an honest decision-content efficiency estimate

**AI hiring funnel** — `/jobs/new` (end-to-end pipeline)
- **Layer 1 — Profile intelligence**: candidates apply with self-declared profile links (GitHub, LinkedIn, LeetCode, Codeforces, portfolio, …) plus an explicit consent checkbox — no account scraping. GitHub public data is fetched and *verified*; other platforms are recorded as declared-unverified and become probe topics for later layers. AI produces a fit score, verified signals, and gaps
- **Layer 2 — Online assessment** (`/assessments/new`, or auto-created from the JD): timed, server-enforced deadline, per-attempt shuffled question order (kills answer sharing), MCQ auto-scored + short answers AI-graded, tab/blur/paste integrity flags, ranked recruiter results
- **Layer 3 — AI interview** (below), created per-candidate from the dashboard
- **Recruiter dashboard**: applications ranked by fit, one-click invite to OA / AI interview / advance / reject, full per-candidate audit history
- **Instant, template-governed rejections**: candidates see the outcome and a stage-appropriate reason on their status page immediately (no AI free-text, explicit appeal path, human-review flag on everything). Candidate status links double as invite delivery until email hooks land

**AI interviews (Phase 3, v1)** — `/interviews/new`
- Recruiter sets role/JD/rubric/questions (or AI generates questions from the JD; same set per role for fairness)
- Candidate link: AI asks via TTS + on-screen, voice or typed answers, adaptive follow-up probes
- Integrity v1 (disclosed to candidate): tab/focus/paste beacons, thinking-time, flatline-timing detection — flags are review signals, never auto-reject
- Rubric scoring with quoted evidence + advance/borderline/reject recommendation (`humanDecisionRequired` on every report); candidate receives instant constructive feedback

## Status

- **Phase 0** ✅ multi-party call · **Phase 1** ✅ core + chat + waiting room + captions · **Phase 2** ✅ AI co-host · **Phase 2.5** ✅ governance + speech safety (incl. contextual tier) · **Phase 3** ✅ interview engine v1 · **Analytics** ✅ · **Hiring funnel Layers 1–3** ✅ (profile intel + OA + interview, wired end-to-end) · **Quality preset** ✅ (1080p, 48kbps audio, noise suppression)

**Remaining (per docs/plan.md):**
- Phase 4 — interview hardening: face/gaze/multiple-face detection (MediaPipe), typing biometrics, live coding round + execution sandbox, secondary-device witness
- Video content safety: client-side NSFW frame classifier (blank track in seconds)
- Funnel: email delivery for invites/outcomes (status links carry this today)
- Server-side STT (Deepgram/Whisper): complete transcripts regardless of CC toggle; multiplies caption quality + moderation coverage
- Scale: HLS cascade for very large audiences, education/lecture mode UI, micro-quiz attention checks
- Platform: auth/SSO, Postgres swap, admin console, billing/metering, API/webhooks for parent-app merge, load testing
- Recording polish: egress docker-compose + recordings browser

**Parked (deliberately):**
- Real-time video super-resolution ("AI fixes bad networks") — not feasible in-browser; native-app phase
- In-browser AI noise suppression — feasible, queued behind server STT
- Personal/social calling mode — after professional launch

See `docs/plan.md` for the full plan, architecture, and compliance notes.
