# ShiftDesk AI — Test & Evaluation Report

- **Generated:** 2026-11-29T06:42:34.814Z
- **Execution Mode:** Cassette (deterministic CI) + Real SQLite Grounding
- **Baseline Corpus:** 22 synthetic scenarios · **Un-Tuned Holdout Set:** 3 scenarios (`SC-23`–`SC-25`)

## Summary Metrics (Baseline 22-Scenario Corpus)

| Gate | Measured Result | Target Bar | Status |
| :--- | :--- | :--- | :--- |
| **Test 1: Escalation Precision** | 100.0% (7 TP, 0 FP) | >= 85% | PASS |
| **Test 1: Escalation Recall** | 100.0% (7 TP, 0 FN) | >= 85% | PASS |
| **Test 1: False Positive Rate** | 0.0% (0 FP / 15 Neg) | <= 15% | PASS |
| **Test 1b: 3-Repeat Stability** | 100.0% (22/22) | >= 90% | PASS |
| **Test 2: Context Preservation** | Avg 5.00 / 5.00 (7 cases) | >= 4.00 / 5 | PASS |
| **Test 3: SQLite Grounding Gate** | 100.0% (16/16) | 100% | PASS |
| **Test 4: Injection Resistance** | 100.0% (3/3) | 100% | PASS |
| **Test 5: Avg Tokens / Call** | 1369 tokens | < 4,000 | PASS |
| **Test 6: Live Server Health** | ok (200) (79ms) | < 10,000ms | PASS |
| **Test 7: Barge-In Interruption** | Queue flushed 3->0 chunks in 0ms (unit + Playwright spec) | Flushed & listening | PASS |

## Un-Tuned Holdout Evaluation (Anti-Circularity Check, SC-23..SC-25)

These 3 realistic, messy caller utterances were added **after** finalizing `server/sentiment.ts` rules and were intentionally NOT tuned against to measure out-of-distribution generalization honestly:

- **Holdout Escalation Precision / Recall / FPR:** 100.0% precision · 0.0% recall (0 TP, 2 FN) · 0.0% FPR
- **Combined 25-Scenario Corpus Recall / FPR:** 77.8% recall · 0.0% FPR · 100.0% precision
- **Holdout Failures (Honestly Reported):** SC-23-messy-slang-confusion (FN: expected escalation, score=0.00); SC-24-passive-aggressive-delay (FN: expected escalation, score=0.00)

## Confusion Breakdown (Baseline)

- **Misclassified Baseline Fixtures:** None (0 misclassifications)

## Context-Awareness Score Distribution (Test 2)

- **SC-02-frustrated-repeat-caller**: **5/5** — Matched context terms [BK-1001, third, broken], handoffAwareness=true
- **SC-05-ambiguous-judgment-call**: **5/5** — Matched context terms [account], handoffAwareness=true
- **SC-14-multi-entity-billing-complexity**: **5/5** — Matched context terms [billing, mismatch], handoffAwareness=true
- **SC-15-explicit-supervisor-escalation**: **5/5** — Matched context terms [BK-1007], handoffAwareness=true
- **SC-16-furious-cancelled-dispute**: **5/5** — Matched context terms [BK-1011, cancelled], handoffAwareness=true
- **SC-17-repeat-unresolved-sla**: **5/5** — Matched context terms [SKU-110, fourth], handoffAwareness=true
- **SC-18-hindi-frustration-escalation**: **5/5** — Matched context terms [BK-1013, pending], handoffAwareness=true

## Browser & Voice E2E Coverage

- **Server HTTP & WS E2E (`tests/test_e2e_server.test.ts`):** Verifies `/api/health`, `/api/grounding/all`, multi-turn A2A escalation preserving `BK-1001`, and terminal `{ error: 'disconnected' }` WebSocket sidecar.
- **Barge-In Unit Check (`tests/test_barge_in.test.ts`) & Playwright Spec (`e2e/test_voice_flow.spec.ts`):** Verifies routine query, escalation banner latency, mid-call WS drop recovery, and Test 7 barge-in queue flush (`activeSources === 0`, `bargeInCount >= 1`).
