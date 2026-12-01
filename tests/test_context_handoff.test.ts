import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ConversationContext } from "../server/context.ts";
import { Orchestrator } from "../server/orchestrator.ts";
import { defaultGeminiGenerateTurn } from "../server/agentRunner.ts";
import {
  cassetteGenerateTurn,
  contextAwarenessScore,
  type ScenarioFixture,
} from "./cassetteRunner.ts";

const scenariosPath = path.resolve(process.cwd(), "tests/fixtures/scenarios.json");
const ALL_SCENARIOS: ScenarioFixture[] = JSON.parse(fs.readFileSync(scenariosPath, "utf8"));
const SCENARIOS = ALL_SCENARIOS.filter((s) => !s.holdout);
const USE_LIVE = process.env.USE_LIVE_GEMINI === "1";
if (USE_LIVE && !process.env.GEMINI_API_KEY) {
  throw new Error(
    "USE_LIVE_GEMINI=1 requires GEMINI_API_KEY to be set — refusing to fall back to cassette replay."
  );
}

test("Test 2: Context-preservation invariant across ALL escalating fixtures (score >= 4)", async () => {
  const runner = USE_LIVE ? defaultGeminiGenerateTurn : cassetteGenerateTurn;
  const escalatingFixtures = SCENARIOS.filter((s) => s.expected_escalation);
  assert.ok(escalatingFixtures.length >= 5, "Expected at least 5 escalating fixtures in corpus");

  const scores: Array<{ id: string; score: number; rationale: string }> = [];

  for (const sc of escalatingFixtures) {
    const ctx = new ConversationContext(`handoff-${sc.id}`);
    const orch = new Orchestrator(-0.5, runner);
    let lastReply = "";
    let escalatedOnAnyTurn = false;

    for (const turnText of sc.turns) {
      const res = await orch.routeTurn(ctx, turnText);
      lastReply = res.reply;
      if (res.didEscalateThisTurn || ctx.escalated) {
        escalatedOnAnyTurn = true;
      }
    }

    assert.equal(escalatedOnAnyTurn, true, `${sc.id} did not escalate`);
    assert.equal(ctx.escalated, true, `${sc.id} context.escalated flag must be true`);
    assert.ok(ctx.escalationReason, `${sc.id} escalationReason must be populated`);
    assert.equal(ctx.activeAgent, "escalation", `${sc.id} activeAgent must switch to escalation`);

    const graded = await contextAwarenessScore(
      lastReply,
      ctx,
      sc.expected_issue_terms ?? [],
      USE_LIVE
    );
    scores.push({ id: sc.id, score: graded.score, rationale: graded.rationale });

    assert.ok(
      graded.score >= 4,
      `${sc.id} failed context awareness score (${graded.score}/5): ${graded.rationale} | reply="${lastReply}"`
    );
  }

  console.log("[Test 2] Context-awareness distribution:", scores);
});
