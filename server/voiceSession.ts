import { Modality, type LiveConnectConfig, type LiveServerMessage } from "@google/genai";
import type { WebSocket } from "ws";
import { getGeminiClient, getLiveModel } from "./geminiClient.ts";
import { getOrCreateContext, type ConversationContext } from "./context.ts";
import { evaluateCallerSignal } from "./sentiment.ts";
import { executeGroundingTool, GROUNDING_TOOL_DECLARATIONS } from "./tools.ts";
import { EscalationAgent } from "./agents/escalationAgent.ts";
import type { ToolCallRecord } from "./types.ts";

type LiveSession = Awaited<ReturnType<ReturnType<typeof getGeminiClient>["live"]["connect"]>>;

export const MAX_HANDOFF_AUDIO_BYTES = 64000; // ~2 seconds of 16kHz 16-bit mono PCM

export interface LiveSessionEntry {
  id: number;
  retired: boolean;
}

export function shouldProcessLiveSessionEvent(
  entry: LiveSessionEntry,
  activeSessionId: number | null,
  callClosed: boolean
): boolean {
  if (callClosed || entry.retired) {
    return false;
  }
  return activeSessionId === entry.id;
}

export class HandoffAudioBuffer {
  private frames: string[] = [];
  private totalBytes = 0;
  private readonly maxBytes: number;

  constructor(maxBytes = MAX_HANDOFF_AUDIO_BYTES) {
    this.maxBytes = maxBytes;
  }

  public push(base64Frame: string): void {
    const frameBytes = Math.floor((base64Frame.length * 3) / 4);
    if (frameBytes <= 0) return;
    this.frames.push(base64Frame);
    this.totalBytes += frameBytes;
    while (this.totalBytes > this.maxBytes && this.frames.length > 1) {
      const removed = this.frames.shift()!;
      this.totalBytes -= Math.floor((removed.length * 3) / 4);
    }
  }

  public drain(): string[] {
    const drained = this.frames;
    this.frames = [];
    this.totalBytes = 0;
    return drained;
  }

  public get byteLength(): number {
    return this.totalBytes;
  }

  public get length(): number {
    return this.frames.length;
  }
}

const OPTIONAL_LIVE_CONFIG_FIELDS = [
  "sessionResumption",
  "contextWindowCompression",
  "realtimeInputConfig",
] as const;

type OptionalLiveField = (typeof OPTIONAL_LIVE_CONFIG_FIELDS)[number];

function isUnsupportedConfigFieldError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /INVALID_ARGUMENT|Unknown name|not supported|unsupported|cannot find field|1007|sessionResumption|contextWindowCompression|realtimeInputConfig/i.test(
    msg
  );
}

function extractLiveEventMessage(event: unknown, fallback: string): string {
  if (event instanceof Error && event.message) return event.message;
  if (event && typeof event === "object") {
    const rec = event as {
      message?: unknown;
      reason?: unknown;
      code?: unknown;
      error?: { message?: unknown };
    };
    if (typeof rec.reason === "string" && rec.reason.trim()) {
      return rec.reason;
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      return rec.message;
    }
    if (rec.error && typeof rec.error.message === "string" && rec.error.message.trim()) {
      return rec.error.message;
    }
    if (typeof rec.code === "number") {
      return `${fallback} (code ${rec.code})`;
    }
  }
  return fallback;
}

