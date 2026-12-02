import "dotenv/config";
import express from "express";
import http from "http";
import path from "path";
import { WebSocketServer } from "ws";
import { getDb, listAllGroundingData } from "./server/db.ts";
import { getOrCreateContext, resetContext } from "./server/context.ts";
import { Orchestrator } from "./server/orchestrator.ts";
import { attachVoiceSession } from "./server/voiceSession.ts";
import {
  getGeminiMode,
  getLiveModel,
  getTextFallbackModel,
  getTextModel,
  isGeminiConfigured,
} from "./server/geminiClient.ts";
import { registerSessionSummaryAndTranslateRoutes } from "./server/summaryService.ts";
import { mapTurnErrorToHttpResponse } from "./server/errorMapper.ts";

const PORT = Number(process.env.PORT || 3000);
const orchestrator = new Orchestrator(-0.5);

async function startServer() {
  // Initialize and seed SQLite grounding database at startup
  getDb();

  const app = express();
  app.use(express.json({ limit: "2mb" }));

  const healthPayload = () => {
    const textModel = getTextModel();
    const textFallbackModel = getTextFallbackModel();
    const liveModel = getLiveModel();
    return {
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
    };
  };

  // Health endpoint
  app.get("/api/health", (_req, res) => {
    res.json(healthPayload());
  });
  app.get("/health", (_req, res) => {
    res.json(healthPayload());
  });

  // Grounding DB inspection endpoints (bookings, inventory, tickets)
  app.get("/api/grounding/all", (_req, res) => {
    try {
      res.json(listAllGroundingData());
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to read grounding database";
      res.status(500).json({ error: message });
    }
  });

  // Fetch current shared ConversationContext snapshot
  app.get("/api/session/:sessionId", (req, res) => {
    const sessionId = req.params.sessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "default";
    const ctx = getOrCreateContext(sessionId);
    res.json(ctx.toSnapshot());
  });

  // Reset / start a new call session
  app.post("/api/session/:sessionId/reset", (req, res) => {
    const sessionId = req.params.sessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "default";
    const ctx = resetContext(sessionId);
    res.json(ctx.toSnapshot());
  });

  // Turn-based text endpoint routed through the same Orchestrator + FrontAgent / EscalationAgent
  app.post("/api/session/:sessionId/turn", async (req, res) => {
    const sessionId = req.params.sessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "default";
    const callerText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!callerText) {
      res.status(400).json({ error: "text is required", code: "INTERNAL", retryable: false });
      return;
    }

    try {
      const ctx = getOrCreateContext(sessionId);
      const result = await orchestrator.routeTurn(ctx, callerText);
      res.json(result);
    } catch (err) {
      console.error("[/api/session/turn] Error processing turn:", err);
      const mapped = mapTurnErrorToHttpResponse(err);
      res.status(mapped.status).json(mapped.body);
    }
  });

  registerSessionSummaryAndTranslateRoutes(app);

  // Vite middleware in development, static dist in production
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const server = http.createServer(app);

  // WebSocket server for Gemini Live API bidirectional audio streaming
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const urlPath = (request.url ?? "").split("?")[0];
    const match = urlPath.match(/^\/(?:ws\/)?voice\/([a-zA-Z0-9_-]{1,64})$/);
    if (!match) {
      socket.destroy();
      return;
    }
    const sessionId = match[1];
    wss.handleUpgrade(request, socket, head, (ws) => {
      void attachVoiceSession(ws, sessionId);
    });
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`ShiftDesk AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start ShiftDesk AI server:", err);
  process.exit(1);
});
