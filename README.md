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
- `npm test` — build + boot backend + run all E2E suites (no external keys needed; see `tests/`)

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

**AI hiring funnel (company-focused)** — `/recruiter` (account + multi-job console) or `/jobs/new` (single job)
- **Recruiter console**: create an org account, post jobs (each with an auto-generated AI assessment), and manage every job's applications from one place — per-job applicant counts and stage breakdowns, dashboard + apply links. Standalone jobs (no account) still work. This is the seam the platform-phase auth/SSO replaces after the merge
- **Apply with resume + links**: candidates upload a resume (PDF/txt, parsed in-memory) and paste profile links (GitHub, LinkedIn, LeetCode, HackerRank, Codeforces, …) behind an explicit consent checkbox — no account scraping
- **Privacy wall**: resume and links are analyzed *inside the platform* and never reach the company. Recruiters see scores, AI evaluations, and integrity flags only; contact details and links unlock only after a human advances the candidate. Resume text is never exposed
- **Layer 1 — Profile intelligence**: resume claims cross-checked against verified GitHub public data; unverifiable claims become probe topics for later layers; fit score ranks the dashboard
- **Layer 2 — Online assessment** (auto-created from the JD): timed, server-enforced deadline, per-attempt shuffled question order, MCQ auto-scored + short answers AI-graded + **live coding round** (in-browser editor, "Run tests" against hidden test cases, executed in a sandboxed subprocess — filesystem/child-process/addons denied via Node's permission model, hard timeout, heap cap; typing-burst detection flags paste-bombed code), integrity flags
- **Layer 3 — AI panel interview**: a panel of 3–5 AI interviewers (Technical, Problem solving, Behavioral, Role knowledge) takes turns asking — like a real panel; each panelist scores the full interview *independently*; ranking uses the aggregate. Follow-up probes by the asking panelist. **Camera proctoring**: in-browser face detection (FaceDetector API — video never leaves the device, only beacons) flags no-face, multiple faces, looking-away, and second-voice; combined with tab/paste/timing signals into a weighted **risk level** (clear/low/medium/high) on the recruiter report — review signals, never auto-reject
- **Full transparency to candidates**: immediately after the interview, candidates see their overall score, every panelist's score, strengths, and a concrete improvement plan. Rejections are instant with stage-appropriate templated reasons and an appeal path — never months of silence
- **Human rounds with an AI fairness observer**: final interviews run in platform meeting rooms; a disclosed AI observer reviews the transcript on BOTH sides — flagging interviewer bias (protected-characteristic questions, hostile conduct) and candidate unfair means. Fairness verdict attached to the application
- **Audit history** on every application: each stage change and decision logged (compliance/fairness)
- **Compliance / bias-audit export**: identity-free JSON + CSV export per job — funnel metrics (applied/advanced/rejected per stage, pass-through rates), fit-score distribution, and an anonymized per-application decision log — the artifacts an independent bias audit needs (EU AI Act Art. 14 human-oversight records; NYC Local Law 144 AEDT audit data). No protected-attribute data is ever collected
- **Notification outbox**: every funnel event (applied, OA/interview invited, advanced, rejected) is recorded durably and pushed through a delivery channel — an optional webhook (`NOTIFY_WEBHOOK_URL`, for the company's own email/ATS integration) plus a candidate-facing updates feed on the status page. Delivery is best-effort and logged; a failed webhook never loses the notification. Email/SMS are drop-in channels later
- **Candidate data rights (GDPR/DPDP)**: candidates see exactly what personal data is held and can erase it at any time from their status page. Erasure purges name, email, resume, and links (and notification bodies) to tombstones, while the *anonymized* decision record (application ref, fit score, stage history) is retained — reconciling the right to erasure with the audit-retention a bias audit legally requires

## Status

- **Phase 0** ✅ multi-party call · **Phase 1** ✅ core + chat + waiting room + captions · **Phase 2** ✅ AI co-host · **Phase 2.5** ✅ governance + speech safety (incl. contextual tier) · **Phase 3** ✅ AI panel interviews · **Analytics** ✅ · **Hiring funnel** ✅ (resume + privacy wall + 3 AI layers + human rounds w/ fairness observer) · **Quality preset** ✅ (1080p, 48kbps audio, noise suppression)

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
