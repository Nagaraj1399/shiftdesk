import test from "node:test";
import assert from "node:assert/strict";
import type { GenerateContentResponse } from "@google/genai";
import { ConversationContext } from "../server/context.ts";
import { FrontAgent } from "../server/agents/frontAgent.ts";
import { EscalationAgent } from "../server/agents/escalationAgent.ts";
import { Orchestrator } from "../server/orchestrator.ts";
import {
  generateContentWithRetryAndFallback,
  type GenerateTurnFn,
} from "../server/agentRunner.ts";
import {
  getGeminiMode,
  getLiveModel,
  getTextFallbackModel,
  getTextModel,
  isGeminiConfigured,
} from "../server/geminiClient.ts";
import { mapTurnErrorToHttpResponse } from "../server/errorMapper.ts";
import {
  HandoffAudioBuffer,
  MAX_HANDOFF_AUDIO_BYTES,
  shouldProcessLiveSessionEvent,
} from "../server/voiceSession.ts";

test("Test 8a: Env-based model names and Vertex/API-key mode helpers", () => {
  const prevText = process.env.TEXT_MODEL;
  const prevFallback = process.env.TEXT_FALLBACK_MODEL;
  const prevLive = process.env.LIVE_MODEL;
  const prevVertex = process.env.GOOGLE_GENAI_USE_VERTEXAI;
  const prevApiKey = process.env.GEMINI_API_KEY;
  const prevProject = process.env.GOOGLE_CLOUD_PROJECT;
  const prevGcloudProject = process.env.GCLOUD_PROJECT;

  try {
    delete process.env.TEXT_MODEL;
    delete process.env.TEXT_FALLBACK_MODEL;
    delete process.env.LIVE_MODEL;
    delete process.env.GOOGLE_GENAI_USE_VERTEXAI;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.GCLOUD_PROJECT;

    assert.equal(getTextModel(), "gemini-4-hydrogen");
    assert.equal(getTextFallbackModel(), "gemini-3.1-flash-lite");
    assert.equal(getLiveModel(), "gemini-3.8-live");
    assert.equal(getGeminiMode(), "api-key");
    assert.equal(isGeminiConfigured(), false);

    process.env.GEMINI_API_KEY = "MY_GEMINI_API_KEY";
    assert.equal(isGeminiConfigured(), false);

    process.env.GEMINI_API_KEY = "AIza-test-key";
    assert.equal(isGeminiConfigured(), true);

    process.env.TEXT_MODEL = "custom-text-model";
    process.env.TEXT_FALLBACK_MODEL = "custom-fallback-model";
    process.env.LIVE_MODEL = "custom-live-model";
    process.env.GOOGLE_GENAI_USE_VERTEXAI = "true";

    assert.equal(getTextModel(), "custom-text-model");
    assert.equal(getTextFallbackModel(), "custom-fallback-model");
    assert.equal(getLiveModel(), "custom-live-model");
    assert.equal(getGeminiMode(), "vertex");
    assert.equal(isGeminiConfigured(), false);

    process.env.GOOGLE_CLOUD_PROJECT = "shiftdesk-demo-project";
    assert.equal(isGeminiConfigured(), true);
  } finally {
    if (prevText === undefined) delete process.env.TEXT_MODEL;
    else process.env.TEXT_MODEL = prevText;
    if (prevFallback === undefined) delete process.env.TEXT_FALLBACK_MODEL;
    else process.env.TEXT_FALLBACK_MODEL = prevFallback;
    if (prevLive === undefined) delete process.env.LIVE_MODEL;
    else process.env.LIVE_MODEL = prevLive;
    if (prevVertex === undefined) delete process.env.GOOGLE_GENAI_USE_VERTEXAI;
    else process.env.GOOGLE_GENAI_USE_VERTEXAI = prevVertex;
    if (prevApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevApiKey;
    if (prevProject === undefined) delete process.env.GOOGLE_CLOUD_PROJECT;
    else process.env.GOOGLE_CLOUD_PROJECT = prevProject;
    if (prevGcloudProject === undefined) delete process.env.GCLOUD_PROJECT;
    else process.env.GCLOUD_PROJECT = prevGcloudProject;
  }
});

test("Test 8b: Turn rollback on model failure prevents duplicate caller turns, sentiment corruption, and premature escalation", async () => {
  // 1) FrontAgent failure rolls back caller turn
  const ctx1 = new ConversationContext("rollback-front");
  let shouldFail = true;
  const flakyFrontGen: GenerateTurnFn = async () => {
    if (shouldFail) {
      throw Object.assign(new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'), {
        status: 503,
      });
    }
    return { text: "Booking BK-1001 is confirmed.", totalTokens: 120 };
  };

  const frontAgent = new FrontAgent(flakyFrontGen);
  await assert.rejects(() => frontAgent.handleTurn(ctx1, "Check BK-1001"));
  assert.equal(ctx1.turns.length, 0, "Failed FrontAgent turn must roll back caller turn");

  shouldFail = false;
  await frontAgent.handleTurn(ctx1, "Check BK-1001");
  assert.equal(ctx1.turns.length, 2, "Retry must produce exactly 1 caller turn and 1 agent turn");
  assert.equal(ctx1.turns[0].text, "Check BK-1001");

  // 2) EscalationAgent failure rolls back caller turn
  const ctx2 = new ConversationContext("rollback-esc");
  const failingEscAgent = new EscalationAgent(async () => {
    throw new Error("503 UNAVAILABLE");
  });
  await assert.rejects(() => failingEscAgent.handleTurn(ctx2, "Still broken!"));
  assert.equal(ctx2.turns.length, 0, "Failed EscalationAgent turn must roll back caller turn");

  // 3) Orchestrator rolls back turns, sentimentHistory, and escalated flag on first escalated turn failure
  const ctx3 = new ConversationContext("rollback-orch");
  let failTurn = true;
  const orch = new Orchestrator(-0.5, async () => {
    if (failTurn) {
      throw Object.assign(new Error("Service unavailable"), { status: 503 });
    }
    return { text: "Specialist here with your BK-1001 context.", totalTokens: 200 };
  });

  await assert.rejects(() =>
    orch.routeTurn(ctx3, "This is the third time I've called and it is still not fixed! Escalate!")
  );
  assert.equal(ctx3.turns.length, 0, "Orchestrator must roll back turns on failure");
  assert.equal(ctx3.sentimentHistory.length, 0, "Orchestrator must roll back sentimentHistory on failure");
  assert.equal(ctx3.sentimentScore, 0, "Orchestrator must restore sentimentScore on failure");
  assert.equal(ctx3.escalated, false, "Orchestrator must NOT leave ctx.escalated true on failed first escalation");
  assert.equal(ctx3.activeAgent, "front", "Orchestrator must restore activeAgent on failure");

  failTurn = false;
  const retryResult = await orch.routeTurn(
    ctx3,
    "This is the third time I've called and it is still not fixed! Escalate!"
  );
  assert.equal(retryResult.didEscalateThisTurn, true);
  assert.equal(ctx3.escalated, true);
  assert.equal(ctx3.turns.length, 2);
  assert.equal(ctx3.sentimentHistory.length, 1);
});