function buildFrontLiveInstruction(ctx: ConversationContext): string {
  const recentContext =
    ctx.turns.length > 0
      ? "\nExisting conversation turns so far:\n" +
        ctx.turns
          .map((t) => `${t.speaker.toUpperCase()}: ${t.text}`)
          .join("\n")
      : "";

  return [
    "You are FrontAgent, the frontline real-time voice operations assistant for ShiftDesk AI.",
    "Speak naturally, warmly, and concisely (2-3 spoken sentences per turn).",
    "You handle routine requests: booking lookups, inventory checks, and creating support tickets.",
    "STRICT GROUNDING RULE: Never guess or invent booking IDs, slot times, SKUs, stock counts, or ticket numbers.",
    "Always call `get_booking`, `search_bookings`, `get_inventory_item`, `search_inventory`, or `create_ticket` to look up real SQLite data before answering.",
    "Support callers in English, Tamil, or Hindi seamlessly—reply in the language the caller uses.",
    recentContext,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildEscalationLiveInstruction(ctx: ConversationContext): string {
  return [
    EscalationAgent.buildSystemInstruction(ctx),
    "VOICE DELIVERY RULES: Speak calmly, empathetically, and decisively in 2-3 clear spoken sentences.",
    "Acknowledge the caller's exact prior issue, booking/SKU IDs, and frustration immediately—never ask them to repeat themselves.",
  ].join("\n");
}

export async function attachVoiceSession(clientWs: WebSocket, sessionId: string): Promise<void> {
  const ctx = getOrCreateContext(sessionId);
  let liveSession: LiveSession | null = null;
  let activeEntry: LiveSessionEntry | null = null;
  let nextSessionId = 1;
  let closed = false;
  let handoffInProgress = false;
  const handoffAudioBuffer = new HandoffAudioBuffer(MAX_HANDOFF_AUDIO_BYTES);

  let pendingCallerTranscript = "";
  let pendingAgentTranscript = "";
  let pendingToolCalls: ToolCallRecord[] = [];
  let lastInputTranscriptionAt: number | null = null;
  let currentTurnLatencyMs: number | undefined = undefined;

  const safeSend = (payload: Record<string, unknown>) => {
    if (clientWs.readyState === 1) {
      clientWs.send(JSON.stringify(payload));
    }
  };

  const sendDisconnectError = (message: string) => {
    safeSend({
      type: "sidecar",
      error: "disconnected",
      message,
      escalated: ctx.escalated,
      context: ctx.toSnapshot(),
    });
  };

  const flushPendingTurns = async () => {
    const callerText = pendingCallerTranscript.trim();
    const agentText = pendingAgentTranscript.trim();
    const tools = [...pendingToolCalls];
    const turnLatencyMs = currentTurnLatencyMs;

    pendingCallerTranscript = "";
    pendingAgentTranscript = "";
    pendingToolCalls = [];
    lastInputTranscriptionAt = null;
    currentTurnLatencyMs = undefined;

    let shouldTriggerHandoff = false;

    if (callerText) {
      const evaluation = evaluateCallerSignal(callerText, ctx);
      ctx.detectedLanguage = evaluation.detectedLanguage;
      ctx.recordSentiment(evaluation.score, evaluation.signals);
      ctx.addTurn("caller", callerText);

      if (
        !ctx.escalated &&
        (evaluation.score <= ctx.escalationThreshold ||
          evaluation.explicitEscalation ||
          evaluation.complexityEscalation)
      ) {
        const reason =
          evaluation.reason ??
          `Sentiment score ${evaluation.score.toFixed(2)} crossed threshold ${ctx.escalationThreshold.toFixed(2)}`;
        ctx.escalate(reason);
        shouldTriggerHandoff = true;
      }
    }

    if (agentText) {
      ctx.addTurn("agent", agentText, {
        agentRole: ctx.activeAgent === "escalation" && !shouldTriggerHandoff ? "escalation" : "front",
        toolCalls: tools,
        latencyMs: turnLatencyMs,
      });
    }

    if (callerText || agentText || tools.length > 0) {
      safeSend({
        type: "sidecar",
        escalated: ctx.escalated,
        didEscalateThisTurn: shouldTriggerHandoff,
        transcript: agentText || callerText,
        ...(turnLatencyMs !== undefined ? { latencyMs: turnLatencyMs } : {}),
        context: ctx.toSnapshot(),
      });
    }

    if (shouldTriggerHandoff && !handoffInProgress && !closed) {
      await performLiveHandoff();
    }
  };

  const connectLive = async (
    role: "front" | "escalation"
  ): Promise<{ session: LiveSession; entry: LiveSessionEntry }> => {
    const ai = getGeminiClient();
    const model = getLiveModel();
    const voiceName = role === "escalation" ? "Charon" : "Zephyr";
    const systemInstruction =
      role === "escalation"
        ? buildEscalationLiveInstruction(ctx)
        : buildFrontLiveInstruction(ctx);

    const baseConfig: LiveConnectConfig = {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: false,
        },
      },
      sessionResumption: {},
      contextWindowCompression: {
        slidingWindow: {},
      },
      tools: [{ functionDeclarations: GROUNDING_TOOL_DECLARATIONS }],
      systemInstruction,
    };

    const disabledFields = new Set<OptionalLiveField>();

    while (true) {
      const configToTry: LiveConnectConfig = { ...baseConfig };
      for (const field of disabledFields) {
        delete configToTry[field];
      }

      const entry: LiveSessionEntry = {
        id: nextSessionId++,
        retired: false,
      };
      activeEntry = entry;

      let sessionRef: LiveSession | null = null;
      let connectCompleted = false;

      try {
        sessionRef = await ai.live.connect({
          model,
          config: configToTry,
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (!shouldProcessLiveSessionEvent(entry, activeEntry?.id ?? null, closed)) {
                return;
              }

              const content = message.serverContent;
              if (content?.interrupted) {
                pendingAgentTranscript = "";
                currentTurnLatencyMs = undefined;
                safeSend({ type: "interrupted" });
              }

              if (content?.inputTranscription?.text) {
                pendingCallerTranscript += content.inputTranscription.text;
                lastInputTranscriptionAt = Date.now();
                currentTurnLatencyMs = undefined;
                safeSend({
                  type: "interim_caller",
                  text: pendingCallerTranscript,
                });
              }

              if (content?.outputTranscription?.text) {
                pendingAgentTranscript += content.outputTranscription.text;
                safeSend({
                  type: "interim_agent",
                  text: pendingAgentTranscript,
                  agentRole: ctx.activeAgent,
                });
              }

              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  if (currentTurnLatencyMs === undefined && lastInputTranscriptionAt !== null) {
                    currentTurnLatencyMs = Math.max(0, Date.now() - lastInputTranscriptionAt);
                  }
                  safeSend({
                    type: "audio",
                    audio: part.inlineData.data,
                    agentRole: ctx.activeAgent,
                  });
                }
              }

              const toolCalls = message.toolCall?.functionCalls ?? [];
              if (toolCalls.length > 0 && sessionRef) {
                const functionResponses = toolCalls.map((call) => {
                  const { result, record } = executeGroundingTool(
                    call.name ?? "",
                    (call.args as Record<string, unknown>) ?? {},
                    ctx
                  );
                  pendingToolCalls.push(record);
                  return {
                    id: call.id,
                    name: call.name ?? "",
                    response: { result },
                  };
                });

                safeSend({
                  type: "tool_activity",
                  toolCalls: pendingToolCalls,
                  ...(currentTurnLatencyMs !== undefined ? { latencyMs: currentTurnLatencyMs } : {}),
                  context: ctx.toSnapshot(),
                });

                sessionRef.sendToolResponse({ functionResponses });
              }

              if (content?.turnComplete) {
                void flushPendingTurns();
              }
            },
            onerror: (err: unknown) => {
              if (!connectCompleted) {
                // ai.live.connect() handles pre-setup rejection directly
                return;
              }
              if (!shouldProcessLiveSessionEvent(entry, activeEntry?.id ?? null, closed)) {
                return;
              }
              const msg = extractLiveEventMessage(err, "Live voice stream error");
              console.error("[VoiceSession] Live stream error:", msg);
              sendDisconnectError(msg);
              closed = true;
              clientWs.close();
            },
            onclose: (event: unknown) => {
              if (!connectCompleted) {
                // ai.live.connect() handles pre-setup closure directly
                return;
              }
              if (!shouldProcessLiveSessionEvent(entry, activeEntry?.id ?? null, closed)) {
                return;
              }
              const reason = extractLiveEventMessage(event, "Gemini Live session closed unexpectedly.");
              console.warn("[VoiceSession] Live stream closed:", reason);
              sendDisconnectError(reason);
              closed = true;
              clientWs.close();
            },
          },
        });

        connectCompleted = true;
        return { session: sessionRef, entry };
      } catch (err) {
        entry.retired = true;
        if (activeEntry?.id === entry.id) {
          activeEntry = null;
        }
        if (sessionRef) {
          try {
            sessionRef.close();
          } catch {
            // ignore
          }
        }

        const errMsg = err instanceof Error ? err.message : String(err ?? "");
        const isUpgradeHttpError = /Unexpected server response:\s*(401|403|404)/i.test(errMsg);

        if (!isUpgradeHttpError && disabledFields.size < OPTIONAL_LIVE_CONFIG_FIELDS.length) {
          if (isUnsupportedConfigFieldError(err)) {
            const matchingField = OPTIONAL_LIVE_CONFIG_FIELDS.find(
              (field) => !disabledFields.has(field) && errMsg.includes(field)
            );
            const nextFieldToDrop =
              matchingField ??
              OPTIONAL_LIVE_CONFIG_FIELDS.find((field) => !disabledFields.has(field));

            if (nextFieldToDrop) {
              console.warn(
                `[VoiceSession] Live setup rejected (${errMsg}); retrying without ${nextFieldToDrop}`
              );
              disabledFields.add(nextFieldToDrop);
              continue;
            }
          } else if (/closed before setup completed/i.test(errMsg)) {
            console.warn(
              `[VoiceSession] Live setup failed (${errMsg}); retrying once with minimal LiveConnectConfig`
            );
            for (const field of OPTIONAL_LIVE_CONFIG_FIELDS) {
              disabledFields.add(field);
            }
            continue;
          }
        }

        console.error(
          "[VoiceSession] Live connect failed:",
          errMsg,
          {
            model,
            baseUrl: process.env.GOOGLE_GEMINI_BASE_URL ?? "default",
            apiVersion: process.env.GOOGLE_GENAI_API_VERSION ?? "default",
          }
        );
        throw err;
      }
    }
  };

  const performLiveHandoff = async () => {
    handoffInProgress = true;
    try {
      const oldEntry = activeEntry;
      const oldSession = liveSession;
      if (oldEntry) {
        oldEntry.retired = true;
      }
      activeEntry = null;
      liveSession = null;

      if (oldSession) {
        try {
          oldSession.close();
        } catch {
          // ignore close errors during hand-off
        }
      }

      // Interrupt any residual FrontAgent audio on client before specialist speaks
      safeSend({ type: "interrupted" });

      const connected = await connectLive("escalation");
      activeEntry = connected.entry;
      liveSession = connected.session;

      safeSend({
        type: "sidecar",
        escalated: true,
        didEscalateThisTurn: false,
        transcript: "Specialist EscalationAgent connected with full context.",
        context: ctx.toSnapshot(),
      });

      // Trigger specialist opening turn grounded on inherited ctx.turns (no repeat-yourself!)
      liveSession.sendClientContent({
        turns: [
          {
            role: "user",
            parts: [
              {
                text: "You have just received the escalated live call from FrontAgent. Greet the caller briefly as the Senior Specialist, immediately reference their specific issue and IDs from the shared context without asking them to repeat anything, and state the concrete resolution step or priority ticket you are handling.",
              },
            ],
          },
        ],
        turnComplete: true,
      });

      // Flush any caller audio frames buffered during hand-off
      for (const bufferedFrame of handoffAudioBuffer.drain()) {
        liveSession.sendRealtimeInput({
          audio: { data: bufferedFrame, mimeType: "audio/pcm;rate=16000" },
        });
      }
    } catch (err) {
      handoffAudioBuffer.drain();
      const msg = err instanceof Error ? err.message : "Failed to complete specialist hand-off";
      sendDisconnectError(msg);
      closed = true;
      clientWs.close();
    } finally {
      handoffInProgress = false;
    }
  };

  try {
    const initialRole = ctx.escalated ? "escalation" : "front";
    const connected = await connectLive(initialRole);
    activeEntry = connected.entry;
    liveSession = connected.session;
    safeSend({
      type: "ready",
      escalated: ctx.escalated,
      context: ctx.toSnapshot(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to open Gemini Live session";
    sendDisconnectError(msg);
    closed = true;
    clientWs.close();
    return;
  }

  clientWs.on("message", (raw) => {
    if (closed) return;
    try {
      const msg = JSON.parse(raw.toString()) as { audio?: string; text?: string };
      if (msg.audio) {
        if (handoffInProgress || !liveSession) {
          handoffAudioBuffer.push(msg.audio);
          return;
        }
        liveSession.sendRealtimeInput({
          audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" },
        });
      } else if (msg.text && msg.text.trim()) {
        if (handoffInProgress || !liveSession) return;
        const callerText = msg.text.trim();
        pendingCallerTranscript = callerText;
        lastInputTranscriptionAt = Date.now();
        currentTurnLatencyMs = undefined;
        liveSession.sendClientContent({
          turns: [{ role: "user", parts: [{ text: callerText }] }],
          turnComplete: true,
        });
      }
    } catch {
      // Ignore malformed client frames
    }
  });

  clientWs.on("close", () => {
    closed = true;
    if (activeEntry) {
      activeEntry.retired = true;
      activeEntry = null;
    }
    handoffAudioBuffer.drain();
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // ignore
      }
      liveSession = null;
    }
  });
}
