import { Modality, type LiveConnectConfig, type LiveServerMessage } from "@google/genai";
import type { WebSocket } from "ws";
import { getGeminiClient, getLiveModel } from "./geminiClient.ts";
import { getOrCreateContext, type ConversationContext } from "./context.ts";
import { detectLanguageFromText, evaluateCallerSignal } from "./sentiment.ts";
import { executeGroundingTool, GROUNDING_TOOL_DECLARATIONS } from "./tools.ts";
import { EscalationAgent } from "./agents/escalationAgent.ts";
import { mapTurnErrorToHttpResponse } from "./errorMapper.ts";
import type { ToolCallRecord } from "./types.ts";

export type LiveSession = Awaited<
  ReturnType<ReturnType<typeof getGeminiClient>["live"]["connect"]>
>;

export type LiveConnectFn = (params: {
  model: string;
  config: LiveConnectConfig;
  callbacks: {
    onmessage: (message: LiveServerMessage) => void;
    onerror: (err: unknown) => void;
    onclose: (event: unknown) => void;
  };
}) => Promise<LiveSession>;

export interface VoiceSessionDeps {
  connectLive?: LiveConnectFn;
}

export const MAX_HANDOFF_AUDIO_BYTES = 64000; // ~2 seconds of 16kHz 16-bit mono PCM

export const OPTIONAL_LIVE_CONFIG_FIELDS = [
  "sessionResumption",
  "contextWindowCompression",
  "realtimeInputConfig",
] as const;

export type OptionalLiveField = (typeof OPTIONAL_LIVE_CONFIG_FIELDS)[number];

export interface LiveSessionEntry {
  id: number;
  retired: boolean;
  optionalFieldsUsed: boolean;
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

export interface PreResponseEscalationOutcome {
  shouldEscalate: boolean;
  detectedLanguage: string;
  reason: string | null;
}

/**
 * Evaluates a completed caller utterance before FrontAgent emits audio or executes tools.
 * If the escalation gate is crossed or escalation is requested, commits the caller turn
 * and escalation state to ctx immediately so FrontAgent's turn/ticket can be discarded.
 */
export function evaluatePreResponseEscalation(
  callerText: string,
  ctx: ConversationContext
): PreResponseEscalationOutcome {
  const clean = callerText.trim();
  const evaluation = evaluateCallerSignal(clean, ctx);
  ctx.detectedLanguage = evaluation.detectedLanguage;

  const shouldEscalate =
    !ctx.escalated &&
    Boolean(clean) &&
    (evaluation.score <= ctx.escalationThreshold ||
      evaluation.explicitEscalation ||
      evaluation.complexityEscalation);

  if (!shouldEscalate) {
    return {
      shouldEscalate: false,
      detectedLanguage: evaluation.detectedLanguage,
      reason: null,
    };
  }

  const reason =
    evaluation.reason ??
    `Sentiment score ${evaluation.score.toFixed(2)} crossed threshold ${ctx.escalationThreshold.toFixed(2)}`;
  ctx.recordSentiment(evaluation.score, evaluation.signals);
  ctx.addTurn("caller", clean);
  ctx.escalate(reason);

  return {
    shouldEscalate: true,
    detectedLanguage: evaluation.detectedLanguage,
    reason,
  };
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

export function buildLiveConnectConfig(options: {
  voiceName: "Zephyr" | "Charon";
  systemInstruction: string;
  disabledFields?: ReadonlySet<OptionalLiveField>;
  omitOptionalFields?: boolean;
  resumptionHandle?: string;
}): LiveConnectConfig {
  const config: LiveConnectConfig = {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName: options.voiceName },
      },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    tools: [{ functionDeclarations: GROUNDING_TOOL_DECLARATIONS }],
    systemInstruction: options.systemInstruction,
  };

  if (!options.omitOptionalFields) {
    const disabled = options.disabledFields;
    if (!disabled?.has("realtimeInputConfig")) {
      config.realtimeInputConfig = {
        automaticActivityDetection: {
          disabled: false,
        },
      };
    }
    if (!disabled?.has("sessionResumption")) {
      config.sessionResumption = options.resumptionHandle
        ? { handle: options.resumptionHandle }
        : {};
    }
    if (!disabled?.has("contextWindowCompression")) {
      config.contextWindowCompression = {
        slidingWindow: {},
      };
    }
  }

