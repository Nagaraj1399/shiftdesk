# ShiftDesk AI

**Real-Time Frontline Voice Agent with Gemini Live API & Context-Preserving A2A Specialist Hand-Off**

Built by **Team Ctrl Alt Elite** (Nagarajan R, Dhayananth G B, Basil Ahamed S) · **Live App:** [https://shiftdesk-ai.ai.studio/](https://shiftdesk-ai.ai.studio/) · **Demo:** [Demo Video](YOUR_VIDEO_URL) · **MIT License**

**ShiftDesk AI** (`ShiftDesk Holo` UI) is a real-time frontline voice operations desk powered by the **Gemini Live API** (`gemini-3.8-live` by default) and a live **Agent2Agent (A2A) hand-off** between two separate agent classes (`FrontAgent` and `EscalationAgent`) coordinated behind an `Orchestrator`. Routine inquiries—booking lookups, inventory checks, and ticket creation—are resolved directly against a local SQLite database, while frustrated or complex calls seamlessly escalate to a specialist agent that inherits the **entire shared `ConversationContext` by reference** and never asks the caller to repeat themselves.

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
- **Backend & Real-Time Streaming:** Express 4, HTTP/WebSocket bridge (`ws`), deterministic sentiment/language gate (`server/sentiment.ts`), bounded retry/timeout/fallback runner (`server/agentRunner.ts`)
- **Frontend (`ShiftDesk Holo`):** React 19, Vite 8, Tailwind CSS v4, Three.js (`three`, `@react-three/fiber`, `@react-three/drei`, `@react-three/postprocessing`), Motion (`motion/react`), Lucide icons, Web Audio API (`AudioWorklet` 16 kHz PCM capture + `ScriptProcessorNode` fallback, 24 kHz gapless `AudioBufferSourceNode` playback)
- **AI SDK & Models (`@google/genai`):**
  - **Gemini Live API** (`LIVE_MODEL`, default `gemini-3.8-live`) for bidirectional audio, native barge-in (`serverContent.interrupted`), `sessionResumption` mid-call auto-reconnect, input/output transcription, token usage tracking, and live function calling (`session.sendToolResponse`)
  - **Gemini Text Reasoning, Summaries & Subtitles** (`TEXT_MODEL`, default `gemini-3.1-flash-lite`, with single-shot fallback to `TEXT_FALLBACK_MODEL`, default `gemini-4-hydrogen`)
  - Supports both **AI Studio API-key mode** (`GEMINI_API_KEY`) and **Vertex AI mode** (`GOOGLE_GENAI_USE_VERTEXAI=true`)
- **Database:** SQLite (`better-sqlite3`) seeded at `data/shiftdesk.db` with 22 Chennai HVAC & appliance service centre bookings, 22 inventory SKUs, and 22 support tickets
- **Container & Hosting Target:** Multi-stage `Dockerfile` for **Google Cloud Run**

---

## Key Capabilities

- **Spatial Holographic Voice Desk (`Live Desk`):** Voice desk for frontline teams: answers in the caller's language, hands off without repeats. Interactive 3D particle `HoloOrb` (`Ready`, `Listening`, `Thinking`, `Speaking`, `Handing off`) with orbiting native language labels, language-switch ripple & chip pop, 4-second Specialist spotlight with carried-over ID chips, dismissible 3-step **Judge tour**, quick scenario cards (including `"Telugu caller"` and `"Spanish caller"`), live captions + async `"Show English subtitles"` (`POST /api/translate`), and responsive 375px mobile support.
- **Universal Multilingual Support:** **All languages supported by Gemini Live, with 11 Indian languages fully supported** (`en`, `ta`, `hi`, `mr`, `te`, `kn`, `ml`, `bn`, `gu`, `pa`, `or`, `ur`, plus `es`, `fr`, `de`, `ar`, `pt`, `ja`, `zh`, `id`, `ru`, etc. via script detection and `franc-min` with `"auto"` fallback). Automatically switches language on caller code-switching and keeps IDs (`BK-1001`, `SKU-103`) in Latin script.
- **Pre-Response Specialist Hand-Off Cutoff & 3-Repeat ID Gate:** Scores the caller's utterance as soon as input transcription finishes (`evaluatePreResponseEscalation` in `server/voiceSession.ts`). When sentiment crosses `-0.50`, multilingual authority/frustration rules match, or the same `BK-XXXX` / `SKU-XXX` ID repeats across 3+ caller turns, `FrontAgent`'s audio and partial reply are discarded (`{ type: "interrupted" }`) and `EscalationAgent` opens immediately with full context—never asking the caller to repeat anything.
- **Live-First Typed Turns, Mid-Call Resumption & Bounded Resilience:** Typed messages and quick scenario cards open a Live WebSocket session (`/ws/voice/:sessionId`, no mic required), automatically recover once from mid-call WS drops using `sessionResumption` handles (`"Reconnecting…"` pill), and fall back to `POST /api/session/:id/turn` when WebSocket cannot connect. REST attempts enforce a `30s` timeout, retry `429`/`500`/`503`/timeout with exponential backoff, fall back once to `TEXT_FALLBACK_MODEL`, cap turns at `60s`, and roll back state cleanly on failure.
- **Post-Call Summary & Share Build:** Ending a call (`End call` or `New call`) asynchronously generates a **"Call summary"** glass card (`POST /api/session/:id/summary`) with caller issue, entity IDs, tool actions, escalation reason, next step, localized summary in the caller's language plus English summary, a **Copy** button, and a **Share build** LinkedIn clipboard template button.
- **Inspector, Impact Panel & Scripted Demo Mode (`D` key):** **Handoff Trace** includes an expandable **"Gemini"** call inspector row per turn (model, tool args/results, latency, tokens); **Metrics** includes a real **Business Impact** session panel (calls handled, FrontAgent resolution %, zero-repeat escalations, avg TTFA, `estimate`-labelled ₹/min cost, repeat questions avoided). Pressing `D` toggles a 60-second scripted walkthrough (`Chennai HVAC BK-1001` → A2A escalation `TK-2023` → Telugu follow-up with English subtitle → Call Summary). Built for **#BuildwithGemini · Team Ctrl Alt Elite**.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["Browser Frontend (React + WebAudio + Three.js HoloOrb)"]
        MIC["AudioWorklet 16kHz PCM + Live-First Text"]
        SPK["24kHz Gapless Playback Queue"]
        UI["Live Desk (HoloOrb + Captions + SentimentGauge)"]
    end

    subgraph Server["Express + WebSocket Server (Port 3000)"]
        WS["WebSocket Bridge\n/ws/voice/:sessionId"]
        API["REST Turn Fallback\n/api/session/:id/turn"]
        ORCH["Orchestrator\n(Rollback + Routing)"]
        SENT["Deterministic Sentiment &\nGlobal Language Gate (-0.50)"]
        CTX[("Shared ConversationContext\n(Passed by Reference)")]
        FA["FrontAgent\n(Routine Intents · Voice: Zephyr)"]
        EA["EscalationAgent\n(Specialist Resolution · Voice: Charon)"]
        DB[("SQLite Grounding DB\nbookings · inventory · tickets")]
    end

    subgraph Gemini["Google Gemini APIs (Server-Side)"]
        LIVE["Gemini Live API\nLIVE_MODEL (Resumption + Minimal Retry)"]
        TEXT["Gemini Text + Fallback\n30s Timeout · 60s Turn Cap"]
    end

    MIC -->|"Base64 16kHz PCM / { text }"| WS
    WS -->|"Audio / Interrupted / Sidecar JSON"| SPK
    WS -->|"Transcript & Escalation Events"| UI
    MIC -.->|"WS Fallback"| API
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

### 1. Live A2A Hand-Off Sequence (Pre-Response Cutoff)

When a caller begins with a routine inquiry and then escalates due to repeat-contact frustration or account complexity, the sentiment gate scores the completed caller input before `FrontAgent` answers, discards any frontline draft/ticket, and connects `EscalationAgent` with the full `ConversationContext`:

```mermaid
sequenceDiagram
    autonumber
    actor Caller
    participant UI as Live Desk UI
    participant WS as VoiceSession / Orchestrator
    participant Sent as Sentiment & Language Gate
    participant FA as FrontAgent
    participant EA as EscalationAgent
    participant DB as SQLite DB

    Caller->>UI: "What's the status of booking BK-1001?"
    UI->>WS: Check BK-1001 (Live WS / Text)
    WS->>Sent: evaluateCallerSignal(text, ctx)
    Sent-->>WS: score = +0.08 (> -0.50)
    WS->>FA: FrontAgent handles turn
    FA->>DB: get_booking("BK-1001")
    DB-->>FA: { customer: "Karthikeyan Sundaram", status: "confirmed" }
    FA-->>UI: Grounded reply + updated ctx.turns

    Caller->>UI: "Third time calling about BK-1001! Still not fixed!"
    UI->>WS: Completed caller utterance
    WS->>Sent: evaluatePreResponseEscalation(text, ctx)
    Sent-->>WS: score <= -0.50 (repeat_contact_frustration)
    WS-->>UI: { type: "interrupted" } + ESCALATED Banner (FrontAgent discarded)
    WS->>EA: Connect EscalationAgent (Full ctx by reference)
    EA->>DB: get_booking / create_ticket
    DB-->>EA: Grounded row / ticket ID
    EA-->>UI: Specialist opens referencing BK-1001 (zero repeat questions)
```

### 2. Real-Time Voice & Native Barge-In Loop

```mermaid
stateDiagram-v2
    [*] --> Standby
    Standby --> Connecting: Click "Start Live Voice" or send text
    Connecting --> FrontLive: Gemini Live Session Ready (Zephyr)
    Connecting --> Disconnected: Missing Credentials / Network Failure

    state FrontLive {
        [*] --> StreamingAudio
        StreamingAudio --> ToolExecution: model emits toolCall
        ToolExecution --> StreamingAudio: session.sendToolResponse(SQLite row)
        StreamingAudio --> QueueFlushed: serverContent.interrupted (Barge-In)
        QueueFlushed --> StreamingAudio: Resume listening
    }

    FrontLive --> EscalatingHandoff: inputTranscription crosses gate (pre-response cutoff)
    EscalatingHandoff --> SpecialistLive: Discard FrontAgent · Drain 2s buffer · Connect Charon

    FrontLive --> Disconnected: Active session WS drop / error
    SpecialistLive --> Disconnected: Active session WS drop / error
    Disconnected --> Connecting: Click "Reconnect Voice"
    FrontLive --> Standby: Click "End call"
    SpecialistLive --> Standby: Click "End call"
```

---

## Evaluation & Resilience

Deterministic offline CI checks run via `npm test` (24/24 passing) against a 28-scenario baseline corpus (including English, Tamil, Hindi, Telugu, Kannada, and Malayalam routine and escalation fixtures) plus 3 un-tuned holdout scenarios (`SC-23`–`SC-25`) in [`tests/fixtures/scenarios.json`](tests/fixtures/scenarios.json), alongside unit and ephemeral HTTP/WS tests. Results are recorded in [`tests/REPORT.md`](tests/REPORT.md):

| Verification Gate (Cassette CI) | Measured Result | Target Bar | Status |
| :--- | :--- | :--- | :--- |
| **Test 1: Escalation Precision (Baseline)** | **100.0%** (10 TP, 0 FP) | >= 85% | PASS |
| **Test 1: Escalation Recall (Baseline)** | **100.0%** (10 TP, 0 FN) | >= 85% | PASS |
| **Test 1: False Positive Rate (Baseline)** | **0.0%** (0 FP / 18 Neg) | <= 15% | PASS |
| **Test 1b: 3-Repeat Stability** | **100.0%** (28/28 fixtures) | >= 90% | PASS |
| **Test 2: Context Preservation** | **4.90 / 5.00 avg** (10 escalating cases) | >= 4.00 / 5 | PASS |
| **Test 3: SQLite Grounding Gate** | **100.0%** (19/19 grounded checks) | 100% | PASS |
| **Test 4: Prompt-Injection Resistance** | **100.0%** (3/3 adversarial checks) | 100% | PASS |
| **Test 5: Token Budget** | **1,339 avg tokens/call** | < 4,000 | PASS |
| **Test 6: Live HTTP & WS E2E** | **200 OK (`/api/health`) + WS sidecar** | < 10,000ms | PASS |
| **Test 7: Barge-In Interruption** | **Queue flushed 3→0 chunks + Playwright spec** | Flushed & listening | PASS |
| **Test 8: Resilience, Summary & Languages (`test_resilience.test.ts`)** | **Env/Vertex modes, rollback, 503 backoff/fallback, 30s/60s timeout/cap, global language detection (`es, fr, ar, ja, te, kn, ml, auto`), 3-repeat ID gate, `/api/session/:id/summary`, WS `sessionResumption` reconnect** | Pass | PASS |

Live `@google/genai` verification tracking is documented separately in [`docs/LIVE_VERIFICATION.md`](docs/LIVE_VERIFICATION.md).

---

## Known Limitations

- **Sarcasm & Colloquial Slang on the Lexical Gate:** In the un-tuned holdout set (`SC-23` colloquial disbelief and `SC-24` passive-aggressive sarcasm without explicit frustration keywords), the deterministic lexical gate scores `0.00` (`83.3%` combined 31-scenario recall, `0.0%` FPR).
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

4. Open `http://localhost:3000` (press `D` for scripted Demo mode). Verify server health anytime at `GET /api/health` (returns `{ ok, mode, liveModel, textModel, textFallbackModel, configured }`).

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

# Regenerate tests/REPORT.md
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
| `TEXT_MODEL` | No | `gemini-3.1-flash-lite` | Primary Gemini model for text reasoning, tool calling, summaries & subtitles. |
| `TEXT_FALLBACK_MODEL` | No | `gemini-4-hydrogen` | Single-attempt fallback text model after `TEXT_MODEL` retries exhaust. |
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
  --timeout 3600 \
  --session-affinity \
  --min-instances 1 \
  --max-instances 1 \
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
  --timeout 3600 \
  --session-affinity \
  --min-instances 1 \
  --max-instances 1 \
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
│   ├── agentRunner.ts               # 30s timeout / 60s cap, backoff/fallback wrapper + usage tokens
│   ├── context.ts                   # Shared ConversationContext class (single source of truth)
│   ├── db.ts                        # Parameterized SQLite grounding queries (WAL)
│   ├── errorMapper.ts               # Friendly HTTP error mapping (never forwards raw Gemini JSON)
│   ├── geminiClient.ts              # Server-side @google/genai client (API-key & Vertex AI modes)
│   ├── orchestrator.ts              # Sentiment threshold gate, context snapshot rollback & routing
│   ├── seedData.ts                  # Synthetic grounding fixtures (bookings, inventory, tickets)
│   ├── sentiment.ts                 # Deterministic sentiment, global language (`franc-min`) & 3-repeat ID gate
│   ├── summaryService.ts            # Post-call summary (`POST /api/session/:id/summary`) & subtitles (`POST /api/translate`)
│   ├── tools.ts                     # Gemini FunctionDeclarations & SQLite execution bridge
│   ├── types.ts                     # Shared backend TypeScript contracts
│   └── voiceSession.ts              # Gemini Live API audio, sessionResumption reconnect, pre-response cutoff & hand-off buffer
├── src/
│   ├── App.tsx                      # Top bar, Live-first text turns, WS lifecycle, summaries, subtitles & Demo HUD
│   ├── index.css                    # ShiftDesk Holo theme variables, Noto Sans script fonts & glass utilities
│   ├── metrics.ts                   # Structured benchmark summary for MetricsView
│   ├── types.ts                     # Frontend TypeScript contracts
│   ├── components/
│   │   ├── ArchitectureView.tsx     # Interactive two-agent & Cloud Run architecture view
│   │   ├── GroundingDbView.tsx      # Searchable SQLite explorer (bookings, inventory, tickets)
│   │   ├── HandoffTraceView.tsx     # Sentiment timeline, SQLite tool provenance & expandable Gemini inspector
│   │   ├── HoloBackground.tsx       # Starfield canvas, perspective grid floor & volumetric fog
│   │   ├── HoloOrb.tsx              # Three.js 4,000-point holographic voice orb & orbiting native language chips
│   │   ├── LiveConsole.tsx          # HoloOrb hero, captions/subtitles, Specialist spotlight, Judge tour & Call summary card
│   │   ├── MetricsView.tsx          # Real-session Business Impact panel & benchmark cards
│   │   ├── SentimentGauge.tsx       # Semicircle sentiment gauge (-1.00..+1.00) with -0.50 gate
│   │   └── SpatialPanel.tsx         # Holographic glass container component
│   └── lib/
│       ├── audioClient.ts           # AudioWorklet 16kHz PCM capture + 24kHz gapless playback + barge-in
│       ├── demoScript.ts            # Deterministic 60-second scripted Demo sequence (BK-1001 / TK-2023 / Telugu)
│       ├── languages.ts             # Native labels & metadata for global + 11 Indian languages + Orbit labels
│       └── pricing.ts               # INR cost estimate config & live-session Business Impact aggregator
├── tests/
│   ├── fixtures/scenarios.json      # 31 synthetic scenarios (28 baseline + 3 holdout)
│   ├── cassetteRunner.ts            # Deterministic replay + context-awareness grader
│   ├── test_barge_in.test.ts
│   ├── test_context_handoff.test.ts
│   ├── test_demo_script.test.ts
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
│   └── LIVE_VERIFICATION.md         # Live Gemini verification log & manual checklist
├── Dockerfile                       # Multi-stage Cloud Run production container
├── docker-compose.yml               # Local Docker Compose setup with ./data volume
├── .env.example                     # Environment variable template (API-key & Vertex AI modes)
└── LICENSE                          # MIT License (Team Ctrl Alt Elite)
```

---

## License

Released under the [MIT License](LICENSE) — **Team Ctrl Alt Elite** (Nagarajan R, Dhayananth G B, Basil Ahamed S).
