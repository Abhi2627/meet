# Plan of Action: AI-Native Video Conferencing Platform

**Owner:** Abhay · **Mode:** Solo developer, flexible timeline · **Date:** July 2026
**Goal:** Build a Teams-class conferencing app with an AI layer that (1) co-hosts massive meetings, (2) runs a multi-layer AI hiring funnel with anti-cheat, (3) serves online education/streaming with per-student engagement insight, and (4) fixes everyday gaps in Zoom/Teams/Meet. Designed to later merge into the existing larger application.

**Positioning principles:**
- **Premium paid product** — AI compute costs are priced into tiers (per-seat + AI-usage metering), so features are designed for quality first, cost-optimized second (§6 cost notes still apply to protect margins).
- **AI assists, never replaces** — the intent is to remove drudgery and speed decisions; humans stay in charge of every consequential call (hiring, moderation appeals, grading).
- **Professional use first** (companies, hiring, education/lectures, streaming to large audiences); personal/social calling is a later phase reusing the same safety and chat rails.

---

## 1. What we're fixing (validated gaps)

**Everyday pain in Zoom/Teams/Meet (from current user reviews):**
- Teams: chaotic notifications, buried features, heavy RAM use, lag.
- Zoom: forced updates before meetings, laggy screen share, audio issues in multimedia share, complex room/calendar setup.
- Meet: weak customization, limited chat (no DMs), restricted recording on free plans.
- All three: outages with no graceful degradation; a single host can't manage thousands of attendees; chat lacks basics like per-message delete/edit everywhere; Q&A doesn't scale.

**Interview integrity crisis:** candidate cheating with AI copilots (Cluely, Interview Coder, GPU-overlay tools invisible to screen capture) roughly doubled during 2025 and keeps rising. Detection is an arms race; the strongest defense is a *conversational AI interviewer that probes reasoning in real time* — something a copilot can't fake — combined with multi-signal proctoring.

**Our positioning:** not "Zoom plus features" but an AI-native platform where the AI acts before a human needs to — answering routine questions, moderating, escalating only what needs judgment.

---

## 2. Product pillars & feature set

### Pillar A — Core conferencing (the foundation everything sits on)
- 1:1 and group video/audio calls, screen share (with per-app share and system audio), meeting scheduling and links, waiting room, host controls, recording, live captions, virtual backgrounds.
- **Chat done right:** delete/edit own messages, host delete-any, reply threads, reactions, pinned messages, file share, persistent chat after meeting ends, message search.
- **Resilience:** adaptive bitrate (simulcast/SVC), auto-reconnect with state restore, audio-only fallback on weak networks, graceful degradation instead of hard failure.
- **Quality on bad networks, layered honestly:** (1) adaptive streaming + packet-loss concealment so degradation is gradual, not a freeze (done, Phase 1); (2) server-persisted transcript means dropped participants never lose context — "catch me up" replays what the network ate (Phase 2); (3) AI enhancement: in-browser noise suppression (Krisp/RNNoise-class) is feasible and planned; real-time video super-resolution requires GPU-native clients — deferred to the native-app phase, not promised for web.
- Cross-device: responsive web app first (works on any device with a browser), packaged later as desktop (Electron/Tauri) and mobile (React Native) reusing the same core.

