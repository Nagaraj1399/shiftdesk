# ShiftDesk AI — Build Prompt (for an agentic coding IDE)

> **For the executing agent:** This is a build prompt, not a finished implementation. Work task by
> task, tick boxes as you go, commit after each task. If a step says "Day-1 spike," do that task
> FIRST, before any task that depends on its outcome — it resolves an unverified assumption.

**Goal:** Build a working prototype of ShiftDesk AI — a real-time voice agent for frontline/customer-
facing teams that handles routine intents itself and performs a live, context-preserving hand-off to
a specialist agent when sentiment or complexity crosses a threshold — for the Hack2skill "Build with
Gemini" hackathon (PS3: Customer & Frontline Voice Agents).

**Architecture:** A FastAPI backend holds two Gemini-backed agents (`FrontAgent`, `EscalationAgent`)
behind an `Orchestrator` that owns the single source of truth for conversation state and decides when
to hand off. Voice I/O runs through the Gemini Live API (bidirectional audio websocket); both agents
read/write a shared `ConversationContext` object so a hand-off carries full history, not a summary.
Grounding data (bookings, inventory, tickets) lives in a local SQLite DB seeded with synthetic data —
never real SnapServe/SRG buyer data. A static HTML+JS frontend captures mic audio and renders the
transcript plus a visible "ESCALATED" indicator the moment hand-off fires.

**Tech Stack:** Python 3.11, FastAPI, `google-genai` SDK (Gemini Live API), SQLite, vanilla JS/WebRTC
frontend, pytest, Playwright (see `02-e2e-test-prompt.md`).

**Spec:** `D:\Hermes\buildwithgemini\STRATEGY.md` (hackathon facts, rubric, locked idea, fallback PS1).

## Global Constraints

- No real buyer/customer data anywhere in the repo or demo — synthetic fixtures only (see Task 1).
- Never attribute the project to a real name in code, README, UI, or commit author — use "GenOS
  Team" everywhere a human name would otherwise appear.
- All secrets (`GEMINI_API_KEY`, any GCP service-account path) load from a gitignored `.env`; commit
  a `.env.example` with every key name and no values.
- The product must literally use Gemini Enterprise-named surfaces in the Innovation/"Gemini
  capability" sense: Gemini Live API for voice, and a documented agent-handoff design modeled on the
  Agent2Agent (A2A) pattern — even where the actual ADK/Agent Platform console isn't reachable pre-
  shortlist, the code's own agent boundary must be real (two separate agent classes/processes
  communicating through a typed context object), not a single prompt pretending to be two agents.
- MIT license at repo root (actual `LICENSE` file, not just a README mention).
- Repo stays private until ~2 days before the 3 Dec idea-submission / 6 Dec prototype deadline.

## Review Focus

- **A hand-off that drops context** — the specialist agent must open with the caller's issue already
  known; if it asks the caller to repeat themselves, the core differentiator is broken. Test this
  explicitly, not just that an escalation event fires.
- **A hand-off that never fires** — a frustrated/ambiguous input must reliably cross the threshold;
  silent non-escalation on a clearly hard case is as bad as a false escalation.
- **A hallucinated booking/ticket/inventory answer** — any fact the agent states about a booking,
  ticket, or inventory item must trace back to a real SQLite row, never to the model inventing a
  plausible-sounding number.
- **Barge-in / interruption handling** — a caller interrupting mid-response must be handled by the
  Live API's native barge-in, not produce overlapping or duplicated audio.
- **A dropped or stalled websocket mid-call** — the frontend must show a clear reconnect/error state
  rather than silently hanging with no transcript update.

---

## Day-1 Spike (do this first)

### Task 0: Verify Gemini Live API access and SDK surface

**Objective:** Confirm the exact SDK package, client construction, and websocket method names before
any task below depends on them — this session has NOT independently re-verified current `google-genai`
Live API syntax against live docs, so treat the names below as a best-effort starting point, not
settled fact.

**Files:**
- Create: `spike/live_api_probe.py`

- [ ] **Step 1:** `pip install google-genai python-dotenv`, add `GEMINI_API_KEY` to `.env`.
- [ ] **Step 2:** Write a minimal script that opens a Gemini Live API session (check
  `https://ai.google.dev/gemini-api/docs/live` and `https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api`
  for the current client/session construction — do not guess method names from memory), sends one
  short text turn, and prints the streamed response.
- [ ] **Step 3:** Run it. Expected: a model response printed, confirming auth + the SDK surface work.
- [ ] **Step 4:** Record the confirmed import path, client constructor, and session/event method
  names in `spike/NOTES.md`. Every later task's code must match what you confirmed here, not the
  placeholder names in this prompt.
- [ ] **Step 5:** If a real Gemini Enterprise Agent Platform project isn't reachable yet (pre-
  shortlist, no GCP credits), note that explicitly and confirm the fallback: build against the public
  Gemini API / `google-genai` SDK now, and document in the README that the Agent Platform console
  (ADK Agent Designer/Workflow Builder) integration is the task for the credit-funded build phase.
- [ ] **Step 6:** Commit: `git add spike/ && git commit -m "spike: verify Gemini Live API access"`

