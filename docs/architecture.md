# ShiftDesk AI — Architecture & A2A Hand-Off Design

**Author:** Team Ctrl Alt Elite (Nagarajan R, Dhayananth G B, Basil Ahamed S)

## Overview

ShiftDesk AI separates frontline intent resolution from specialist escalation across two distinct agent classes coordinated by a deterministic `Orchestrator`:

1. **`FrontAgent` (`server/agents/frontAgent.ts`)** — Handles routine inquiries (booking status lookups, inventory checks, and initial ticket logging) using `TEXT_MODEL` / `LIVE_MODEL` (`Zephyr` voice) with function-calling tools backed by SQLite, replying in whatever language and script the caller uses.
2. **`Orchestrator` (`server/orchestrator.ts`)** — Owns the single `ConversationContext` object (`server/context.ts`) and evaluates each caller utterance via a deterministic, inspectable sentiment and complexity scorer (`server/sentiment.ts`) outside the tool-calling model.
3. **`EscalationAgent` (`server/agents/escalationAgent.ts`)** — Activated the instant sentiment crosses the escalation threshold (`-0.50`) or explicit repeat-contact escalation signals fire. Inherits the **entire `ConversationContext` by reference** (full turn history, customer name, detected language, and prior SQLite tool results) and opens directly with context awareness—never asking the caller to repeat themselves.

## Live Voice Loop (`server/voiceSession.ts`)

```
Browser (16kHz PCM Mic + Typed Input -> Live WS / 24kHz Playback)
   │  WebSocket /ws/voice/:sessionId (REST /turn fallback if WS unavailable)
   ▼
Express WebSocket Bridge (server/voiceSession.ts)
   ├─► Gemini Live API (LIVE_MODEL, one-time minimal-config retry on first-turn INVALID_ARGUMENT)
   │      ├─ inputAudioTranscription -> ctx.detectedLanguage (12 languages)
   │      ├─ native barge-in (serverContent.interrupted -> flush output queue)
   │      └─ toolCall -> SQLite Grounding (bookings, inventory, tickets)
   └─► Pre-response Sentiment & Complexity Gate (evaluatePreResponseEscalation)
          └─ threshold <= -0.50 -> discard FrontAgent reply/ticket, send { type: "interrupted" },
             sidecar { escalated: true } + Live A2A hand-off to EscalationAgent (Charon)
```

## Resilience & Timeouts (`server/agentRunner.ts`)

Every REST `generateContent` attempt runs under a hard 20s `AbortSignal` / `Promise.race` timeout, retries transient `429`/`500`/`503`/timeout failures with exponential backoff (`500ms`, `1500ms`, `3500ms` + jitter), falls back once to `TEXT_FALLBACK_MODEL`, enforces a 45s per-turn cap, and rolls back `ctx.turns`, `ctx.sentimentHistory`, and premature `ctx.escalated` state on error.

## SQLite Grounding (`server/db.ts`)

All operational facts trace directly to parameterized queries against `data/shiftdesk.db` (`bookings`, `inventory`, `tickets`), supporting callers across 12 languages (`en`, `ta`, `hi`, `mr`, `te`, `kn`, `ml`, `bn`, `gu`, `pa`, `or`, `ur`).