### Pillar B — AI co-host for large meetings (scale one host to lakhs)
- **AI Q&A agent:** attendees ask in a Q&A panel; AI answers routine/simple questions instantly from meeting context + host-provided knowledge base (RAG). Only unanswered/novel questions escalate to the host, de-duplicated and ranked.
- **Question clustering:** 5,000 people asking "when is the deadline?" becomes one card with a count.
- **Participation & engagement monitoring:** per-attendee engagement signals (speaking time, chat activity, reactions, poll responses, attention heuristics), live engagement dashboard for the host, and a post-meeting participation report. *Camera-based attention tracking is opt-in and disclosed — see §6.*
- **AI moderation:** spam/abuse filtering in chat, auto-mute noise, raise-hand queue management, breakout room auto-assignment.
- **Live meeting intelligence:** running summary, action items, decisions log, instant "catch me up" for late joiners, multilingual live translation of captions and chat.
- **Smart meeting-time governance (anti-meeting-bloat):** the host sets prerequisites when scheduling — topic/agenda, expected outcomes, planned duration. During the call the AI tracks discussion against the agenda: shows a host-only progress/time widget, nudges when the conversation drifts off-topic or an item is resolved ("Item 2 done — 3 remain, 12 min left"), and *suggests* extending or shortening based on whether valuable discussion is still happening (detected from transcript novelty vs. repetition). Time control stays visible to the host only; AI recommends, host clicks. Post-meeting: "this 60-min meeting had 14 min of decision content" report to change behavior over time.
- **Real-time content safety:** every published video track passes a lightweight client-side NSFW/violence frame classifier (sampled frames, on-device — no extra bandwidth); on detection the track is blanked for all viewers within ~1–2 seconds and the host is alerted. Audio pipeline runs streaming abuse/profanity detection on the live transcript; abusive speakers are auto-muted with an appeal path. Same rails cover screen share. False-positive handling: blank first (cheap to undo), human host confirms block/unblock — never silent permanent bans by AI alone.

### Pillar B2 — Education & streaming mode (lectures, webinars, courses)
- **Lecture room type:** professor host, student attendees, integrates the AI Q&A/doubt-answering from Pillar B — students ask doubts anytime; AI answers routine ones instantly from lecture transcript + uploaded course material, escalates conceptual ones to the professor, clusters duplicates ("18 students are stuck on step 3").
- **Per-student engagement analytics:** professors see every student, not just toppers — per-student signals (question activity, poll/quiz responses, chat participation, presence/attention heuristics) in a live dashboard plus per-student trend reports across the semester ("mentally present" tracking). Includes AI-generated micro-quizzes dropped into the lecture as active attention checks — a stronger and fairer signal than camera-watching alone.
- **Consent & minors caveat (important):** attention monitoring in education is the product's most privacy-sensitive feature. It must be disclosed to students up front, institution-controlled, and where students are minors, guardian-consented (GDPR/DPDP/FERPA exposure). Prefer interaction-based signals (quizzes, polls, Q&A) as the primary measure and camera-based attention as an institution-level opt-in — this also avoids penalizing students with weak cameras/bandwidth.
- **Streaming out:** one-click RTMP/HLS broadcast (YouTube-style reach) while keeping Q&A/chat/attendance inside our platform.

### Pillar C — Multi-layer AI hiring funnel + integrity engine
For roles with thousands of applicants, the funnel runs three AI layers before any human spends time, and every layer gives candidates fast, reasoned feedback:

- **Layer 1 — Profile intelligence:** parse the resume *and* verify it against real work — GitHub (actual code, commit history, project depth, not just repo counts), LinkedIn, portfolios, publications. Output: evidence-backed fit score against the role rubric, with claims-vs-evidence gaps flagged ("resume says Kubernetes; no trace in public work — probe in OA/interview").
- **Layer 2 — Live AI-proctored online assessment (OA):** conducted live on-platform (not take-home), with the Pillar-C integrity engine active; question sets seeded per-candidate to kill answer-sharing.
- **Layer 3 — AI interview** (detailed below), adaptive and probing, informed by Layers 1–2 (it asks about *their* actual projects and *their* OA solutions — which is also strong anti-cheat, since a copilot doesn't know their GitHub history).
- **Output to humans:** ranked shortlist with per-candidate evidence dossiers (scores, transcript excerpts, code, integrity flags). Humans conduct final rounds and make every decision — AI compresses 3,000 applicants to a defensible top-N, it doesn't hire.
- **Instant rejection with reasons (day-one feature):** candidates rejected at any AI layer get a notification within hours, not months, stating which stage and why in constructive terms ("OA: 2/5 on data-structures section; strong on SQL"), plus how to appeal to a human reviewer. This is the industry's biggest candidate-experience failure and also aligns with EU AI Act transparency expectations — but rejection texts must be template-governed and logged (see §6) so an AI never free-texts something legally careless.
- **Fairness by design:** identical rubric and question difficulty bands per role, demographic-blind scoring inputs where lawful, full decision logs per candidate — this is what makes the process *provably* fair, which is a selling point, not overhead.

**The AI interview room itself:**
- **AI-conducted interviews:** company defines role, rubric, and question bank (or AI generates from the JD). AI conducts a structured adaptive interview — asks, listens, probes follow-ups based on answers, adjusts difficulty. Supports behavioral, system-design, and live-coding rounds (built-in collaborative code editor with execution sandbox).
- **Anti-cheat, multi-signal:** secondary-device/phone-as-witness option, gaze and head-pose analysis, multiple-face/voice detection, lip-sync vs. audio mismatch, tab/window-switch and screen-capture detection, response-timing analysis (flatline timing = copilot), typing-pattern biometrics in coding rounds, and — most robust — *dynamic probing*: the AI interrupts with "why did you choose that?" style follow-ups that scripted answers can't survive.
- **Scoring & report:** rubric-based structured scores with evidence (transcript excerpts, code diffs), integrity-risk score with flagged moments and timestamps, side-by-side candidate comparison for the role.
- **Human in the loop (non-negotiable):** AI *recommends*; a human makes the final hire/reject decision. This is a legal requirement in major markets, not just ethics — see §6.

### Pillar D — Things you didn't list but will be expected
Polls and quizzes, hand-raise, live streaming out (RTMP to YouTube), calendar integration, meeting templates, roles/permissions (org > host > co-host > presenter > attendee), attendance reports, dial-in fallback, accessibility (screen-reader support, caption styling, keyboard nav), dark mode, low-bandwidth mode, admin console with usage analytics, audit logs, SSO (for the enterprise merge later), and API/webhooks so the parent application can integrate cleanly.

---

## 3. Architecture

```
Clients (Web / Desktop / Mobile)
   │  WebRTC (media)          │ WebSocket (signaling, chat, events)
   ▼                          ▼
SFU media layer (LiveKit)   API Gateway → Backend services
   │                          ├─ Auth & orgs (JWT, SSO-ready)
   ▼                          ├─ Meetings & scheduling
Media pipelines               ├─ Chat (persistent, deletable)
 (recording, STT,             ├─ AI orchestrator ──► LLM APIs (Claude/GPT)
  translation)                ├─ Interview engine + code sandbox
                              ├─ Integrity/proctoring service (CV models)
                              └─ Analytics & reports
Data: Postgres (core) · Redis (presence, pub/sub) · S3-compatible (recordings) · vector DB (RAG)
```

**Key decisions:**
- **Don't build the SFU from scratch.** Use **LiveKit** (open source, self-hostable, SFU with simulcast/SVC, scales to very large sessions, first-class React/RN/Flutter SDKs, built-in agents framework for plugging AI participants into calls). This single choice saves ~6 months of media-engineering work and is the difference between shipping and not shipping solo. Alternative if you want lower level: mediasoup.
- **For lakhs of attendees:** interactive participants (say up to ~1–10k) on SFU; beyond that, cascade to HLS/LL-HLS broadcast for viewers with Q&A/chat as the interaction channel. This is how every webinar platform actually scales.
- **AI participants as first-class clients:** the AI co-host and AI interviewer join the room through the same media layer (LiveKit Agents), consuming audio (STT), producing speech (TTS), reading chat, publishing to the Q&A panel.
- **Proctoring runs client-side where possible** (face/gaze via MediaPipe in-browser) with only events/flags sent to the server — cheaper and more privacy-friendly than streaming video to CV servers.
- **Modular monolith first**, not microservices: one backend codebase with clean module boundaries (auth, meetings, chat, ai, interviews, integrity) so the later merge into the bigger app is a lift of modules, not a re-architecture.

**Stack (no constraints given, optimized for solo velocity):**

| Layer | Choice | Why |
|---|---|---|
| Frontend | React + TypeScript + Vite, Tailwind | Ecosystem, LiveKit components, merge-friendly |
| Mobile/desktop later | React Native / Tauri | Reuse logic |
| Backend | Node.js (NestJS) + TypeScript | One language everywhere, LiveKit server SDK |
| Media | LiveKit (self-host on k8s, or LiveKit Cloud to start) | See above |
| AI | Claude/GPT APIs via an abstraction layer; Whisper or Deepgram STT; ElevenLabs/Cartesia TTS | Swappable vendors |
| CV/proctoring | MediaPipe (client), lightweight server models only where needed | Cost, privacy |
| Data | Postgres + Redis + S3 + pgvector | Boring and reliable |
| Infra | Docker; single VM → k8s when needed; Cloudflare in front | Start cheap |

---

## 4. Phased roadmap (solo, all three pillars in parallel-ish)

Truly parallel tracks aren't possible solo, so the phases interleave the pillars — each phase ships a usable slice of all three.

**Phase 0 — Foundations (2–3 weeks)**
Repo, CI, auth, org/user model, LiveKit deployed, "hello world" 2-person call. *Exit: two browsers in a call.*

**Phase 1 — Solid core call (4–6 weeks)**
Group calls, screen share, chat with delete/edit/threads, host controls, waiting room, recording, live captions (STT pipeline — this same pipeline later feeds every AI feature). *Exit: you could run a real 20-person meeting on it.*

**Phase 2 — First AI slice (4–6 weeks)**
AI co-host joins as participant: live transcript → running summary, "catch me up," Q&A panel with AI auto-answer + escalation, question clustering. *Exit: a 200-person webinar where AI handles routine questions.*

**Phase 3 — Interview engine v1 (6–8 weeks)**
Interview room type, rubric/question-bank setup, AI conducts a structured behavioral interview (voice), transcript-based scoring report, basic integrity signals (tab-switch, multiple faces, timing analysis). *Exit: a company can run an AI-led screening round end-to-end.*

**Phase 4 — Integrity hardening + coding rounds (6–8 weeks)**
Collaborative code editor + execution sandbox, typing biometrics, gaze/lip-sync analysis, dynamic-probing follow-ups, integrity-risk report with flagged timestamps, human-review workflow. *Exit: technical interviews with meaningful anti-cheat.*

**Phase 2.5 — Meeting governance + content safety (2–3 weeks, rides on Phase 2 infra)**
Agenda prerequisites at scheduling, AI time-governance widget (uses the Phase 2 transcript pipeline), client-side NSFW frame classifier + audio abuse auto-mute. *Exit: off-topic nudges work; an inappropriate video track is blanked in under 2 seconds in testing.*

**Phase 3.5 — Hiring funnel Layers 1–2 (3–4 weeks, after Phase 3)**
GitHub/LinkedIn profile-intelligence pipeline, live proctored OA room, instant rejection-notification system with template-governed reasons and appeal path. *Exit: 100 applicants can be run through profile screen + OA and receive same-day outcomes.*

**Phase 5 — Scale + polish (ongoing)**
HLS cascade for very large audiences, education mode (lecture rooms, per-student dashboards, micro-quizzes), engagement reports, translation, polls/breakouts, admin console, SSO, billing/metering for premium tiers, API/webhooks for the parent-app merge, load testing (start at 1k simulated participants, then 10k).

**Phase 6 — Personal/social calling (post-professional launch)**
Friends-and-family calling reusing the same chat, safety, and moderation rails with lighter defaults.

**Rule for every phase:** end with a verification pass — load test, an end-to-end scripted demo, and a written gap list before moving on.

---

## 5. Real-world issues of Teams/Zoom/Meet → our answers

| Their problem | Our design answer |
|---|---|
| Notification chaos (Teams) | One inbox, AI-prioritized; per-meeting notification profiles |
| Forced updates pre-meeting (Zoom) | Web-first = always latest; native apps update silently in background |
| Feature bloat / buried settings | AI command bar ("share only this window", "mute everyone but panelists") executes settings by intent |
| Host overwhelmed at scale | Pillar B: AI Q&A, clustering, moderation |
| No chat delete / weak chat (Meet) | Full-featured persistent chat from day one |
| Outage fragility | Audio-only fallback, reconnect with state restore, regional failover |
| Interview cheating | Pillar C integrity engine + dynamic probing |
| RAM-heavy clients | Web-first with SVC; performance budget enforced in CI |
| Meetings that should be 10 min run 60 | Agenda prerequisites + AI time governance + decision-content reports |
| Candidates wait months for rejection | Instant, reasoned rejection notifications at every AI layer |
| 3,000 resumes, one recruiter | 3-layer AI funnel → ranked, evidence-backed shortlist |
| Professors only see toppers | Per-student engagement analytics + AI attention checks |
| Inappropriate content on live calls | Client-side frame/audio classifiers, track blanked in seconds |

---

## 6. Risks, compliance, and honest constraints

- **"Fully autonomous hiring with no human intervention" is illegal in key markets.** The EU AI Act classifies recruitment AI as high-risk (obligations for high-risk systems bite from Aug 2, 2026) and requires human oversight, documentation, and monitoring; fines reach €35M/7% of turnover. NYC Local Law 144 requires annual independent bias audits, public results, and advance candidate notice, with 2026 enforcement tightening; Illinois AIVIA requires consent for AI video-interview analysis. **Design consequence:** AI recommends + ranks with evidence; humans decide. Bias-audit hooks (score logging by demographic-neutral IDs, exportable audit data) built in from Phase 3, not bolted on.
- **Proctoring privacy:** camera-based attention/gaze analysis requires explicit disclosed consent; store flags/events, not raw analysis video, by default (GDPR/DPDP-friendly). Attention monitoring of regular meeting attendees should be aggregate and opt-in — per-person surveillance of employees is both a legal and reputational risk.
- **Anti-cheat is an arms race:** GPU-overlay tools defeat screen capture detection. Don't promise "cheat-proof"; promise layered risk-scoring plus probing-style interviews. Never auto-reject on integrity flags alone — flag for human review (false accusations are the biggest liability in this space).
- **LLM answering wrongly in front of 10,000 people:** AI Q&A answers only from host-approved knowledge + meeting transcript, shows its source, and says "escalated to host" when unsure. Confidence threshold, not vibes.
- **Solo-dev scope risk:** the single biggest threat. Mitigation is baked in: LiveKit instead of custom media, modular monolith, web-first, each phase independently shippable. If timeline pressure appears, Phase order is the priority order.
- **Cost:** premium pricing absorbs AI costs, but margins still need protecting: STT once per room (not per listener), cache Q&A answers, small models for classification / big models only for generation, client-side CV so video never streams to inference servers. Meter AI-heavy features (interviews, OA) per-use in pricing.
- **Rejection-reason liability:** instant reasoned rejections are the right product call, but free-text AI explanations are a lawsuit vector. Reasons come from a governed template library mapped to rubric line-items, every notification is logged, and an appeal-to-human path is mandatory.
- **Student monitoring ≠ surveillance:** lead with interaction-based signals (quizzes, Q&A, polls); make camera-based attention an institution-level, disclosed opt-in. Where minors are involved, guardian consent. Scraping GitHub/LinkedIn for hiring Layer 1 must respect platform ToS and candidate consent collected at application time.

---

## 7. Immediate next steps (this week)

1. Set up repo + NestJS backend + React frontend + LiveKit Cloud trial.
2. Ship the 2-browser call (Phase 0 exit).
3. Write the rubric schema for interviews early — it shapes the data model.
4. Decide LLM vendor abstraction (one interface, two providers) before any AI feature.

---

*Sources for market/regulatory claims: Capterra reviews of [Zoom](https://www.capterra.com/p/144037/Zoom-Video-Conferencing/reviews/) and [Teams comparison](https://www.capterra.com/compare/144037-168668/Zoom-Video-Conferencing-vs-Microsoft-Teams); [Pumble Meet vs Teams](https://pumble.com/blog/google-meet-vs-microsoft-teams/); [Fabric: state of interview cheating 2026](https://fabrichq.ai/blogs/state-of-cheating-in-interviews-in-2026-tools-trends-and-prevention); [Humanly anti-cheating protocol](https://www.humanly.io/blog/ai-interview-anti-cheating-protocol-2026); [HireHub: LL144 + EU AI Act guide](https://www.thehirehub.ai/blog/ai-hiring-compliance-in-2026-the-recruiter-s-guide-to-nyc-local-law-144-and-the-eu-ai-act); [NYC DCWP AEDT](https://www.nyc.gov/site/dca/about/automated-employment-decision-tools.page); [DLA Piper on 2026 LL144 enforcement](https://knowledge.dlapiper.com/dlapiperknowledge/globalemploymentlatestdevelopments/2026/New-York-Critical-audit-of-New-York-Citys-AI-hiring-law-signals-increased-risk-for-employers).*