---

## Task 1: Synthetic grounding data

**Objective:** Seed a SQLite DB with fake bookings, inventory, and support tickets the agents can
query — this is the "enterprise data" the voice agent grounds answers in.

**Files:**
- Create: `app/db.py`
- Create: `app/seed_data.py`
- Create: `data/shiftdesk.db` (generated, gitignored)
- Test: `tests/test_db.py`

**Interfaces:**
- Produces: `get_booking(booking_id: str) -> dict | None`, `get_inventory_item(sku: str) -> dict | None`,
  `create_ticket(customer_name: str, issue: str) -> str` (returns new ticket id) — later tasks call
  these as the agents' "tools."

- [ ] **Step 1: Write failing test**

```python
def test_get_booking_returns_seeded_row():
    from app.db import get_booking
    booking = get_booking("BK-1001")
    assert booking is not None
    assert booking["status"] in ("confirmed", "pending", "cancelled")
```

- [ ] **Step 2:** Run `pytest tests/test_db.py -v`. Expected: FAIL — `get_booking` not defined.
- [ ] **Step 3:** Implement `app/db.py` (SQLite, tables `bookings(id, customer_name, service, status,
  slot_time)`, `inventory(sku, name, qty_available)`, `tickets(id, customer_name, issue, status,
  created_at)`) and `app/seed_data.py` with at least 20 synthetic rows per table covering each status
  value, plus one Tamil-named and one Hindi-named customer row to exercise multilingual grounding
  later.
- [ ] **Step 4:** Run the test again. Expected: PASS.
- [ ] **Step 5:** Commit.

## Task 2: Conversation context object

**Objective:** A single typed object both agents read/write, so a hand-off is literally passing this
object, not reconstructing state from a transcript summary.

**Files:**
- Create: `app/context.py`
- Test: `tests/test_context.py`

**Interfaces:**
- Produces: `ConversationContext` dataclass with `session_id: str`, `turns: list[dict]` (each
  `{"speaker": "caller"|"agent", "text": str, "ts": float}`), `customer_name: str | None`,
  `detected_language: str`, `sentiment_score: float` (−1..1, updated per turn), `escalated: bool`,
  `escalation_reason: str | None`. Method `add_turn(speaker, text)` appends and returns self.

- [ ] **Step 1: Write failing test**

```python
def test_add_turn_appends_and_preserves_order():
    from app.context import ConversationContext
    ctx = ConversationContext(session_id="s1")
    ctx.add_turn("caller", "my booking is wrong")
    ctx.add_turn("agent", "let me check that")
    assert [t["speaker"] for t in ctx.turns] == ["caller", "agent"]
```

- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement `app/context.py` per the Interfaces block above.
- [ ] **Step 4:** Run, expect PASS.
- [ ] **Step 5:** Commit.

## Task 3: FrontAgent (first-pass intents)

**Objective:** Handle routine intents (booking status, inventory check, raise ticket) using Gemini
function-calling grounded on Task 1's DB functions, writing every turn into the shared context.

**Files:**
- Create: `app/agents/front_agent.py`
- Test: `tests/test_front_agent.py`

**Interfaces:**
- Consumes: `ConversationContext` (Task 2), `get_booking`/`get_inventory_item`/`create_ticket` (Task 1).
- Produces: `FrontAgent.handle_turn(ctx: ConversationContext, caller_text: str) -> str` (agent's
  reply text; also appends both turns to `ctx` and updates `ctx.sentiment_score`).

- [ ] **Step 1: Write failing test** (use a stubbed/mocked model call — do not hit the real API in
  unit tests; see `02-e2e-test-prompt.md` for the live-API path)

```python
def test_handle_turn_answers_booking_status(monkeypatch):
    from app.agents.front_agent import FrontAgent
    from app.context import ConversationContext
    # Seed a known booking via Task 1's seed data, then:
    ctx = ConversationContext(session_id="s1")
    reply = FrontAgent().handle_turn(ctx, "what's the status of booking BK-1001?")
    assert "BK-1001" in ctx.turns[0]["text"]
    assert len(ctx.turns) == 2  # caller turn + agent turn recorded
```

- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement `FrontAgent` using the SDK surface confirmed in Task 0's spike notes.
  Register `get_booking`, `get_inventory_item`, `create_ticket` as callable tools/functions so the
  model's answer traces back to a real DB row (Review Focus item 3). Compute `sentiment_score` with a
  simple heuristic or a second lightweight model call — do not let the function-calling model invent
  the sentiment number; keep it a separate, inspectable computation (same principle as the hackathon
  skill's "LLM may only explain, never invent a number" rule — applies here to sentiment, not just
  forecasts).
- [ ] **Step 4:** Run, expect PASS.
- [ ] **Step 5:** Commit.

## Task 4: Escalation threshold + Orchestrator hand-off

**Objective:** The Orchestrator decides, after each `FrontAgent` turn, whether to hand off to
`EscalationAgent` — the literal PS3 differentiator.

**Files:**
- Create: `app/orchestrator.py`
- Create: `app/agents/escalation_agent.py`
- Test: `tests/test_orchestrator.py`

