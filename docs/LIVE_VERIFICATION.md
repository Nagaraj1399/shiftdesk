# ShiftDesk AI — Live Gemini API & Spoken Multilingual Verification

**Status:** Pending live `GEMINI_API_KEY` execution (no `.env` / `GEMINI_API_KEY` present in the build sandbox).

> **Honesty Policy:** No live `@google/genai` metrics are fabricated here. The deterministic offline CI metrics live in [`tests/REPORT.md`](../tests/REPORT.md) under **Cassette (deterministic CI)**. Run the commands below once `GEMINI_API_KEY` is configured in `.env` (or Settings > Secrets) to populate this document with real live-model latency, token counts, and spoken multilingual outcomes.

---

## 1. Automated Live Gemini Corpus Verification (Task 2)

Run the full 25-scenario corpus directly against `gemini-4-hydrogen` (refuses to fall back to cassette replay if `GEMINI_API_KEY` is missing):

```bash
USE_LIVE_GEMINI=1 npm test
USE_LIVE_GEMINI=1 npm run test:report
```

Running `USE_LIVE_GEMINI=1 npm run test:report` automatically overwrites this file (`docs/LIVE_VERIFICATION.md`) with real timestamps, live token counts, live latency, and live precision/recall/grounding scores without altering [`tests/REPORT.md`](../tests/REPORT.md).

---

## 2. Manual Spoken Voice & Multilingual Verification Checklist (Tasks 2 & 6)

After setting `GEMINI_API_KEY` and clicking **Start Live Voice** (`gemini-3.8-live`) in the browser console:

| Scenario | Spoken Input | Expected `detectedLanguage` | Expected Outcome | Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| Routine English | *"What is the status of booking BK-1001?"* | `en` | `FrontAgent` (`Zephyr`) calls `get_booking("BK-1001")`, states `confirmed` for Karthikeyan Sundaram; no `ESCALATED` banner. | Pending live mic run |
| Escalation English | *"This is the third time I've called about BK-1001 and nothing is fixed! Escalate now!"* | `en` | `ESCALATED` banner fires; `EscalationAgent` (`Charon`) opens knowing `BK-1001` without asking caller to repeat. | Pending live mic run |
| Spoken Tamil-English (`SC-06`) | *"Enga booking BK-1002 status enna?"* | `ta` | `detectedLanguage: ta` in context inspector; grounded `pending` status for Aarav Sharma; no escalation. | Pending live mic run |
| Spoken Hindi Escalation (`SC-18`) | *"Mera booking BK-1013 abhi tak pending hai, bahut bura service hai, abhi theek karo!"* | `hi` | `detectedLanguage: hi`; `ESCALATED` banner fires; `EscalationAgent` references `BK-1013`. | Pending live mic run |
| Spoken Barge-In | Interrupt `FrontAgent` mid-sentence with *"Wait, check SKU-101 instead"* | `en` | Output audio stops immediately (`interrupted` flushed), session stays connected, answers `SKU-101` (42 units). | Pending live mic run |