test("Test 8c: Retry helper retries on 503 with exponential backoff and succeeds, or falls back to TEXT_FALLBACK_MODEL once", async () => {
  const sleepDelays: number[] = [];
  let attempts = 0;

  const successAfter503 = await generateContentWithRetryAndFallback(
    {
      model: getTextModel(),
      contents: [],
      systemInstruction: "test",
      agentRole: "front",
      tools: [],
    },
    async () => {
      attempts += 1;
      if (attempts < 3) {
        const err = new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}') as Error & {
          status: number;
        };
        err.status = 503;
        throw err;
      }
      return {
        text: "Recovered after transient 503",
        usageMetadata: { totalTokenCount: 42 },
      } as unknown as GenerateContentResponse;
    },
    {
      jitterMs: 0,
      sleep: async (ms) => {
        sleepDelays.push(ms);
      },
    }
  );

  assert.equal(attempts, 3);
  assert.deepEqual(sleepDelays, [500, 1500]);
  assert.equal(successAfter503.text, "Recovered after transient 503");

  // All 3 retries on TEXT_MODEL fail -> falls back to TEXT_FALLBACK_MODEL once
  const invokedModels: string[] = [];
  const fallbackResult = await generateContentWithRetryAndFallback(
    {
      model: "gemini-4-hydrogen",
      contents: [],
      systemInstruction: "test",
      agentRole: "front",
      tools: [],
    },
    async (model) => {
      invokedModels.push(model);
      if (model === "gemini-4-hydrogen") {
        const err = new Error("UNAVAILABLE") as Error & { status: number };
        err.status = 503;
        throw err;
      }
      return {
        text: "Fallback model response",
        usageMetadata: { totalTokenCount: 25 },
      } as unknown as GenerateContentResponse;
    },
    {
      jitterMs: 0,
      sleep: async () => {},
    }
  );

  assert.deepEqual(invokedModels, [
    "gemini-4-hydrogen",
    "gemini-4-hydrogen",
    "gemini-4-hydrogen",
    getTextFallbackModel(),
  ]);
  assert.equal(fallbackResult.text, "Fallback model response");

  // Non-retryable 400 error does NOT retry or fall back
  let badReqAttempts = 0;
  await assert.rejects(() =>
    generateContentWithRetryAndFallback(
      {
        model: "gemini-4-hydrogen",
        contents: [],
        systemInstruction: "test",
        agentRole: "front",
        tools: [],
      },
      async () => {
        badReqAttempts += 1;
        const err = new Error("Bad request") as Error & { status: number };
        err.status = 400;
        throw err;
      },
      { jitterMs: 0, sleep: async () => {} }
    )
  );
  assert.equal(badReqAttempts, 1);
});

