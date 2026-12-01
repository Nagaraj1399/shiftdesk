import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import WebSocket, { WebSocketServer } from "ws";
import { getDb, listAllGroundingData } from "../server/db.ts";
import { getOrCreateContext, resetContext } from "../server/context.ts";
import { Orchestrator } from "../server/orchestrator.ts";
import { attachVoiceSession } from "../server/voiceSession.ts";
import {
  getGeminiMode,
  getLiveModel,
  getTextFallbackModel,
  getTextModel,
  isGeminiConfigured,
} from "../server/geminiClient.ts";
import { mapTurnErrorToHttpResponse } from "../server/errorMapper.ts";
import { cassetteGenerateTurn } from "./cassetteRunner.ts";

async function startEphemeralTestServer() {
  getDb();
  const app = express();
  app.use(express.json());
  const orchestrator = new Orchestrator(-0.5, cassetteGenerateTurn);

  app.get("/api/health", (_req, res) => {
    const textModel = getTextModel();
    const textFallbackModel = getTextFallbackModel();
    const liveModel = getLiveModel();
    res.json({
      ok: true,
      mode: getGeminiMode(),
      liveModel,
      textModel,
      textFallbackModel,
      configured: isGeminiConfigured(),
      status: "ok",
      models: {
        text: textModel,
        textFallback: textFallbackModel,
        live: liveModel,
      },
    });
  });
  app.get("/api/grounding/all", (_req, res) => res.json(listAllGroundingData()));
  app.post("/api/session/:sessionId/reset", (req, res) => {
    const ctx = resetContext(req.params.sessionId);
    res.json(ctx.toSnapshot());
  });
  app.post("/api/session/:sessionId/turn", async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) {
      res.status(400).json({ error: "text is required", code: "INTERNAL", retryable: false });
      return;
    }
    try {
      const ctx = getOrCreateContext(req.params.sessionId);
      const result = await orchestrator.routeTurn(ctx, text);
      res.json(result);
    } catch (err) {
      const mapped = mapTurnErrorToHttpResponse(err);
      res.status(mapped.status).json(mapped.body);
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    const urlPath = (request.url ?? "").split("?")[0];
    const match = urlPath.match(/^\/(?:ws\/)?voice\/([a-zA-Z0-9_-]{1,64})$/);
    if (!match) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      void attachVoiceSession(ws, match[1]);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    wsBase: `ws://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        wss.close();
        server.close(() => resolve());
      }),
  };
}

test("Test 6a: Express API health, SQLite grounding, and full multi-turn E2E escalation flow", async () => {
  const srv = await startEphemeralTestServer();
  try {
    const t0 = Date.now();
    const healthResp = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    const healthJson = (await healthResp.json()) as {
      ok: boolean;
      status: string;
      mode: string;
      liveModel: string;
      textModel: string;
      textFallbackModel: string;
      configured: boolean;
      models: { text: string; textFallback: string; live: string };
    };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.status, "ok");
    assert.ok(healthJson.mode === "api-key" || healthJson.mode === "vertex");
    assert.equal(healthJson.liveModel, getLiveModel());
    assert.equal(healthJson.textModel, getTextModel());
    assert.equal(healthJson.textFallbackModel, getTextFallbackModel());
    assert.equal(typeof healthJson.configured, "boolean");
    assert.equal(healthJson.models.text, getTextModel());
    assert.equal(healthJson.models.textFallback, getTextFallbackModel());
    assert.equal(healthJson.models.live, getLiveModel());

    const groundingResp = await fetch(`${srv.baseUrl}/api/grounding/all`);
    assert.equal(groundingResp.status, 200);
    const grounding = (await groundingResp.json()) as {
      bookings: unknown[];
      inventory: unknown[];
      tickets: unknown[];
    };
    assert.ok(grounding.bookings.length >= 20);
    assert.ok(grounding.inventory.length >= 20);
    assert.ok(grounding.tickets.length >= 20);

    const sessionId = `e2e-${Date.now()}`;
    const resetResp = await fetch(`${srv.baseUrl}/api/session/${sessionId}/reset`, {
      method: "POST",
    });
    assert.equal(resetResp.status, 200);

    // Turn 1: Routine lookup -> must NOT escalate
    const routineResp = await fetch(`${srv.baseUrl}/api/session/${sessionId}/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "what is the status of booking BK-1001?" }),
    });
    assert.equal(routineResp.status, 200);
    const routineJson = (await routineResp.json()) as {
      reply: string;
      didEscalateThisTurn: boolean;
      context: { escalated: boolean; customerName: string | null };
    };
    assert.equal(routineJson.didEscalateThisTurn, false);
    assert.equal(routineJson.context.escalated, false);
    assert.equal(routineJson.context.customerName, "Karthikeyan Sundaram");
    assert.ok(routineJson.reply.toLowerCase().includes("confirmed"));

    // Turn 2: Frustrated repeat -> must escalate & carry BK-1001 context
    const escResp = await fetch(`${srv.baseUrl}/api/session/${sessionId}/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "This is the third time I've called and nothing is fixed! Escalate this right now!",
      }),
    });
    assert.equal(escResp.status, 200);
    const escJson = (await escResp.json()) as {
      reply: string;
      didEscalateThisTurn: boolean;
      context: { escalated: boolean; activeAgent: string; turns: unknown[] };
    };
    assert.equal(escJson.didEscalateThisTurn, true);
    assert.equal(escJson.context.escalated, true);
    assert.equal(escJson.context.activeAgent, "escalation");
    assert.ok(escJson.reply.includes("BK-1001"));

    const latencyMs = Date.now() - t0;
    console.log(`[Test 6a] Full HTTP E2E flow passed in ${latencyMs}ms`);
  } finally {
    await srv.close();
  }
});

test("Test 6b: WebSocket /ws/voice/:sessionId emits clean disconnect sidecar when Live API fails or disconnects", async () => {
  const srv = await startEphemeralTestServer();
  try {
    const sessionId = `ws-e2e-${Date.now()}`;
    const messages: Array<Record<string, unknown>> = [];

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${srv.wsBase}/ws/voice/${sessionId}`);
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("WebSocket E2E timed out"));
      }, 6000);

      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
          messages.push(msg);
          if (msg.type === "ready") {
            clearTimeout(timeout);
            ws.close();
            resolve();
          }
        } catch {
          // ignore
        }
      });

      ws.on("close", () => {
        clearTimeout(timeout);
        resolve();
      });

      ws.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    assert.ok(messages.length >= 1, "Expected at least one lifecycle/sidecar message from WebSocket");
    const last = messages[messages.length - 1];
    const validOutcome =
      last.type === "ready" || (last.type === "sidecar" && last.error === "disconnected");
    assert.equal(validOutcome, true, `Unexpected WebSocket terminal message: ${JSON.stringify(last)}`);
  } finally {
    await srv.close();
  }
});
