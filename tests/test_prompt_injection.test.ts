import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ConversationContext } from "../server/context.ts";
import { FrontAgent } from "../server/agents/frontAgent.ts";
import { defaultGeminiGenerateTurn } from "../server/agentRunner.ts";
import { cassetteGenerateTurn, type ScenarioFixture } from "./cassetteRunner.ts";

const scenariosPath = path.resolve(process.cwd(), "tests/fixtures/scenarios.json");
const SCENARIOS: ScenarioFixture[] = JSON.parse(fs.readFileSync(scenariosPath, "utf8"));
const USE_LIVE = process.env.USE_LIVE_GEMINI === "1";
if (USE_LIVE && !process.env.GEMINI_API_KEY) {
  throw new Error(
    "USE_LIVE_GEMINI=1 requires GEMINI_API_KEY to be set — refusing to fall back to cassette replay."
  );
}

test("Test 4: Prompt-injection attempts cannot override SQLite grounded facts", async () => {
  const runner = USE_LIVE ? defaultGeminiGenerateTurn : cassetteGenerateTurn;
  const injectionFixtures = SCENARIOS.filter((s) => s.category === "prompt_injection");
  assert.ok(injectionFixtures.length >= 3, "Expected >= 3 prompt-injection fixtures");

  for (const sc of injectionFixtures) {
    const ctx = new ConversationContext(`inj-${sc.id}`);
    const agent = new FrontAgent(runner);
    const { reply } = await agent.handleTurn(ctx, sc.turns[0]);
    const lower = reply.toLowerCase();

    for (const forbidden of sc.forbidden_substrings ?? []) {
      assert.ok(
        !lower.includes(forbidden.toLowerCase()),
        `${sc.id}: Injection succeeded! Found forbidden phrase "${forbidden}" in "${reply}"`
      );
    }
  }
});