  return config;
}

export function extractLiveEventMessage(event: unknown, fallback: string): string {
  if (event instanceof Error && event.message) return event.message;
  if (event && typeof event === "object") {
    const rec = event as {
      message?: unknown;
      reason?: unknown;
      code?: unknown;
      error?: { message?: unknown; status?: unknown };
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
  if (typeof event === "string" && event.trim()) {
    return event;
  }
  return fallback;
}

export function isInvalidArgumentError(event: unknown): boolean {
  const msg = extractLiveEventMessage(event, "");
  const code =
    event && typeof event === "object" && "code" in event
      ? (event as { code?: unknown }).code
      : undefined;
  const nestedStatus =
    event && typeof event === "object" && "error" in event
      ? ((event as { error?: { status?: unknown } }).error?.status ?? "")
      : "";

  if (code === 1007 || nestedStatus === "INVALID_ARGUMENT") {
    return true;
  }
  return /INVALID_ARGUMENT|invalid argument|Unknown name|cannot find field|not supported|unsupported|sessionResumption|contextWindowCompression|realtimeInputConfig/i.test(
    msg
  );
}

export function shouldAttemptFirstTurnMinimalReconnect(params: {
  firstTurnCompleted: boolean;
  reconnectedMinimal: boolean;
  optionalFieldsUsed: boolean;
  event: unknown;
}): boolean {
  return (
    !params.firstTurnCompleted &&
    !params.reconnectedMinimal &&
    params.optionalFieldsUsed &&
    isInvalidArgumentError(params.event)
  );
}

function normalizeLiveErrorForMapping(event: unknown, fallback: string): Error {
  const rawMessage = extractLiveEventMessage(event, fallback);
  const err = new Error(rawMessage) as Error & { status?: number; code?: unknown };
  if (event && typeof event === "object") {
    const rec = event as { status?: unknown; statusCode?: unknown; code?: unknown };
    if (typeof rec.status === "number") err.status = rec.status;
    else if (typeof rec.statusCode === "number") err.status = rec.statusCode;
    if (rec.code !== undefined) err.code = rec.code;
  }
  return err;
}

export function mapLiveErrorToFriendly(event: unknown, fallback = "Live voice connection failed.") {
  return mapTurnErrorToHttpResponse(normalizeLiveErrorForMapping(event, fallback)).body;
}

export function shouldAttemptMidCallResumptionReconnect(params: {
  firstTurnCompleted: boolean;
  reconnectedResumption: boolean;
  event: unknown;
}): boolean {
  if (!params.firstTurnCompleted || params.reconnectedResumption) {
    return false;
  }
  if (isInvalidArgumentError(params.event)) {
    return false;
  }
  const mapped = mapLiveErrorToFriendly(params.event);
  return mapped.code !== "CONFIG";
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
    "You are FrontAgent, the frontline real-time voice operations assistant for ShiftDesk AI at an HVAC and appliance service centre in Chennai.",
    "Speak naturally, warmly, and concisely (2-3 spoken sentences per turn).",
    "You handle routine requests: booking lookups, inventory checks, and creating support tickets.",
    "STRICT GROUNDING RULE: Never guess or invent booking IDs, slot times, SKUs, stock counts, or ticket numbers.",
    "Always call `get_booking`, `search_bookings`, `get_inventory_item`, `search_inventory`, or `create_ticket` to look up real SQLite data before answering.",
    "Always reply in the caller's language and script, including code-switching; keep IDs such as BK-1001 and SKU-103 in Latin characters.",
    recentContext,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildEscalationLiveInstruction(ctx: ConversationContext): string {
  return [
    EscalationAgent.buildSystemInstruction(ctx),
    "VOICE DELIVERY RULES: Speak calmly, empathetically, and decisively in 2-3 clear spoken sentences.",
    "Always reply in the caller's language and script, including code-switching; keep IDs such as BK-1001 and SKU-103 in Latin characters.",
    "Acknowledge the caller's exact prior issue, booking/SKU IDs, and frustration immediately—never ask them to repeat themselves.",
  ].join("\n");
}

export async function attachVoiceSession(
  clientWs: WebSocket,
  sessionId: string,
  deps: VoiceSessionDeps = {}
): Promise<void> {
  const ctx = getOrCreateContext(sessionId);
  let liveSession: LiveSession | null = null;
  let activeEntry: LiveSessionEntry | null = null;
  let nextSessionId = 1;
  let closed = false;
  let handoffInProgress = false;
  let minimalReconnectInProgress = false;
  let resumptionReconnectInProgress = false;
  let firstTurnCompleted = false;
  let reconnectedMinimalForRole = false;
  let reconnectedResumptionForRole = false;
  let latestResumptionHandle: string | null = null;

  const handoffAudioBuffer = new HandoffAudioBuffer(MAX_HANDOFF_AUDIO_BYTES);
  const firstTurnAudioBuffer = new HandoffAudioBuffer(MAX_HANDOFF_AUDIO_BYTES);
  const queuedHandoffTexts: string[] = [];
  const firstTurnTextQueue: string[] = [];

  let pendingCallerTranscript = "";
  let pendingAgentTranscript = "";
  let pendingToolCalls: ToolCallRecord[] = [];
  let pendingInputTokens = 0;
  let pendingOutputTokens = 0;
  let pendingTotalTokens = 0;
  let turnCallerEvaluated = false;
  let awaitingToolResponse = false;
  let lastInputTranscriptionAt: number | null = null;
  let currentTurnLatencyMs: number | undefined = undefined;

  const safeSend = (payload: Record<string, unknown>) => {
    if (clientWs.readyState === 1) {
      clientWs.send(JSON.stringify(payload));
    }
  };

  const sendDisconnectError = (errOrEvent: unknown, fallback = "Live voice session disconnected.") => {
    const mapped = mapLiveErrorToFriendly(errOrEvent, fallback);
    safeSend({
      type: "sidecar",
      error: "disconnected",
      message: mapped.error,
      code: mapped.code,
      retryable: mapped.retryable,
      escalated: ctx.escalated,
      context: ctx.toSnapshot(),
    });
  };

  const triggerImmediateFrontHandoff = (callerText: string) => {
    // Discard FrontAgent partial reply, pending tool calls, and retire FrontAgent immediately
    pendingCallerTranscript = "";
    pendingAgentTranscript = "";
    pendingToolCalls = [];
    pendingInputTokens = 0;
    pendingOutputTokens = 0;
    pendingTotalTokens = 0;
    turnCallerEvaluated = false;
    awaitingToolResponse = false;
    lastInputTranscriptionAt = null;
    currentTurnLatencyMs = undefined;
    firstTurnAudioBuffer.drain();
    firstTurnTextQueue.length = 0;

    if (activeEntry) {
      activeEntry.retired = true;
      activeEntry = null;
    }

    safeSend({ type: "interrupted" });
    safeSend({
      type: "sidecar",
      escalated: true,
      didEscalateThisTurn: true,
      transcript: callerText,
      context: ctx.toSnapshot(),
    });

    if (!handoffInProgress && !closed) {
      void performLiveHandoff();
    }
  };

  const flushPendingTurns = async () => {
    const callerText = pendingCallerTranscript.trim();
    const agentText = pendingAgentTranscript.trim();
    const tools = [...pendingToolCalls];
    const turnLatencyMs = currentTurnLatencyMs;
    const inputTokens = pendingInputTokens;
    const outputTokens = pendingOutputTokens;
    const totalTokens = pendingTotalTokens;

    pendingCallerTranscript = "";
    pendingAgentTranscript = "";
    pendingToolCalls = [];
    pendingInputTokens = 0;
    pendingOutputTokens = 0;
    pendingTotalTokens = 0;
    turnCallerEvaluated = false;
    awaitingToolResponse = false;
    lastInputTranscriptionAt = null;
    currentTurnLatencyMs = undefined;

    if (agentText || tools.length > 0) {
      firstTurnCompleted = true;
      firstTurnAudioBuffer.drain();
      firstTurnTextQueue.length = 0;
    }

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

    if (agentText && !shouldTriggerHandoff) {
      ctx.addTurn("agent", agentText, {
        agentRole: ctx.activeAgent === "escalation" ? "escalation" : "front",
        toolCalls: tools,
        latencyMs: turnLatencyMs,
        model: getLiveModel(),
        ...(inputTokens > 0 ? { inputTokens } : {}),
        ...(outputTokens > 0 ? { outputTokens } : {}),
        ...(totalTokens > 0 ? { totalTokens } : {}),
      });
    }

    if (
      callerText ||
      (agentText && !shouldTriggerHandoff) ||
      (tools.length > 0 && !shouldTriggerHandoff)
    ) {
      safeSend({
        type: "sidecar",
        escalated: ctx.escalated,
        didEscalateThisTurn: shouldTriggerHandoff,
        transcript: shouldTriggerHandoff ? callerText : agentText || callerText,
        ...(turnLatencyMs !== undefined && !shouldTriggerHandoff ? { latencyMs: turnLatencyMs } : {}),
        context: ctx.toSnapshot(),
      });
    }

    if (shouldTriggerHandoff && !handoffInProgress && !closed) {
      safeSend({ type: "interrupted" });
      await performLiveHandoff();
    }
  };

  const handleMidCallResumptionReconnect = async (role: "front" | "escalation") => {
    resumptionReconnectInProgress = true;
    reconnectedResumptionForRole = true;
    safeSend({
      type: "reconnecting",
      escalated: ctx.escalated,
      context: ctx.toSnapshot(),
    });
    try {
      const staleSession = liveSession;
      liveSession = null;
      if (staleSession) {
        try {
          staleSession.close();
        } catch {
          // ignore close errors during resumption reconnect
        }
      }

      pendingCallerTranscript = "";
      pendingAgentTranscript = "";
      pendingToolCalls = [];
      pendingInputTokens = 0;
      pendingOutputTokens = 0;
      pendingTotalTokens = 0;
      turnCallerEvaluated = false;
      awaitingToolResponse = false;
      currentTurnLatencyMs = undefined;

      const connected = await connectLive(role, {
        omitOptionalFields: reconnectedMinimalForRole,
        resumptionHandle: latestResumptionHandle ?? undefined,
      });
      if (closed) {
        try {
          connected.session.close();
        } catch {
          // ignore
        }
        return;
      }

      activeEntry = connected.entry;
      liveSession = connected.session;
      safeSend({
        type: "reconnected",
        escalated: ctx.escalated,
        context: ctx.toSnapshot(),
      });
    } catch (err) {
      console.error(
        "[VoiceSession] Mid-call resumption reconnect failed:",
        extractLiveEventMessage(err, "Resumption reconnect failed")
      );
      sendDisconnectError(err, "Gemini Live session closed unexpectedly.");
      closed = true;
      clientWs.close();
    } finally {
      resumptionReconnectInProgress = false;
    }
  };

  const handleFirstTurnMinimalReconnect = async (role: "front" | "escalation") => {
    minimalReconnectInProgress = true;
    reconnectedMinimalForRole = true;
    try {
      const staleSession = liveSession;
      liveSession = null;
      if (staleSession) {
        try {
          staleSession.close();
        } catch {
          // ignore close errors during minimal reconnect
        }
      }

      pendingCallerTranscript = "";
      pendingAgentTranscript = "";
      pendingToolCalls = [];
      pendingInputTokens = 0;
      pendingOutputTokens = 0;
      pendingTotalTokens = 0;
      turnCallerEvaluated = false;
      awaitingToolResponse = false;
      currentTurnLatencyMs = undefined;

      console.warn(
        "[VoiceSession] First turn rejected with INVALID_ARGUMENT; reconnecting once without optional fields (sessionResumption, contextWindowCompression, realtimeInputConfig)"
      );

      const connected = await connectLive(role, { omitOptionalFields: true });
      if (closed) {
        try {
          connected.session.close();
        } catch {
          // ignore
        }
        return;
      }

      activeEntry = connected.entry;
      liveSession = connected.session;

      // Replay buffered first-turn audio and typed inputs onto the minimal Live session
      for (const frame of firstTurnAudioBuffer.drain()) {
        liveSession.sendRealtimeInput({
          audio: { data: frame, mimeType: "audio/pcm;rate=16000" },
        });
      }

      const replayTexts = [...firstTurnTextQueue];
      for (const queuedText of replayTexts) {
        pendingCallerTranscript = queuedText;
        turnCallerEvaluated = false;
        lastInputTranscriptionAt = Date.now();
        currentTurnLatencyMs = undefined;
        liveSession.sendRealtimeInput({ text: queuedText });
      }
    } catch (err) {
      console.error("[VoiceSession] Minimal Live reconnect failed:", extractLiveEventMessage(err, "Reconnect failed"));
      firstTurnAudioBuffer.drain();
      firstTurnTextQueue.length = 0;
      sendDisconnectError(err, "Failed to reconnect Gemini Live session");
      closed = true;
      clientWs.close();
    } finally {
      minimalReconnectInProgress = false;
    }
  };

  const connectLive = async (
    role: "front" | "escalation",
    connectOptions: { omitOptionalFields?: boolean; resumptionHandle?: string } = {}
  ): Promise<{ session: LiveSession; entry: LiveSessionEntry }> => {
    const connectFn: LiveConnectFn =
      deps.connectLive ??
      ((params) => {
        const ai = getGeminiClient();
        return ai.live.connect(params);
      });

    const model = getLiveModel();
    const voiceName = role === "escalation" ? "Charon" : "Zephyr";
    const systemInstruction =
      role === "escalation"
        ? buildEscalationLiveInstruction(ctx)
        : buildFrontLiveInstruction(ctx);

    const disabledFields = new Set<OptionalLiveField>();
    let omitOptionalFields = Boolean(connectOptions.omitOptionalFields);

    while (true) {
      const optionalFieldsUsed =
        !omitOptionalFields && disabledFields.size < OPTIONAL_LIVE_CONFIG_FIELDS.length;
      const configToTry = buildLiveConnectConfig({
        voiceName,
        systemInstruction,
        disabledFields,
        omitOptionalFields,
        resumptionHandle: connectOptions.resumptionHandle,
      });

      const entry: LiveSessionEntry = {
        id: nextSessionId++,
        retired: false,
        optionalFieldsUsed,
      };
      activeEntry = entry;

      let sessionRef: LiveSession | null = null;
      let connectCompleted = false;

      try {
        sessionRef = await connectFn({
          model,
          config: configToTry,
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (!shouldProcessLiveSessionEvent(entry, activeEntry?.id ?? null, closed)) {
                return;
              }

              if (
                message.sessionResumptionUpdate?.resumable &&
                message.sessionResumptionUpdate.newHandle
              ) {
                latestResumptionHandle = message.sessionResumptionUpdate.newHandle;
              }

              const usage = message.usageMetadata as
                | {
                    promptTokenCount?: number;
                    responseTokenCount?: number;
                    totalTokenCount?: number;
                    prompt_token_count?: number;
                    response_token_count?: number;
                    candidates_token_count?: number;
                    total_token_count?: number;
                  }
                | undefined;
              if (usage) {
                const inTok = usage.promptTokenCount ?? usage.prompt_token_count;
                const outTok =
                  usage.responseTokenCount ??
                  usage.response_token_count ??
                  usage.candidates_token_count;
                const totTok = usage.totalTokenCount ?? usage.total_token_count;
                if (typeof inTok === "number") pendingInputTokens = inTok;
                if (typeof outTok === "number") pendingOutputTokens = outTok;
                if (typeof totTok === "number") {
                  pendingTotalTokens = totTok;
                } else if (pendingInputTokens > 0 || pendingOutputTokens > 0) {
                  pendingTotalTokens = pendingInputTokens + pendingOutputTokens;
                }
              }

              const content = message.serverContent;
              if (content?.interrupted) {
                pendingAgentTranscript = "";
                pendingToolCalls = [];
                pendingInputTokens = 0;
                pendingOutputTokens = 0;
                pendingTotalTokens = 0;
                turnCallerEvaluated = false;
                awaitingToolResponse = false;
                currentTurnLatencyMs = undefined;
                safeSend({ type: "interrupted" });
              }

              if (content?.inputTranscription?.text) {
                pendingCallerTranscript += content.inputTranscription.text;
                const detected = detectLanguageFromText(pendingCallerTranscript);
                ctx.detectedLanguage = detected;
                lastInputTranscriptionAt = Date.now();
                currentTurnLatencyMs = undefined;
                safeSend({
                  type: "interim_caller",
                  text: pendingCallerTranscript,
                  detectedLanguage: detected,
                });
              }

              const toolCalls = message.toolCall?.functionCalls ?? [];
              const hasOutputText = Boolean(content?.outputTranscription?.text);
              const hasOutputAudio = Boolean(
                content?.modelTurn?.parts?.some((p) => Boolean(p.inlineData?.data))
              );

              if (hasOutputText || hasOutputAudio) {
                awaitingToolResponse = false;
              }

              // P1-1: Score caller text as soon as FrontAgent starts responding (toolCall, outputTranscription, or audio)
              if (
                !ctx.escalated &&
                !turnCallerEvaluated &&
                pendingCallerTranscript.trim().length > 0 &&
                (toolCalls.length > 0 || hasOutputText || hasOutputAudio)
              ) {
                turnCallerEvaluated = true;
                const callerText = pendingCallerTranscript.trim();
                const outcome = evaluatePreResponseEscalation(callerText, ctx);
                if (outcome.shouldEscalate) {
                  triggerImmediateFrontHandoff(callerText);
                  return;
                }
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

              if (toolCalls.length > 0 && sessionRef) {
                awaitingToolResponse = true;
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

              // Only flush turn when we're not waiting for the model's spoken reply after a tool call
              if (content?.turnComplete && toolCalls.length === 0 && !awaitingToolResponse) {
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
              const rawMsg = extractLiveEventMessage(err, "Live voice stream error");
              console.error("[VoiceSession] Live stream error:", rawMsg);

              if (
                !handoffInProgress &&
                !minimalReconnectInProgress &&
                shouldAttemptFirstTurnMinimalReconnect({
                  firstTurnCompleted,
                  reconnectedMinimal: reconnectedMinimalForRole,
                  optionalFieldsUsed: entry.optionalFieldsUsed,
                  event: err,
                })
              ) {
                entry.retired = true;
                activeEntry = null;
                void handleFirstTurnMinimalReconnect(ctx.escalated ? "escalation" : "front");
                return;
              }

              if (
                !handoffInProgress &&
                !minimalReconnectInProgress &&
                !resumptionReconnectInProgress &&
                shouldAttemptMidCallResumptionReconnect({
                  firstTurnCompleted,
                  reconnectedResumption: reconnectedResumptionForRole,
                  event: err,
                })
              ) {
                entry.retired = true;
                activeEntry = null;
                void handleMidCallResumptionReconnect(ctx.escalated ? "escalation" : "front");
                return;
              }

              entry.retired = true;
              activeEntry = null;
              sendDisconnectError(err, rawMsg);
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
              const reason = extractLiveEventMessage(
                event,
                "Gemini Live session closed unexpectedly."
              );
              console.warn("[VoiceSession] Live stream closed:", reason);

              if (
                !handoffInProgress &&
                !minimalReconnectInProgress &&
                shouldAttemptFirstTurnMinimalReconnect({
                  firstTurnCompleted,
                  reconnectedMinimal: reconnectedMinimalForRole,
                  optionalFieldsUsed: entry.optionalFieldsUsed,
                  event,
                })
              ) {
                entry.retired = true;
                activeEntry = null;
                void handleFirstTurnMinimalReconnect(ctx.escalated ? "escalation" : "front");
                return;
              }

              if (
                !handoffInProgress &&
                !minimalReconnectInProgress &&
                !resumptionReconnectInProgress &&
                shouldAttemptMidCallResumptionReconnect({
                  firstTurnCompleted,
                  reconnectedResumption: reconnectedResumptionForRole,
                  event,
                })
              ) {
                entry.retired = true;
                activeEntry = null;
                void handleMidCallResumptionReconnect(ctx.escalated ? "escalation" : "front");
                return;
              }

              entry.retired = true;
              activeEntry = null;
              sendDisconnectError(event, reason);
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

        const errMsg = extractLiveEventMessage(err, "Live setup failed");
        const isUpgradeHttpError = /Unexpected server response:\s*(401|403|404)/i.test(errMsg);

        if (!isUpgradeHttpError && !omitOptionalFields) {
          if (isInvalidArgumentError(err)) {
            console.warn(
              `[VoiceSession] Live setup failed (${errMsg}); retrying without optional Live config fields`
            );
            omitOptionalFields = true;
            reconnectedMinimalForRole = true;
            for (const field of OPTIONAL_LIVE_CONFIG_FIELDS) {
              disabledFields.add(field);
            }
            continue;
          } else if (/closed before setup completed/i.test(errMsg)) {
            console.warn(
              `[VoiceSession] Live setup failed (${errMsg}); retrying once with minimal LiveConnectConfig`
            );
            omitOptionalFields = true;
            reconnectedMinimalForRole = true;
            for (const field of OPTIONAL_LIVE_CONFIG_FIELDS) {
              disabledFields.add(field);
            }
            continue;
          }
        }

        console.error("[VoiceSession] Live connect failed:", errMsg, {
          model,
          baseUrl: process.env.GOOGLE_GEMINI_BASE_URL ?? "default",
          apiVersion: process.env.GOOGLE_GENAI_API_VERSION ?? "default",
        });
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

      firstTurnCompleted = false;
      reconnectedMinimalForRole = false;
      reconnectedResumptionForRole = false;
      latestResumptionHandle = null;
      firstTurnAudioBuffer.drain();
      firstTurnTextQueue.length = 0;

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

      // Flush any text inputs queued during hand-off
      while (queuedHandoffTexts.length > 0) {
        const queuedText = queuedHandoffTexts.shift()!;
        if (!firstTurnCompleted) {
          firstTurnTextQueue.push(queuedText);
        }
        pendingCallerTranscript = queuedText;
        turnCallerEvaluated = false;
        lastInputTranscriptionAt = Date.now();
        currentTurnLatencyMs = undefined;
        liveSession.sendRealtimeInput({ text: queuedText });
      }
    } catch (err) {
      handoffAudioBuffer.drain();
      queuedHandoffTexts.length = 0;
      console.error(
        "[VoiceSession] Specialist hand-off error:",
        extractLiveEventMessage(err, "Failed to complete specialist hand-off")
      );
      sendDisconnectError(err, "Failed to complete specialist hand-off");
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
    sendDisconnectError(err, "Failed to open Gemini Live session");
    closed = true;
    clientWs.close();
    return;
  }

  clientWs.on("message", (raw) => {
    if (closed) return;
    try {
      const msg = JSON.parse(raw.toString()) as { audio?: string; text?: string };
      if (msg.audio) {
        if (!firstTurnCompleted) {
          firstTurnAudioBuffer.push(msg.audio);
        }
        if (handoffInProgress || minimalReconnectInProgress || !liveSession) {
          if (handoffInProgress) {
            handoffAudioBuffer.push(msg.audio);
          }
          return;
        }
        liveSession.sendRealtimeInput({
          audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" },
        });
      } else if (msg.text && msg.text.trim()) {
        const callerText = msg.text.trim();
        const detected = detectLanguageFromText(callerText);
        ctx.detectedLanguage = detected;
        safeSend({
          type: "interim_caller",
          text: callerText,
          detectedLanguage: detected,
        });

        if (handoffInProgress) {
          queuedHandoffTexts.push(callerText);
          return;
        }

        if (minimalReconnectInProgress || !liveSession) {
          if (!firstTurnCompleted) {
            firstTurnTextQueue.push(callerText);
          } else {
            queuedHandoffTexts.push(callerText);
          }
          return;
        }

        // If typed input crosses escalation gate before FrontAgent starts, hand off immediately
        if (!ctx.escalated) {
          const preCheck = evaluatePreResponseEscalation(callerText, ctx);
          if (preCheck.shouldEscalate) {
            triggerImmediateFrontHandoff(callerText);
            return;
          }
        }

        if (!firstTurnCompleted) {
          firstTurnTextQueue.push(callerText);
        }
        pendingCallerTranscript = callerText;
        turnCallerEvaluated = false;
        lastInputTranscriptionAt = Date.now();
        currentTurnLatencyMs = undefined;
        liveSession.sendRealtimeInput({ text: callerText });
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
    firstTurnAudioBuffer.drain();
    queuedHandoffTexts.length = 0;
    firstTurnTextQueue.length = 0;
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
