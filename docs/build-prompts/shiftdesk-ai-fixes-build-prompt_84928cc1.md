# ShiftDesk AI — Fix & Enhancement Build Prompt

> For the executing agent: this is a FIX pass against an EXISTING, working repo
> (https://github.com/Nagaraj1399/shiftdesk-ai), not a greenfield build. Do not
> rewrite working code. The test suite (`npm test`, 22 fixtures, 9/9 gates
> passing) and the architecture (Orchestrator / FrontAgent / EscalationAgent /
> ConversationContext / SQLite grounding) are correct and must not regress.
> Every task below is independently shippable — commit after each one, and
> re-run `npm test` before and after every task to prove you didn't break
> anything that was already working.

## Why these tasks (verified against the live repo, not assumed)

The build is functionally strong: 22 test fixtures, all 9 evaluation gates
passing, a well-documented README with real architecture diagrams. But a
direct audit of the live repo and GitHub API found concrete gaps between what
the build prompt asked for and what shipped. This prompt closes those gaps in
priority order — compliance/risk first, then features that raise the ceiling.

## Global constraints (same as the original build — do not relax these)

- No real buyer/customer/citizen data — synthetic fixtures only.
- Never attribute to a real personal name anywhere — "GenOS Team" only.
- All secrets load from a gitignored `.env`; `.env.example` lists every key
  name with no values.
- MIT `LICENSE` stays at repo root.
- Run the secret scan (`grep -riE "AIza|sk-|gsk_" .` over tracked files) after
  every task — must stay empty.

---

## Task 1 (do first, outside the codebase): Flip repo visibility to private

Not a code task. The repo is currently **public** on GitHub, which violates
the original build prompt's own rule ("repo stays private until ~2 days before
the idea-submission deadline"). Make the repo private now via GitHub settings
or `gh repo edit Nagaraj1399/shiftdesk-ai --visibility private`. Flip it back
to public only ~2 days before the actual submission deadline.

## Task 2: Real live-Gemini verification pass (highest-risk gap)

**Files:** `tests/generate_report.ts`, `tests/REPORT.md`, new `docs/LIVE_VERIFICATION.md`

Every one of the current 9 "PASS" gates in `tests/REPORT.md` runs against
`cassetteRunner.ts` — scripted, mocked model responses. That proves the test
harness is internally consistent; it does **not** prove the real Gemini Live
API actually escalates correctly, preserves context, or avoids hallucination
when talking to the real model.

- [ ] Obtain a real `GEMINI_API_KEY`, put it in a local (gitignored) `.env`.
- [ ] Run `USE_LIVE_GEMINI=1 npm test` (the script already exists per
      `package.json` — confirm it actually drives `agentRunner.ts` through the
      real `@google/genai` client, not silently falling back to the cassette).
- [ ] Record the **real** pass/fail/latency/token numbers from this live run
      in a new `docs/LIVE_VERIFICATION.md` — do not overwrite the cassette
      numbers in `tests/REPORT.md`; keep both, clearly labeled "Cassette
      (deterministic CI)" vs "Live Gemini (verified <date>)".
- [ ] If any fixture fails live that passed on cassette, fix the root cause
      (prompt, function-calling schema, or sentiment threshold) — do not loosen
      the test's assertion to make it pass.
- [ ] Manually speak at least 2 scenarios through the real browser voice UI
      end-to-end (one routine, one that should escalate) and screen-record it.

**Acceptance:** `docs/LIVE_VERIFICATION.md` exists with real timestamps and
real numbers from an actual `@google/genai` call, distinct from the cassette
numbers already in `tests/REPORT.md`.

## Task 3: Demo video/GIF in the README

**Files:** `README.md`, `docs/demo.gif` or a hosted video link

The original build prompt required a demo GIF/link; the README currently has
none.

- [ ] Record a 60-90s screen capture: open the app, type/speak a routine
      booking query (grounded reply), then a frustrated repeat-caller query
      (watch the `ESCALATED` banner fire and the EscalationAgent open without
      asking the caller to repeat themselves).
- [ ] Either embed a GIF at `docs/demo.gif` (keep it under a few MB) or upload
      to YouTube/Loom and link it in a new "## Demo" section right after the
      title, before "Use Case & Impact" — judges should see it in the first
      scroll.

**Acceptance:** README has a `## Demo` section near the top with a working
embedded GIF or video link that shows the actual escalation hand-off, not just
a static screenshot.

## Task 4: Docker setup for one-command judge reproducibility

**Files:** `Dockerfile`, `docker-compose.yml`, update `README.md` Quickstart

Currently requires `npm install` + manual `.env` editing. Not required by the
original spec, but removes all judge friction.

- [ ] `Dockerfile`: multi-stage Node 22 build, `npm ci`, `npm run build`,
      serve via `npm run dev` or the production server entry.
- [ ] `docker-compose.yml`: single service, expose port 3000, mount `.env` via
      `env_file` (optional — must still be able to start without it).
- [ ] Verify from a clean clone with **no `.env` file present**:
      `docker compose up` boots and the app's main screen renders, with any
      Gemini-dependent feature showing the existing graceful
      "GEMINI_API_KEY is not configured" state instead of crashing.
- [ ] Add a "Quickstart (Docker)" subsection above the existing npm-based
      Quickstart in the README.

**Acceptance:** `rm -rf node_modules data && docker compose up` on a clean
clone, no `.env`, serves the app on `localhost:3000` without errors.

## Task 5: Barge-in Playwright test (claimed in README, not yet tested)

**Files:** `e2e/test_voice_flow.spec.ts`

The README and `voiceSession.ts` both describe native barge-in handling
(`serverContent.interrupted`), but the current Playwright notes only cover
routine queries, the escalation banner, and WS disconnect recovery — no
scripted interruption scenario.

- [ ] Add a scenario: start a fake-mic agent response, inject a second
      fake-mic input mid-playback, assert the audio playback queue is flushed
      (no overlapping audio) and the session continues listening — not that it
      silently drops the turn.
- [ ] Add the result to `tests/REPORT.md`'s gate table as a new row
      ("Test 7: Barge-In Interruption").

**Acceptance:** new Playwright test passes and is listed in the report table
with a real measured result, not a placeholder.

## Task 6: Verify spoken Tamil/Hindi, not just text fixtures

**Files:** `docs/LIVE_VERIFICATION.md` (append to Task 2's file)

`SC-06-code-switched-tamil-english` and `SC-18-hindi-frustration-escalation`
are currently verified as **text** fixtures through cassette replay only.
Multilingual handling is a headline README claim — verify it with actual
speech.

- [ ] Manually speak one Tamil-English code-switched booking query and one
      Hindi frustrated-caller query through the live browser voice UI.
- [ ] Confirm `detectedLanguage` in the context inspector matches, and the
      grounded reply / escalation behaves as the text fixture predicts.
- [ ] Record pass/fail in `docs/LIVE_VERIFICATION.md`.

**Acceptance:** at least 2 real spoken multilingual runs documented with
outcome, not just text-fixture cassette results.

## Task 7: Durable public hosting

Not a code task, but needed before submission. The only current public link is
a disposable sandbox that auto-suspends after ~30 min idle and dies after 8h.

- [ ] Deploy to a persistent free-tier host (Render, Fly.io, Railway) with the
      real `GEMINI_API_KEY` set as a platform secret (never committed).
- [ ] Confirm the deployed URL survives a cold start after 10+ minutes idle
      and still serves correctly.
- [ ] Put the durable URL in the README under the Demo section from Task 3.

**Acceptance:** a URL that works on demand, any time, without you keeping a
local process alive.

## Task 8: Reduce self-scoring circularity in the evaluation report

**Files:** `tests/generate_report.ts`, `tests/REPORT.md`

The same author wrote both the fixture expected-labels and the scoring rubric
(`cassetteRunner.ts`'s context-awareness scorer) that grades them — a
skeptical judge may flag 100%-everywhere as the test grading itself. Task 2's
live-Gemini pass is the main mitigation; additionally:

- [ ] Add 2-3 new fixtures you did NOT design the rubric around — pull
      realistic, messy caller phrasing you haven't tuned the sentiment/
      extraction rules against — and report their result honestly even if it's
      not 100%.
- [ ] If any new fixture fails, note it in the README as a known limitation
      rather than silently dropping it from the corpus.

**Acceptance:** `tests/REPORT.md` shows at least one fixture added after the
original rubric was finalized, with an honestly reported result.

---

## Priority if time is short

Do Task 1 (private repo) immediately — it's a one-command fix for a live rule
violation. Then Task 2 (real Gemini verification) — it's the only gap that
could make a live demo fail in front of judges. Tasks 3/4/7 are what make the
submission easy to evaluate. Tasks 5/6/8 raise credibility but matter less
than a working, honestly-reported demo.
