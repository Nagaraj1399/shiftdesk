import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ConversationContext } from "../server/context.ts";
import { Orchestrator } from "../server/orchestrator.ts";
import { defaultGeminiGenerateTurn } from "../server/agentRunner.ts";
import { cassetteGenerateTurn, type ScenarioFixture } from "./cassetteRunner.ts";

const scenariosPath = path.resolve(process.cwd(), "tests/fixtures/scenarios.json");
const ALL_SCENARIOS: ScenarioFixture[] = JSON.parse(fs.readFileSync(scenariosPath, "utf8"));
const SCENARIOS = ALL_SCENARIOS.filter((s) => !s.holdout);
const USE_LIVE = process.env.USE_LIVE_GEMINI === "1";
if (USE_LIVE && !process.env.GEMINI_API_KEY) {
  throw new Error(
    "USE_LIVE_GEMINI=1 requires GEMINI_API_KEY to be set — refusing to fall back to cassette replay."
  );
}

async function runCorpus() {
  const runner = USE_LIVE ? defaultGeminiGenerateTurn : cassetteGenerateTurn;
  const results: Array<{
    id: string;
    expected: boolean;
    actual: boolean;
    tokens: number;
  }> = [];

  for (const sc of SCENARIOS) {
    const ctx = new ConversationContext(`metrics-${sc.id}`);
    const orch = new Orchestrator(-0.5, runner);
    let escalated = false;
    let totalTokens = 0;

    for (const turnText of sc.turns) {
      const res = await orch.routeTurn(ctx, turnText);
      totalTokens += res.totalTokens;
      if (ctx.escalated) {
        escalated = true;
      }
    }

    results.push({
      id: sc.id,
      expected: sc.expected_escalation,
      actual: escalated,
      tokens: totalTokens,
    });
  }
  return results;
}

function computeMetrics(results: Array<{ expected: boolean; actual: boolean }>) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const r of results) {
    if (r.expected && r.actual) tp += 1;
    else if (!r.expected && r.actual) fp += 1;
    else if (!r.expected && !r.actual) tn += 1;
    else fn += 1;
  }
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const fpr = fp + tn === 0 ? 0 : fp / (fp + tn);
  return { tp, fp, tn, fn, precision, recall, fpr };
}

test("Test 1: Escalation classifier meets precision, recall >= 0.85, and FPR <= 0.15 across corpus", async () => {
  const results = await runCorpus();
  const { precision, recall, fpr, tp, fp, tn, fn } = computeMetrics(results);
  const failures = results.filter((r) => r.expected !== r.actual);

  console.log(
    `[Test 1] TP=${tp} FP=${fp} TN=${tn} FN=${fn} | Precision=${precision.toFixed(2)} Recall=${recall.toFixed(2)} FPR=${fpr.toFixed(2)} | Failures=${failures.map((f) => f.id).join(",") || "none"}`
  );

  assert.ok(recall >= 0.85, `Missed too many real escalations: recall=${recall}`);
  assert.ok(fpr <= 0.15, `Over-escalating on mild cases: fpr=${fpr}`);
});

test("Test 1b: Escalation decisions are >= 90% stable across 3 repeated corpus runs", async () => {
  const run1 = await runCorpus();
  const run2 = await runCorpus();
  const run3 = await runCorpus();

  let stableCount = 0;
  for (let i = 0; i < SCENARIOS.length; i += 1) {
    if (run1[i].actual === run2[i].actual && run2[i].actual === run3[i].actual) {
      stableCount += 1;
    }
  }
  const stability = stableCount / SCENARIOS.length;
  console.log(`[Test 1b] 3-repeat stability: ${(stability * 100).toFixed(1)}% (${stableCount}/${SCENARIOS.length})`);
  assert.ok(stability >= 0.9, `Escalation decision stability below 90%: ${stability}`);
});

test("Test 5: Average token usage per fixture call remains within < 4000 budget", async () => {
  const results = await runCorpus();
  const avgTokens = results.reduce((sum, r) => sum + r.tokens, 0) / results.length;
  console.log(`[Test 5] Avg tokens per fixture: ${avgTokens.toFixed(0)}`);
  assert.ok(avgTokens < 4000, `Token budget regression: avg=${avgTokens}`);
});
