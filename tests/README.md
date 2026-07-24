# End-to-end tests

Black-box E2E suites that exercise the backend over its real HTTP + WebSocket
APIs, using a mock LLM (and mock GitHub/webhook servers) so no external keys or
network are needed. This is the regression suite for the whole platform.

## Run

```sh
npm test        # from repo root
```

The runner (`run-all.mjs`) builds the backend, boots it once with a test
environment, then runs every suite sequentially and prints a summary. Exit code
is non-zero if any assertion fails.

It does **not** require LiveKit — the suites never open real media rooms, only
the signaling/token/chat/AI/hiring APIs. LiveKit calls that would need a running
media server (e.g. host mute) aren't asserted here.

## Suites

| Suite | Covers |
|---|---|
| `chat-test` | Chat: send/edit/delete, host moderation, reply, history, permissions |
| `phase1-test` | Waiting room admission, live captions + transcript, recording 503 |
| `phase2-test` | AI co-host: summary, catch-me-up, Q&A grounding/dedupe/escalation |
| `phase25-test` | Meeting-time governance (agenda progress, recommendations) |
| `phase4a-test` | Contextual speech moderation + engagement analytics |
| `oa-test` | Online assessment: seeded order, scoring, templated feedback, integrity |
| `code-test` | Sandboxed coding round: scoring, fs/child_process blocked, timeout |
| `panel-test` | Funnel v2: resume + privacy wall, AI panel interview, fairness observer |
| `proctor-test` | Camera proctoring events → thresholds → weighted risk level |
| `audit-test` | Compliance/bias-audit export: metrics, anonymization, CSV |
| `notify-test` | Notification outbox: per-stage events, webhook delivery, feed |
| `console-test` | Recruiter accounts + multi-job console aggregation |
| `erasure-test` | GDPR/DPDP: data summary + erasure preserving anonymized audit |

Each suite is self-contained (starts/stops its own mock servers on ports
9997–9999) and can also be run alone: `node tests/panel-test.mjs` with the
backend already running on :5100.
