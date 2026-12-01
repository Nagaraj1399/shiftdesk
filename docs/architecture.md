# ShiftDesk AI — Architecture & A2A Hand-Off Design

**Author:** GenOS Team

## Overview

ShiftDesk AI separates frontline intent resolution from specialist escalation across two distinct agent classes coordinated by a deterministic `Orchestrator`:

1. **`FrontAgent` (`server/agents/frontAgent.ts`)** — Handles routine inquiries (booking status lookups, inventory checks, and initial ticket logging) using `gemini-4-hydrogen` / `gemini-3.8-live` (`Zephyr` voice) with function-calling tools backed by SQLite.
2. **`Orchestrator` (`server/orchestrator.ts`)** — Owns the single `ConversationContext` object (`server/context.ts`) and evaluates each caller utterance via a deterministic, inspectable sentiment and complexity scorer (`server/sentiment.ts`) outside the tool-calling model.
3. **`EscalationAgent` (`server/agents/escalationAgent.ts`)** — Activated the instant sentiment crosses the escalation threshold (`-0.50`) or explicit repeat-contact escalation signals fire. Inherits the **entire `ConversationContext` by reference** (full turn history, customer name, detected language, and prior SQLite tool results) and opens directly with context awareness—never asking the caller to repeat themselves.

## Live Voice Loop (`server/voiceSession.ts`)

```
Browser (16kHz PCM Mic + 24kHz Playback)
   │  WebSocket /ws/voice/:sessionId
   ▼
Express WebSocket Bridge (server/voiceSession.ts)
   ├─► Gemini Live API (gemini-3.8-live)
   │      ├─ inputAudioTranscription / outputAudioTranscription
   │      ├─ native barge-in (serverContent.interrupted -> flush output queue)
   │      └─ toolCall -> SQLite Grounding (bookings, inventory, tickets)
   └─► Orchestrator + Deterministic Sentiment Gate
          └─ threshold <= -0.50 -> sidecar { escalated: true } + Live A2A hand-off to EscalationAgent (Charon)
```

## SQLite Grounding (`server/db.ts`)

All operational facts trace directly to parameterized queries against `data/shiftdesk.db` (`bookings`, `inventory`, `tickets`) seeded with synthetic fixtures including English, Tamil, and Hindi customer rows.
