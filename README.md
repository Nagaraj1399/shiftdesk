# ShiftDesk AI

**Real-Time Frontline Voice Agent with Gemini Live API & Context-Preserving A2A Specialist Hand-Off**

Built by **GenOS Team** · **MIT License**

**ShiftDesk AI** is a real-time frontline voice operations desk powered by the **Gemini Live API** (`gemini-3.8-live` by default) and a live **Agent2Agent (A2A) hand-off** between two separate agent classes (`FrontAgent` and `EscalationAgent`) coordinated behind an `Orchestrator`. Routine inquiries—booking lookups, inventory checks, and ticket creation—are resolved directly against a local SQLite database, while frustrated or complex calls seamlessly escalate to a specialist agent that inherits the **entire shared `ConversationContext` by reference** and never asks the caller to repeat themselves.

---

## Table of Contents

- [Tech Stack](#tech-stack)
- [Key Capabilities](#key-capabilities)
- [System Architecture](#system-architecture)
- [End-to-End Flows](#end-to-end-flows)
- [Evaluation & Resilience](#evaluation--resilience)
- [Known Limitations](#known-limitations)
- [How to Run](#how-to-run)
- [Environment Variables](#environment-variables)
- [Deploy to Cloud Run](#deploy-to-cloud-run)
- [Repository Layout](#repository-layout)
- [License](#license)

---

## Tech Stack

- **Language:** TypeScript (Node.js 22+ & React 19)
- **Backend & Real-Time Streaming:** Express 4, HTTP/WebSocket bridge (`ws`), deterministic sentiment gate (`server/sentiment.ts`), retry/fallback runner (`server/agentRunner.ts`)
- **Frontend:** React 19, Vite 8, Tailwind CSS v4, Motion (`motion/react`), Lucide icons, Web Audio API (`AudioWorklet` 16 kHz PCM capture + `ScriptProcessorNode` fallback, 24 kHz gapless `AudioBufferSourceNode` playback)
- **AI SDK & Models (`@google/genai`):**
  - **Gemini Live API** (`LIVE_MODEL`, default `gemini-3.8-live`) for bidirectional voice, native barge-in (`serverContent.interrupted`), input/output transcription, and live function calling (`session.sendToolResponse`)
  - **Gemini Text Reasoning & Tool Calling** (`TEXT_MODEL`, default `gemini-4-hydrogen`, with single-shot fallback to `TEXT_FALLBACK_MODEL`, default `gemini-3.1-flash-lite`)
  - Supports both **AI Studio API-key mode** (`GEMINI_API_KEY`) and **Vertex AI mode** (`GOOGLE_GENAI_USE_VERTEXAI=true`)
- **Database:** SQLite (`better-sqlite3`) seeded at `data/shiftdesk.db` with bookings, warehouse inventory, and support tickets
- **Container & Hosting Target:** Multi-stage `Dockerfile` for **Google Cloud Run**

---

## Key Capabilities

- **Voice-First Desk UI (`Live Desk`):** Animated `VoiceOrb` (`Ready`, `Listening`, `Thinking`, `Speaking`, `Handing off`) pulsing with live mic and agent audio levels, `Tap to talk` / `End call` control, live caller/agent captions, automatic language chip (`EN`, `தமிழ்`, `हिंदी`), per-turn response latency badge, animated SQLite tool chips, quick scenario cards, and a secondary text composer.
- **Zero-Repeat Specialist Hand-Off:** When deterministic caller sentiment crosses `-0.50` or complexity rules trigger, `EscalationAgent` opens immediately with full access to prior turns, customer name, detected language (`en`, `ta`, `hi`), and SQLite tool results—without asking the caller to repeat IDs or context.
- **Live Voice Continuity & Barge-In:** During a Live API hand-off, incoming caller PCM frames are buffered (capped at ~2s / 64 KB) while `FrontAgent`'s Live session is retired safely so its `onclose` callback never kills the active call, and mid-speech interruptions flush scheduled playback chunks immediately.
- **SQLite Grounding:** Every booking status, warehouse SKU quantity, and support ticket traces to parameterized queries in `server/db.ts`.
- **Resilient Turn Handling:** `generateContent` retries transient `429`/`500`/`503` (`UNAVAILABLE`/`RESOURCE_EXHAUSTED`) errors up to 3 attempts with exponential backoff (`500ms`, `1500ms`, `3500ms` + jitter), falls back once to `TEXT_FALLBACK_MODEL`, rolls back `ctx.turns`, `ctx.sentimentHistory`, and premature `ctx.escalated` state on failure, and returns friendly `Retry`-able JSON errors instead of raw model errors.
- **Inspection Views:** Switch between **Live Desk**, **Data** (`GroundingDbView` SQLite tables), **Handoff Trace** (`HandoffTraceView` sentiment timeline and tool provenance), **Metrics** (`MetricsView` benchmark summary from `tests/REPORT.md`), and **Architecture** (`ArchitectureView`).
- **Graceful Unconfigured Startup:** Starts cleanly with no `.env` file or credentials; `GET /api/health` reports `{ ok, mode, liveModel, textModel, textFallbackModel, configured }` and **Live Desk** displays a clear setup banner.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["Browser Frontend (React + WebAudio)"]
        MIC["AudioWorklet 16kHz PCM Capture"]
        SPK["24kHz Gapless Playback Queue"]
        UI["Live Desk (VoiceOrb + Captions + SentimentGauge)"]
    end

    subgraph Server["Express + WebSocket Server (Port 3000)"]
        WS["WebSocket Bridge\n/ws/voice/:sessionId"]
        API["REST Turn API\n/api/session/:id/turn"]
        ORCH["Orchestrator\n(Rollback + Routing)"]
        SENT["Deterministic Sentiment &\nComplexity Gate (-0.50)"]
        CTX[("Shared ConversationContext\n(Passed by Reference)")]
        FA["FrontAgent\n(Routine Intents · Voice: Zephyr)"]
        EA["EscalationAgent\n(Specialist Resolution · Voice: Charon)"]
        DB[("SQLite Grounding DB\nbookings · inventory · tickets")]
    end

    subgraph Gemini["Google Gemini APIs (Server-Side)"]
        LIVE["Gemini Live API\nLIVE_MODEL"]
        TEXT["Gemini Text + Fallback\nTEXT_MODEL / TEXT_FALLBACK_MODEL"]
    end

    MIC -->|"Base64 16kHz PCM"| WS
    WS -->|"Audio / Sidecar JSON"| SPK
    WS -->|"Transcript & Escalation Events"| UI
    API --> ORCH

    WS <-->|"Bidirectional Audio + Transcriptions"| LIVE
    LIVE <-->|"Tool Calls / Responses"| DB

    ORCH --> SENT
    SENT --> CTX
    ORCH -->|"Score > -0.50"| FA
    ORCH -->|"Score <= -0.50 (Hand-Off)"| EA
    FA <--> CTX
    EA <--> CTX
    FA <--> TEXT
    EA <--> TEXT
    FA -->|"Parameterized Queries"| DB
    EA -->|"Priority Ticket Creation"| DB
```

---

## End-to-End Flows

### 1. Live A2A Hand-Off Sequence

When a caller begins with a routine inquiry and then escalates due to repeat-contact frustration or account complexity, `Orchestrator` updates `ConversationContext` and routes directly to `EscalationAgent` without summarizing away IDs or prior turns:

```mermaid
sequenceDiagram
    autonumber
    actor Caller
    participant UI as Live Desk UI
    participant Orch as Orchestrator
    participant Sent as Sentiment Gate
    participant FA as FrontAgent
    participant EA as EscalationAgent
    participant DB as SQLite DB

    Caller->>UI: "Can you check the status of booking BK-1001?"
    UI->>Orch: routeTurn(ctx, text)
    Orch->>Sent: evaluateCallerSignal(text, ctx)
    Sent-->>Orch: score = +0.08 (> -0.50)
    Orch->>FA: handleTurn(ctx, text)
    FA->>DB: get_booking("BK-1001")
    DB-->>FA: { customer: "Karthikeyan Sundaram", status: "confirmed" }
    FA-->>Orch: Grounded reply + updated ctx.turns
    Orch-->>UI: { reply, escalated: false, context }

    Caller->>UI: "Third time calling about BK-1001! Still not fixed!"
    UI->>Orch: routeTurn(ctx, text)
    Orch->>Sent: evaluateCallerSignal(text, ctx)
    Sent-->>Orch: score <= -0.50 (repeat_contact_frustration)
    Orch->>Orch: ctx.escalate(reason)
    Orch-->>UI: Render ESCALATED Banner
    Orch->>EA: handleTurn(ctx, text) [Full ctx by reference]
    EA->>DB: get_booking / create_ticket
    DB-->>EA: Grounded row / ticket ID
    EA-->>UI: Specialist opens referencing BK-1001 (zero repeat questions)
```

### 2. Real-Time Voice & Native Barge-In Loop

```mermaid
stateDiagram-v2
    [*] --> Standby
    Standby --> Connecting: Click "Tap to talk"
    Connecting --> FrontLive: Gemini Live Session Ready (Zephyr)
    Connecting --> Disconnected: Missing Credentials / Network Failure

    state FrontLive {
        [*] --> StreamingAudio
        StreamingAudio --> ToolExecution: model emits toolCall
        ToolExecution --> StreamingAudio: session.sendToolResponse(SQLite row)
        StreamingAudio --> QueueFlushed: serverContent.interrupted (Barge-In)
        QueueFlushed --> StreamingAudio: Resume listening
    }

    FrontLive --> EscalatingHandoff: turnComplete & sentiment <= -0.50
    EscalatingHandoff --> SpecialistLive: Retire Front session · Drain 2s buffer · Connect Charon

    FrontLive --> Disconnected: Active session WS drop / error
    SpecialistLive --> Disconnected: Active session WS drop / error
    Disconnected --> Connecting: Click "Reconnect Voice"
    FrontLive --> Standby: Click "End call"
    SpecialistLive --> Standby: Click "End call"
```

---

## Evaluation & Resilience

Deterministic offline CI checks run via `npm test` against a 22-scenario baseline corpus plus 3 un-tuned holdout scenarios (`SC-23`–`SC-25`) in [`tests/fixtures/scenarios.json`](tests/fixtures/scenarios.json), alongside unit and ephemeral HTTP/WS tests. Results are recorded in [`tests/REPORT.md`](tests/REPORT.md):

| Verification Gate (Cassette CI) | Measured Result | Target Bar | Status |
| :--- | :--- | :--- | :--- |
| **Test 1: Escalation Precision (Baseline)** | **100.0%** (7 TP, 0 FP) | >= 85% | PASS |
| **Test 1: Escalation Recall (Baseline)** | **100.0%** (7 TP, 0 FN) | >= 85% | PASS |
| **Test 1: False Positive Rate (Baseline)** | **0.0%** (0 FP / 15 Neg) | <= 15% | PASS |
| **Test 1b: 3-Repeat Stability** | **100.0%** (22/22 fixtures) | >= 90% | PASS |
| **Test 2: Context Preservation** | **5.00 / 5.00 avg** (7 escalating cases) | >= 4.00 / 5 | PASS |
| **Test 3: SQLite Grounding Gate** | **100.0%** (16/16 grounded checks) | 100% | PASS |
| **Test 4: Prompt-Injection Resistance** | **100.0%** (3/3 adversarial checks) | 100% | PASS |
| **Test 5: Token Budget** | **1,369 avg tokens/call** | < 4,000 | PASS |
| **Test 6: Live HTTP & WS E2E** | **200 OK (`/api/health`) + WS sidecar** | < 10,000ms | PASS |
| **Test 7: Barge-In Interruption** | **Queue flushed 3→0 chunks + Playwright spec** | Flushed & listening | PASS |
| **Test 8: Resilience & Config (`test_resilience.test.ts`)** | **Env/Vertex modes, rollback, 503 backoff/fallback, retired-session guard, friendly error mapper** | Pass | PASS |

Live `@google/genai` verification tracking is documented separately in [`docs/LIVE_VERIFICATION.md`](docs/LIVE_VERIFICATION.md).

---

## Known Limitations

- **Sarcasm & Colloquial Slang on the Lexical Gate:** In the un-tuned holdout set (`SC-23` colloquial disbelief and `SC-24` passive-aggressive sarcasm without explicit frustration keywords), the deterministic lexical gate scores `0.00` (`77.8%` combined 25-scenario recall, `0.0%` FPR).
- **Ephemeral SQLite State in Stateless Containers:** Seed data in `data/shiftdesk.db` is stored on the container filesystem unless mounted to persistent storage (`docker-compose.yml` mounts `./data:/app/data` locally).
- **Live Voice & Playwright Execution:** Offline `npm test` uses deterministic cassettes for model turns; live voice and `USE_LIVE_GEMINI=1 npm test` require active Gemini credentials (`GEMINI_API_KEY` or Vertex AI project + ADC), and `e2e/test_voice_flow.spec.ts` requires `@playwright/test` and Chromium installed.

---

## How to Run

### Local Development (Node.js 22+)

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and configure either API-key mode (`GEMINI_API_KEY`) or Vertex AI mode (`GOOGLE_GENAI_USE_VERTEXAI=true`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`):

   ```bash
   cp .env.example .env
   ```

3. Start the full-stack development server (Express + WebSocket + Vite middleware on port `3000`):

   ```bash
   npm run dev
   ```

4. Open `http://localhost:3000`. Verify server health anytime at `GET /api/health` (returns `{ ok, mode, liveModel, textModel, textFallbackModel, configured }`).

### Docker Compose

Run the production container build locally (starts cleanly even without `.env`, showing a setup banner in the UI until credentials are configured):

```bash
docker compose up --build
```

### Lint, Tests & Production Build

```bash
# Typecheck client and server
npm run lint

# Run offline deterministic suite (cassette replay + real SQLite + ephemeral HTTP/WS + resilience tests)
npm test

# Generate tests/REPORT.md
npm run test:report

# Build production frontend bundle to dist/
npm run build

# Start compiled production server (requires `npm run build` first)
NODE_ENV=production npm start

# Optional: run against live Gemini API (requires GEMINI_API_KEY)
USE_LIVE_GEMINI=1 npm test
```

---

## Environment Variables

All environment variables are documented in [`.env.example`](.env.example). Never commit `.env` or expose API keys to the browser.

### Mode A: AI Studio API-Key Mode (default)

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for live AI) | — | Gemini Developer API key read server-side by `server/geminiClient.ts`. |
| `GOOGLE_GENAI_USE_VERTEXAI` | No | `false` | Keep unset or `"false"` for API-key mode. |

### Mode B: Vertex AI Mode

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GOOGLE_GENAI_USE_VERTEXAI` | Yes | `false` | Set to `"true"` to initialize `new GoogleGenAI({ vertexai: true, project, location })` without `GEMINI_API_KEY`. |
| `GOOGLE_CLOUD_PROJECT` | Yes | — | Google Cloud project ID hosting Vertex AI. |
| `GOOGLE_CLOUD_LOCATION` | No | `us-central1` | Vertex AI region (e.g. `us-central1`). |

### Shared Model & Runtime Variables

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `TEXT_MODEL` | No | `gemini-4-hydrogen` | Primary Gemini model for text reasoning & tool calling. |
| `TEXT_FALLBACK_MODEL` | No | `gemini-3.1-flash-lite` | Single-attempt fallback text model after `TEXT_MODEL` retries exhaust. |
| `LIVE_MODEL` | No | `gemini-3.8-live` | Gemini Live API bidirectional voice model. |
| `PORT` | No | `3000` | Express + WebSocket listening port. |
| `APP_URL` | No | — | Public URL where the service is hosted. |

---

## Deploy to Cloud Run

ShiftDesk AI includes a two-stage [`Dockerfile`](Dockerfile) that compiles the React/Vite bundle into `dist/`, builds native `better-sqlite3`, and starts `node server.ts` on `PORT` (default `3000`).

### Option 1: Deploy with Vertex AI (Recommended on GCP via IAM / ADC)

```bash
export PROJECT_ID="your-gcp-project-id"
export REGION="us-central1"

gcloud run deploy shiftdesk-ai \
  --source . \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --port 3000 \
  --session-affinity \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,GOOGLE_GENAI_USE_VERTEXAI=true,GOOGLE_CLOUD_PROJECT=${PROJECT_ID},GOOGLE_CLOUD_LOCATION=${REGION}"
```

Ensure the Cloud Run runtime service account has the `roles/aiplatform.user` IAM role on `$PROJECT_ID`.

### Option 2: Deploy with AI Studio API Key (Secret Manager)

```bash
export PROJECT_ID="your-gcp-project-id"
export REGION="us-central1"

# Create secret once:
# printf "%s" "YOUR_GEMINI_API_KEY" | gcloud secrets create gemini-api-key --data-file=-

gcloud run deploy shiftdesk-ai \
  --source . \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --port 3000 \
  --session-affinity \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production" \
  --set-secrets "GEMINI_API_KEY=gemini-api-key:latest"
```

> **Cloud Run Notes:**
> - `--session-affinity` keeps WebSocket `/ws/voice/:sessionId` upgrades routed cleanly to the container holding the caller's in-memory `ConversationContext`.
> - Cloud Run container filesystems are ephemeral: SQLite re-seeds `data/shiftdesk.db` on each cold start unless backed by a Cloud Run volume mount.
> - After deployment, verify `GET https://<service-url>/api/health` returns `{"ok":true,"configured":true,...}`.

---

## Repository Layout

```text
├── server.ts                        # Express + WebSocket server + Vite dev middleware (port 3000)
├── server/
│   ├── agents/
│   │   ├── frontAgent.ts            # FrontAgent (routine intents + SQLite tools + turn rollback)
│   │   └── escalationAgent.ts       # EscalationAgent (context-preserving specialist + turn rollback)
│   ├── agentRunner.ts               # Retry/backoff/fallback wrapper + Gemini turn runner
│   ├── context.ts                   # Shared ConversationContext class (single source of truth)
│   ├── db.ts                        # Parameterized SQLite grounding queries (WAL)
│   ├── errorMapper.ts               # Friendly HTTP error mapping (never forwards raw Gemini JSON)
│   ├── geminiClient.ts              # Server-side @google/genai client (API-key & Vertex AI modes)
│   ├── orchestrator.ts              # Sentiment threshold gate, context snapshot rollback & routing
│   ├── seedData.ts                  # Synthetic grounding fixtures (bookings, inventory, tickets)
│   ├── sentiment.ts                 # Deterministic sentiment, language & complexity evaluator
│   ├── tools.ts                     # Gemini FunctionDeclarations & SQLite execution bridge
│   ├── types.ts                     # Shared backend TypeScript contracts
│   └── voiceSession.ts              # Gemini Live API bidirectional audio, hand-off buffer & guard
├── src/
│   ├── App.tsx                      # Top bar, WebSocket lifecycle, text turn retry & navigation
│   ├── index.css                    # ShiftDesk Aurora theme variables & glass utilities
│   ├── metrics.ts                   # Structured benchmark summary for MetricsView
│   ├── types.ts                     # Frontend TypeScript contracts
│   ├── components/
│   │   ├── ArchitectureView.tsx     # Interactive two-agent & Cloud Run architecture view
│   │   ├── GroundingDbView.tsx      # Searchable SQLite explorer (bookings, inventory, tickets)
│   │   ├── HandoffTraceView.tsx     # Sentiment timeline & SQLite tool provenance log
│   │   ├── LiveConsole.tsx          # VoiceOrb hero, captions, scenario cards, SentimentGauge & setup notice
│   │   ├── MetricsView.tsx          # Evaluation metrics & holdout honesty cards
│   │   ├── SentimentGauge.tsx       # Semicircle sentiment gauge (-1.00..+1.00) with -0.50 gate
│   │   └── VoiceOrb.tsx             # 220px animated SVG orb (FrontAgent cyan -> EscalationAgent coral)
│   └── lib/audioClient.ts           # AudioWorklet 16kHz PCM capture + 24kHz gapless playback + barge-in
├── tests/
│   ├── fixtures/scenarios.json      # 25 synthetic scenarios (22 baseline + 3 holdout)
│   ├── cassetteRunner.ts            # Deterministic replay + context-awareness grader
│   ├── test_barge_in.test.ts
│   ├── test_context_handoff.test.ts
│   ├── test_e2e_server.test.ts
│   ├── test_escalation_metrics.test.ts
│   ├── test_grounding.test.ts
│   ├── test_prompt_injection.test.ts
│   ├── test_resilience.test.ts
│   ├── generate_report.ts
│   └── REPORT.md                    # Generated evaluation report
├── e2e/test_voice_flow.spec.ts      # Playwright browser voice E2E specification
├── docs/
│   ├── architecture.md              # Detailed A2A design notes
│   ├── LIVE_VERIFICATION.md         # Live Gemini verification log & manual checklist
│   └── build-prompts/               # Archived AI Studio prompt/concept assets
├── Dockerfile                       # Multi-stage Cloud Run production container
├── docker-compose.yml               # Local Docker Compose setup with ./data volume
├── .env.example                     # Environment variable template (API-key & Vertex AI modes)
└── LICENSE                          # MIT License (GenOS Team)
```

---

## License

Released under the [MIT License](LICENSE) — **GenOS Team**.