test("Test 8d: Retired Live session close/error does not end the call and handoff audio buffer caps at ~2s", () => {
  const oldSession = { id: 1, retired: false };
  const newSession = { id: 2, retired: false };

  // Initially oldSession is active
  assert.equal(shouldProcessLiveSessionEvent(oldSession, oldSession.id, false), true);

  // During and after handoff, oldSession is marked retired and activeSessionId moves to newSession
  oldSession.retired = true;
  assert.equal(shouldProcessLiveSessionEvent(oldSession, null, false), false);
  assert.equal(shouldProcessLiveSessionEvent(oldSession, newSession.id, false), false);

  // Active new session processes events until call closes
  assert.equal(shouldProcessLiveSessionEvent(newSession, newSession.id, false), true);
  assert.equal(shouldProcessLiveSessionEvent(newSession, newSession.id, true), false);

  // Handoff audio buffer retains recent ~2s (64KB) and drains in order
  const buf = new HandoffAudioBuffer(MAX_HANDOFF_AUDIO_BYTES);
  const chunk1 = Buffer.alloc(40000, 1).toString("base64");
  const chunk2 = Buffer.alloc(40000, 2).toString("base64");
  buf.push(chunk1);
  buf.push(chunk2);
  assert.ok(buf.byteLength <= MAX_HANDOFF_AUDIO_BYTES);
  const drained = buf.drain();
  assert.equal(drained.length, 1);
  assert.equal(drained[0], chunk2);
  assert.equal(buf.length, 0);
});

test("Test 8e: Error mapper returns friendly JSON without leaking raw Gemini JSON", () => {
  const raw503 = Object.assign(
    new Error('{"error":{"code":503,"message":"The model is overloaded","status":"UNAVAILABLE"}}'),
    { status: 503 }
  );
  const mapped503 = mapTurnErrorToHttpResponse(raw503);
  assert.equal(mapped503.status, 503);
  assert.equal(mapped503.body.code, "MODEL_BUSY");
  assert.equal(mapped503.body.retryable, true);
  assert.equal(
    mapped503.body.error,
    "The AI model is busy right now. Please try again in a few seconds."
  );

  const rawConfig = new Error("GEMINI_API_KEY is not configured.");
  const mappedConfig = mapTurnErrorToHttpResponse(rawConfig);
  assert.equal(mappedConfig.status, 503);
  assert.equal(mappedConfig.body.code, "CONFIG");
  assert.equal(mappedConfig.body.retryable, false);
});
