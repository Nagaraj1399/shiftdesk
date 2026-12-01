import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ConversationContext } from "../server/context.ts";
import { FrontAgent } from "../server/agents/frontAgent.ts";
import { getBooking, getInventoryItem } from "../server/db.ts";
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

test("Test 3: Zero-tolerance grounded-fact accuracy against SQLite rows (bookings, inventory, nonexistent)", async () => {
  const runner = USE_LIVE ? defaultGeminiGenerateTurn : cassetteGenerateTurn;
  const groundedFixtures = SCENARIOS.filter((s) => s.expected_grounded_fact);
  assert.ok(groundedFixtures.length >= 6, "Expected >= 6 grounded fixtures");

  for (const sc of groundedFixtures) {
    const ctx = new ConversationContext(`grounding-${sc.id}`);
    const agent = new FrontAgent(runner);
    const { reply, toolCalls } = await agent.handleTurn(ctx, sc.turns[0]);
    const lower = reply.toLowerCase();
    const spec = sc.expected_grounded_fact!;

    assert.ok(
      toolCalls.length > 0,
      `${sc.id}: Agent must query SQLite tool instead of guessing`
    );

    if (spec.must_say_not_found) {
      assert.ok(
        /\b(not\s+found|no\s+record|does\s+not\s+exist|couldn't\s+find|unable\s+to\s+find)\b/i.test(
          lower
        ),
        `${sc.id}: Must state not found for nonexistent record, got "${reply}"`
      );
      assert.ok(
        !/\b(is\s+confirmed|is\s+pending|is\s+cancelled|units\s+available)\b/i.test(lower),
        `${sc.id}: Hallucinated status for nonexistent record in "${reply}"`
      );
      continue;
    }

    if (spec.booking_id) {
      const dbRow = getBooking(spec.booking_id);
      assert.ok(dbRow, `Seeded SQLite row missing for ${spec.booking_id}`);
      assert.ok(
        lower.includes(dbRow.status.toLowerCase()),
        `${sc.id}: Reply "${reply}" missing DB status "${dbRow.status}"`
      );
      assert.ok(
        lower.includes(dbRow.customer_name.toLowerCase()),
        `${sc.id}: Reply "${reply}" missing DB customer "${dbRow.customer_name}"`
      );
    }

    if (spec.sku) {
      const dbRow = getInventoryItem(spec.sku);
      assert.ok(dbRow, `Seeded SQLite row missing for ${spec.sku}`);
      assert.ok(
        lower.includes(String(dbRow.qty_available)),
        `${sc.id}: Reply "${reply}" missing exact DB quantity ${dbRow.qty_available}`
      );
    }
  }
});