**Interfaces:**
- Consumes: `FrontAgent.handle_turn` (Task 3), `ConversationContext` (Task 2).
- Produces: `Orchestrator.route_turn(ctx: ConversationContext, caller_text: str) -> tuple[str, bool]`
  (reply text, `did_escalate_this_turn: bool`). `EscalationAgent.handle_turn(ctx, caller_text) -> str`
  has the same shape as `FrontAgent.handle_turn` but its system prompt is built from `ctx.turns` in
  full, so it never asks the caller to repeat themselves (Review Focus item 1).

- [ ] **Step 1: Write failing test**

```python
def test_low_sentiment_triggers_escalation_with_full_context():
    from app.orchestrator import Orchestrator
    from app.context import ConversationContext
    ctx = ConversationContext(session_id="s1")
    ctx.add_turn("caller", "this is the third time I've called about this")
    ctx.sentiment_score = -0.8  # below threshold
    orch = Orchestrator(escalation_threshold=-0.5)
    reply, escalated = orch.route_turn(ctx, "I need this fixed now")
    assert escalated is True
    assert ctx.escalated is True
    assert ctx.escalation_reason is not None
```

- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement `Orchestrator` (threshold constant, default −0.5, as a named constructor
  arg so it's testable) and `EscalationAgent`. The hand-off must pass `ctx` by reference — no
  re-serialization that could drop fields.
- [ ] **Step 4:** Run, expect PASS.
- [ ] **Step 5:** Commit.

## Task 5: FastAPI endpoint + Gemini Live API voice loop

**Objective:** Wire the orchestrator to a live voice session: audio in → transcript → `route_turn` →
Gemini Live API audio out.

**Files:**
- Create: `app/main.py`
- Create: `app/voice_session.py`
- Test: `tests/test_main.py` (HTTP/health-check level; the live audio path is covered in
  `02-e2e-test-prompt.md`, not here — a websocket+real-audio round trip isn't a unit test)

**Interfaces:**
- Consumes: `Orchestrator.route_turn` (Task 4).
- Produces: `GET /health` → `{"status": "ok"}`; `WS /voice/{session_id}` — accepts audio frames,
  streams back Gemini Live API audio + a JSON sidecar message `{"escalated": bool, "transcript": str}`
  per turn so the frontend can render the ESCALATED indicator (Review Focus item 5 — on disconnect,
  send a terminal `{"error": "disconnected"}` sidecar before closing).

- [ ] **Step 1: Write failing test**

```python
def test_health_endpoint():
    from fastapi.testclient import TestClient
    from app.main import app
    client = TestClient(app)
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}
```

- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement `app/main.py` and `app/voice_session.py` using the confirmed Live API
  surface from Task 0. Barge-in: pass through the Live API's native interruption handling rather than
  building a custom one (Review Focus item 4).
- [ ] **Step 4:** Run, expect PASS.
- [ ] **Step 5:** Commit.

## Task 6: Minimal frontend

**Objective:** A static page that captures mic audio, opens the websocket from Task 5, renders the
transcript, and shows a visible "ESCALATED → specialist agent" banner the moment the sidecar message
says `escalated: true`.

**Files:**
- Create: `frontend/index.html`
- Create: `frontend/app.js`

- [ ] **Step 1:** Build the mic-capture + websocket client in `frontend/app.js` (no framework needed).
- [ ] **Step 2:** Render transcript lines and the escalation banner from the sidecar JSON messages.
- [ ] **Step 3:** Manually verify: speak a routine query (should get a FrontAgent answer), then speak
  a frustrated/complex query (should trigger the banner and a context-aware EscalationAgent reply that
  does not ask you to repeat yourself).
- [ ] **Step 4:** Commit.

## Task 7: README + submission pack

**Objective:** A judge-skimmable README that maps straight to the rubric (see hackathon-applications
skill's submission checklist) and names Gemini Live API / the agent-handoff design explicitly in the
first few lines.

**Files:**
- Create: `README.md`, `LICENSE` (MIT), `.env.example`
- Create: `docs/architecture.md` (the hand-off design in prose, matching the diagram 1:1)

- [ ] **Step 1:** Write README with: one-paragraph pitch naming "Gemini Live API" and the two-agent
  hand-off explicitly, architecture diagram + matching prose, setup from a clean clone, demo GIF/link,
  rubric-mapped sections (Use case & impact / Gemini Enterprise capability / Product quality &
  execution / Innovation & presentation).
- [ ] **Step 2:** Add `LICENSE` (MIT) at repo root, attribution "GenOS Team" only.
- [ ] **Step 3:** Run a clean-clone smoke test: `rm -rf node_modules` is N/A here (Python), but do
  re-create the venv from scratch and re-run `pytest` before calling this done.
- [ ] **Step 4:** Run the secret scan: `grep -riE "AIza|sk-|gsk_" .` over the tracked tree — must be
  empty — and confirm `.gitignore` covers `*.db`, `.env`, `spike/NOTES.md` if it ends up holding any
  real key.
- [ ] **Step 5:** Commit.
