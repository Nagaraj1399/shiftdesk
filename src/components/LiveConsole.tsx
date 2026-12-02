import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertTriangle,
  ArrowRight,
  Cpu,
  Database,
  Mic,
  RefreshCw,
  Send,
  ShieldAlert,
  Square,
  Ticket,
  UserCheck,
} from "lucide-react";
import type { ConversationContextSnapshot, ToolCallRecord, TurnRecord } from "../types";
import type { VoiceAudioEngine } from "../lib/audioClient";
import { computeSyntheticVoiceWave } from "../lib/demoScript";
import { getLanguageMeta } from "../lib/languages";
import { HoloOrb, type HoloOrbState } from "./HoloOrb";
import { SentimentGauge } from "./SentimentGauge";
import { SpatialPanel } from "./SpatialPanel";

interface LiveConsoleProps {
  context: ConversationContextSnapshot;
  aiConfigured?: boolean;
  aiMode?: "api-key" | "vertex";
  demoActive?: boolean;
  voiceStatus: "idle" | "connecting" | "connected" | "error";
  voiceError: string | null;
  micPermissionDenied: boolean;
  micLevel: number;
  agentAudioLevel: number;
  audioEngineRef: React.RefObject<VoiceAudioEngine | null>;
  interimCaller: string;
  interimAgent: string;
  sendingTurn: boolean;
  handingOff: boolean;
  didEscalateThisTurn: boolean;
  pendingToolCalls?: ToolCallRecord[];
  demoSpeaking?: boolean;
  textError: string | null;
  textErrorRetryable?: boolean;
  onStartVoice: () => void;
  onStopVoice: () => void;
  onDismissMicDenied: () => void;
  onSendTextTurn: (text: string) => Promise<void>;
  onRetryTextTurn?: () => Promise<void>;
}

const SCENARIO_CARDS = [
  {
    accessibleName: "Check booking BK-1001",
    title: "Routine booking check",
    subtitle: "Lookup booking status",
    prompt: "Can you check the status of booking BK-1001?",
  },
  {
    accessibleName: "Stock check SKU-103",
    title: "Stock check",
    subtitle: "Verify warehouse qty",
    prompt: "Is compressor capacitor SKU-103 in stock right now?",
  },
  {
    accessibleName: "Trigger A2A escalation",
    title: "Angry repeat caller → escalation",
    subtitle: "Zero-repeat hand-off",
    prompt:
      "This is the third time I've called about booking BK-1001 and it is still not fixed! I need a specialist right now.",
  },
  {
    accessibleName: "Tamil code-switch",
    title: "Tamil code-switch",
    subtitle: "Multilingual support",
    prompt: "Vanakkam, booking BK-1002 status enna irukku?",
  },
  {
    accessibleName: "Multilingual",
    title: "Multilingual",
    subtitle: "Telugu booking check",
    prompt: "నమస్కారం, బుకింగ్ BK-1004 స్థితి ఏమిటి?",
  },
];

function formatLanguageCode(lang: string): { short: string; label: string } {
  const meta = getLanguageMeta(lang);
  return { short: meta.nativeLabel, label: meta.label };
}

function summarizeToolResult(tc: ToolCallRecord): string {
  const res = tc.result as Record<string, unknown> | null;
  if (!res) return "ok";
  if (res.found === false) return "not found";
  if (tc.name === "get_booking" && "status" in res) {
    return `${String(res.status)} · ${String(res.slot_time ?? "")}`.trim();
  }
  if (tc.name === "get_inventory_item" && "qty_available" in res) {
    return `${String(res.qty_available)} units`;
  }
  if (tc.name === "create_ticket" && "id" in res) {
    return `${String(res.id)} (${String(res.status ?? "open")})`;
  }
  if (Array.isArray(res.items)) return `${res.items.length} hits`;
  if (Array.isArray(res.bookings)) return `${res.bookings.length} hits`;
  return "grounded";
}

function formatToolArgsInline(args: Record<string, unknown>): string {
  const entries = Object.entries(args);
  if (entries.length === 0) return "";
  return entries.map(([k, v]) => `${k}=${String(v)}`).join(", ");
}

function extractTransferredIds(turns: TurnRecord[]): string {
  const found = new Set<string>();
  const idPattern = /\b(?:BK|SKU|TK|TKT)-\d+\b/gi;
  for (const turn of turns) {
    const matches = turn.text.match(idPattern);
    if (matches) {
      for (const m of matches) found.add(m.toUpperCase());
    }
    if (turn.toolCalls) {
      for (const tc of turn.toolCalls) {
        const argMatches = JSON.stringify(tc.args).match(idPattern);
        if (argMatches) {
          for (const m of argMatches) found.add(m.toUpperCase());
        }
        const resMatches = JSON.stringify(tc.result).match(idPattern);
        if (resMatches) {
          for (const m of resMatches) found.add(m.toUpperCase());
        }
      }
    }
  }
  if (found.size === 0) return "shared IDs";
  return Array.from(found).slice(0, 3).join(", ");
}

export const LiveConsole: React.FC<LiveConsoleProps> = ({
  context,
  aiConfigured = true,
  aiMode = "api-key",
  demoActive = false,
  voiceStatus,
  voiceError,
  micPermissionDenied,
  micLevel,
  agentAudioLevel,
  audioEngineRef,
  interimCaller,
  interimAgent,
  sendingTurn,
  handingOff,
  didEscalateThisTurn,
  pendingToolCalls,
  demoSpeaking = false,
  textError,
  textErrorRetryable = false,
  onStartVoice,
  onStopVoice,
  onDismissMicDenied,
  onSendTextTurn,
  onRetryTextTurn,
}) => {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  // Word-by-word holographic reveal state + synthetic speaking envelope for text replies
  const [revealedWordCount, setRevealedWordCount] = useState<number>(Infinity);
  const [isSynthesizingReply, setIsSynthesizingReply] = useState(false);
  const lastAnimatedTurnIdRef = useRef<string | null>(null);
  const syntheticAmpRef = useRef(0);

  const lastCallerTurn = useMemo(() => {
    for (let i = context.turns.length - 1; i >= 0; i -= 1) {
      if (context.turns[i].speaker === "caller") return context.turns[i];
    }
    return null;
  }, [context.turns]);

  const lastAgentTurn = useMemo(() => {
    for (let i = context.turns.length - 1; i >= 0; i -= 1) {
      if (context.turns[i].speaker === "agent") return context.turns[i];
    }
    return null;
  }, [context.turns]);

  // Animate word-by-word caption reveal & drive synthetic speaking amplitude when a new agent reply lands
  useEffect(() => {
    if (!lastAgentTurn) {
      lastAnimatedTurnIdRef.current = null;
      setRevealedWordCount(Infinity);
      setIsSynthesizingReply(false);
      syntheticAmpRef.current = 0;
      return;
    }
    if (lastAnimatedTurnIdRef.current === lastAgentTurn.id) return;
    lastAnimatedTurnIdRef.current = lastAgentTurn.id;

    const words = lastAgentTurn.text.trim().split(/\s+/).filter(Boolean);
    if (prefersReducedMotion || words.length <= 1) {
      setRevealedWordCount(words.length);
      setIsSynthesizingReply(false);
      syntheticAmpRef.current = 0;
      return;
    }

    setRevealedWordCount(0);
    setIsSynthesizingReply(true);
    const totalMs = Math.min(1350, Math.max(420, words.length * 46));
    const startTs = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const elapsed = now - startTs;
      const progress = Math.min(1, elapsed / totalMs);
      const nextCount = Math.max(1, Math.ceil(progress * words.length));
      setRevealedWordCount(nextCount);

      if (progress < 1) {
        // Natural syllabic speech envelope for the 3D orb while text reveals
        syntheticAmpRef.current =
          0.32 + 0.36 * Math.abs(Math.sin(elapsed * 0.015)) + 0.14 * Math.sin(elapsed * 0.037);
        rafId = window.requestAnimationFrame(step);
      } else {
        setRevealedWordCount(words.length);
        setIsSynthesizingReply(false);
        syntheticAmpRef.current = 0;
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
      syntheticAmpRef.current = 0;
    };
  }, [lastAgentTurn, prefersReducedMotion]);

  // Keep driving synthetic speaking envelope at 60fps during scripted demo speaking beats
  useEffect(() => {
    if (!demoSpeaking || prefersReducedMotion) return;
    let rafId = 0;
    const tick = (now: number) => {
      syntheticAmpRef.current = computeSyntheticVoiceWave(now, 0.9);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      syntheticAmpRef.current = 0;
    };
  }, [demoSpeaking, prefersReducedMotion]);

  // Collect all tool calls (committed + in-flight during thinking) for spatial tool cards
  const recentToolEvents = useMemo(() => {
    const items: Array<{ tc: ToolCallRecord; latencyMs?: number; turnId: string }> = [];
    for (const turn of context.turns) {
      if (turn.toolCalls && turn.toolCalls.length > 0) {
        for (const tc of turn.toolCalls) {
          items.push({ tc, latencyMs: turn.latencyMs, turnId: turn.id });
        }
      }
    }
    if (pendingToolCalls && pendingToolCalls.length > 0) {
      for (const tc of pendingToolCalls) {
        items.push({ tc, turnId: "pending" });
      }
    }
    return items.slice(-6).reverse();
  }, [context.turns, pendingToolCalls]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sendingTurn) return;
    setDraft("");
    await onSendTextTurn(trimmed);
  };

  const handleUseTextInstead = () => {
    onDismissMicDenied();
    inputRef.current?.focus();
  };

  const lastLatencyMs = lastAgentTurn?.latencyMs;
  const latencyBadgeStyle =
    lastLatencyMs === undefined
      ? null
      : lastLatencyMs < 1000
        ? {
            color: "var(--lime)",
            bg: "rgba(61, 255, 181, 0.1)",
            border: "rgba(61, 255, 181, 0.38)",
          }
        : lastLatencyMs < 1500
          ? {
              color: "var(--amber)",
              bg: "rgba(255, 184, 77, 0.12)",
              border: "rgba(255, 184, 77, 0.38)",
            }
          : {
              color: "var(--coral)",
              bg: "rgba(255, 92, 122, 0.14)",
              border: "rgba(255, 92, 122, 0.42)",
            };

  const orbState: HoloOrbState = handingOff
    ? "Handing off"
    : sendingTurn
      ? "Thinking"
      : interimAgent.length > 0 ||
          agentAudioLevel > 0.04 ||
          isSynthesizingReply ||
          demoSpeaking
        ? "Speaking"
        : voiceStatus === "connected"
          ? "Listening"
          : "Ready";

  const orbAudioLevel = orbState === "Speaking" ? agentAudioLevel : micLevel;
  const langInfo = formatLanguageCode(context.detectedLanguage);
  const latestSentimentPoint =
    context.sentimentHistory.length > 0
      ? context.sentimentHistory[context.sentimentHistory.length - 1]
      : null;

  const isAgentInterimEscalation = interimAgent
    ? context.activeAgent === "escalation"
    : lastAgentTurn?.agentRole === "escalation";

  const captionAgentText = interimAgent || lastAgentTurn?.text || "";
  const captionWords = useMemo(
    () => (captionAgentText ? captionAgentText.split(/\s+/) : []),
    [captionAgentText]
  );

  const transferredIdsSummary = useMemo(
    () => extractTransferredIds(context.turns),
    [context.turns]
  );

  return (
    <div className="space-y-5">
      {/* Clear Setup Notice when neither Gemini API Key nor Vertex AI config is present */}
      {!aiConfigured && (
        <div
          data-testid="setup-notice-banner"
          role="status"
          className="holo-glass holo-scanlines px-5 py-4 flex items-start gap-3"
          style={{ borderColor: "rgba(255, 184, 77, 0.45)" }}
        >
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" style={{ color: "var(--amber)" }} />
          <div className="space-y-1">
            <div className="text-sm font-semibold" style={{ color: "var(--text)" }}>
              Gemini credentials required for live voice &amp; AI turns
            </div>
            <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
              {aiMode === "vertex" ? (
                <>
                  Vertex AI mode is selected (<code className="font-mono">GOOGLE_GENAI_USE_VERTEXAI=true</code>), but{" "}
                  <code className="font-mono">GOOGLE_CLOUD_PROJECT</code> is not set. Configure{" "}
                  <code className="font-mono">GOOGLE_CLOUD_PROJECT</code> and{" "}
                  <code className="font-mono">GOOGLE_CLOUD_LOCATION</code> in your environment, then restart the server. You can still inspect SQLite Data, Metrics, and Architecture below.
                </>
              ) : (
                <>
                  No <code className="font-mono">GEMINI_API_KEY</code> or Vertex AI configuration is currently set. Add{" "}
                  <code className="font-mono">GEMINI_API_KEY</code> in AI Studio Secrets or{" "}
                  <code className="font-mono">.env</code> (or set{" "}
                  <code className="font-mono">GOOGLE_GENAI_USE_VERTEXAI=true</code> with{" "}
                  <code className="font-mono">GOOGLE_CLOUD_PROJECT</code>) to enable live voice and AI replies. You can still explore SQLite Data, Metrics, and Architecture below.
                </>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Dramatic Full-Width Holographic Escalation Sweep Banner */}
      <AnimatePresence>
        {context.escalated && (
          <motion.div
            data-testid="escalation-banner"
            role="status"
            initial={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 0.4, clipPath: "inset(0 100% 0 0)" }
            }
            animate={{ opacity: 1, clipPath: "inset(0 0% 0 0)" }}
            exit={{ opacity: 0, clipPath: "inset(0 0 0 100%)" }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="relative overflow-hidden rounded-[18px] px-5 py-4 border"
            style={{
              background:
                "linear-gradient(105deg, rgba(0,229,255,0.22) 0%, rgba(124,77,255,0.24) 45%, rgba(255,92,122,0.3) 100%)",
              borderColor: "rgba(255, 92, 122, 0.58)",
              backdropFilter: "blur(18px)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.14), 0 0 36px rgba(255, 92, 122, 0.28)",
            }}
          >
            <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" style={{ color: "var(--coral)" }} />
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span
                      className="font-hud text-[10px] font-bold px-2.5 py-0.5 rounded-full"
                      style={{
                        background: "rgba(255, 92, 122, 0.22)",
                        color: "var(--coral)",
                        border: "1px solid rgba(255, 92, 122, 0.48)",
                        boxShadow: "0 0 14px rgba(255, 92, 122, 0.35)",
                      }}
                    >
                      ESCALATED
                    </span>
                    <ArrowRight className="h-4 w-4" style={{ color: "var(--coral)" }} />
                    <span className="font-semibold" style={{ color: "var(--text)" }}>
                      Handing off to Specialist · {context.turns.length} turns and {transferredIdsSummary} transferred · the caller won&apos;t repeat anything
                    </span>
                  </div>
                  <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
                    {context.escalationReason ?? "Deterministic sentiment or complexity gate crossed."}
                  </p>
                </div>
              </div>
              <div className="text-xs font-mono tabular-nums shrink-0" style={{ color: "var(--coral)" }}>
                Score {context.sentimentScore.toFixed(2)} / Gate {context.escalationThreshold.toFixed(2)}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Disconnected / WebSocket Error Banner */}
      {voiceStatus === "error" && voiceError && !micPermissionDenied && (
        <div
          data-testid="voice-error-banner"
          role="alert"
          className="holo-glass holo-scanlines flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-5 py-3.5"
          style={{ borderColor: "rgba(255, 184, 77, 0.48)" }}
        >
          <div className="flex items-center gap-2.5 text-sm" style={{ color: "var(--text)" }}>
            <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: "var(--amber)" }} />
            <span>
              <strong className="font-semibold" style={{ color: "var(--amber)" }}>
                Voice stream disconnected:
              </strong>{" "}
              {voiceError}
            </span>
          </div>
          <button
            type="button"
            onClick={onStartVoice}
            className="holo-focus inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold text-white transition-transform active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
            style={{
              background: "linear-gradient(120deg, var(--cyan) 0%, var(--violet) 55%, var(--magenta) 100%)",
              boxShadow: "0 0 22px rgba(var(--accent-rgb), 0.35)",
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reconnect Voice
          </button>
        </div>
      )}

      {/* Friendly Microphone Permission Denied Card */}
      {micPermissionDenied && (
        <div
          role="alert"
          className="holo-glass holo-scanlines flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 px-5 py-4"
          style={{ borderColor: "rgba(255, 184, 77, 0.45)" }}
        >
          <div className="space-y-1">
            <div className="text-sm font-semibold" style={{ color: "var(--text)" }}>
              Microphone access is blocked
            </div>
            <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
              Click the lock or site-settings icon in your browser&apos;s address bar, allow Microphone permission, and tap talk again—or continue seamlessly with text below.
            </p>
          </div>
          <button
            type="button"
            onClick={handleUseTextInstead}
            className="holo-focus px-4 py-2 rounded-full text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            style={{
              background: "linear-gradient(120deg, var(--cyan) 0%, var(--violet) 55%, var(--magenta) 100%)",
            }}
          >
            Use text instead
          </button>
        </div>
      )}

      {/* Main Responsive 2-Column Spatial Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left/Center Spatial Hero: 3D Voice Orb + Captions + Talk Button + Controls */}
        <section
          className="lg:col-span-8 holo-glass holo-scanlines p-5 sm:p-7 flex flex-col gap-6 transition-colors duration-300"
          style={{
            borderColor: "rgba(var(--accent-rgb), 0.28)",
          }}
        >
          {/* Top HUD Telemetry Bar */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b"
            style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}
          >
            <div className="flex items-center gap-2.5 text-xs">
              <span
                className="h-2 w-2 rounded-full inline-block"
                style={{
                  backgroundColor:
                    voiceStatus === "connected"
                      ? "var(--lime)"
                      : voiceStatus === "connecting"
                        ? "var(--amber)"
                        : "var(--muted)",
                  boxShadow:
                    voiceStatus === "connected"
                      ? "0 0 10px var(--lime)"
                      : voiceStatus === "connecting"
                        ? "0 0 10px var(--amber)"
                        : undefined,
                }}
                aria-hidden="true"
              />
              <span
                className="font-medium tracking-wide"
                style={{
                  color: demoActive
                    ? "var(--amber)"
                    : voiceStatus === "connected"
                      ? "var(--lime)"
                      : "var(--muted)",
                }}
              >
                {demoActive
                  ? "Demo mode · scripted"
                  : voiceStatus === "connected"
                    ? "Gemini Live Connected"
                    : voiceStatus === "connecting"
                      ? "Connecting Live API…"
                      : "Voice Standby"}
              </span>
            </div>

            {/* HUD Chips: Language, Latency, Active Agent */}
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="font-mono text-xs px-3 py-1 rounded-full"
                style={{
                  background: "rgba(12, 16, 36, 0.72)",
                  border: "1px solid rgba(120, 200, 255, 0.22)",
                  color: "var(--text)",
                }}
                title={`Detected language: ${langInfo.label}`}
              >
                {langInfo.short}
              </span>

              {lastLatencyMs !== undefined && latencyBadgeStyle && (
                <span
                  className="font-mono text-xs px-3 py-1 rounded-full tabular-nums"
                  style={{
                    background: latencyBadgeStyle.bg,
                    border: `1px solid ${latencyBadgeStyle.border}`,
                    color: latencyBadgeStyle.color,
                  }}
                >
                  Response {lastLatencyMs} ms
                </span>
              )}

              <span
                className="font-hud text-[10px] px-3 py-1 rounded-full"
                style={{
                  background: "rgba(var(--accent-rgb), 0.12)",
                  border: "1px solid rgba(var(--accent-rgb), 0.35)",
                  color: "var(--accent)",
                }}
              >
                {context.activeAgent === "escalation" ? "EscalationAgent" : "FrontAgent"}
              </span>
            </div>
          </div>

          {/* Center 3D HoloOrb */}
          <div className="flex flex-col items-center justify-center pt-1 pb-2 gap-5">
            <HoloOrb
              state={orbState}
              activeAgent={context.activeAgent}
              audioLevel={orbAudioLevel}
              language={context.detectedLanguage}
              audioEngineRef={audioEngineRef}
              syntheticAmpRef={syntheticAmpRef}
              didEscalateThisTurn={didEscalateThisTurn}
            />

            {/* Holographic Live Captions (22-26px, speaker HUD labels, word-by-word glow reveal) */}
            <div
              className="w-full rounded-[16px] px-4 py-4 sm:px-6 sm:py-5 min-h-[146px] flex flex-col justify-center"
              style={{
                background: "rgba(5, 6, 15, 0.56)",
                border: "1px solid rgba(120, 200, 255, 0.16)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.06)",
              }}
            >
              {context.turns.length === 0 && !interimCaller && !interimAgent ? (
                <p className="text-center text-sm sm:text-base" style={{ color: "var(--muted)" }}>
                  Tap the orb link below or launch a scenario — routine SQLite lookups stay with{" "}
                  <span style={{ color: "var(--cyan)" }}>FrontAgent</span>, while caller frustration triggers an instant{" "}
                  <span style={{ color: "var(--coral)" }}>Specialist</span> hand-off.
                </p>
              ) : (
                <div className="space-y-4">
                  {(interimCaller || lastCallerTurn) && (
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className="font-hud text-[10px] font-semibold"
                          style={{ color: "var(--muted)" }}
                        >
                          CALLER
                        </span>
                        {interimCaller && (
                          <span className="font-mono text-[11px]" style={{ color: "var(--cyan)" }}>
                            live stream…
                          </span>
                        )}
                      </div>
                      <p
                        className="text-[18px] sm:text-[20px] leading-snug font-normal"
                        style={{ color: interimCaller ? "var(--muted)" : "var(--text)" }}
                      >
                        {interimCaller || lastCallerTurn?.text}
                        {interimCaller && (
                          <span
                            aria-hidden="true"
                            className="inline-block w-2 h-4 ml-1 align-middle animate-pulse"
                            style={{ backgroundColor: "var(--cyan)" }}
                          />
                        )}
                      </p>
                    </div>
                  )}

                  {(interimAgent || lastAgentTurn) && (
                    <div
                      className="space-y-1.5 pt-3 border-t"
                      style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="font-hud text-[10px] font-semibold"
                          style={{
                            color: isAgentInterimEscalation ? "var(--coral)" : "var(--cyan)",
                          }}
                        >
                          {isAgentInterimEscalation ? "SPECIALIST" : "FRONTAGENT"}
                        </span>
                        {interimAgent && (
                          <span className="font-mono text-[11px]" style={{ color: "var(--accent)" }}>
                            speaking…
                          </span>
                        )}
                      </div>

                      {interimAgent ? (
                        <p
                          className="text-[22px] sm:text-[26px] leading-[1.35] font-medium"
                          style={{
                            color: "var(--text)",
                            textShadow: "0 0 18px rgba(var(--accent-rgb), 0.25)",
                          }}
                        >
                          {interimAgent}
                        </p>
                      ) : (
                        <p
                          className="text-[22px] sm:text-[26px] leading-[1.35] font-medium"
                          style={{ color: "var(--text)" }}
                        >
                          {captionWords.map((word, idx) => {
                            const isRevealed = idx < revealedWordCount;
                            return (
                              <span
                                key={`${lastAgentTurn?.id ?? "turn"}-w-${idx}`}
                                style={{
                                  opacity: isRevealed ? 1 : 0.15,
                                  textShadow: isRevealed
                                    ? "0 0 18px rgba(var(--accent-rgb), 0.35)"
                                    : "none",
                                  transition: "opacity 140ms ease-out",
                                }}
                              >
                                {word}
                                {idx < captionWords.length - 1 ? " " : ""}
                              </span>
                            );
                          })}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 76px Round Holographic Talk Button with Rotating Conic Gradient Ring */}
            <div className="flex flex-col items-center gap-2.5 pt-1">
              <div className="relative flex items-center justify-center w-[76px] h-[76px]">
                {/* Pulsing outer shock ring when connected */}
                {voiceStatus === "connected" && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full animate-holo-pulse-ring"
                    style={{
                      border: "2px solid var(--coral)",
                      boxShadow: "0 0 22px rgba(255, 92, 122, 0.55)",
                    }}
                  />
                )}

                {/* Rotating conic gradient ring */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full animate-holo-conic"
                  style={{
                    background:
                      voiceStatus === "connected"
                        ? "conic-gradient(from 0deg, var(--coral), var(--magenta), var(--violet), var(--coral))"
                        : "conic-gradient(from 0deg, var(--cyan), var(--violet), var(--magenta), var(--cyan))",
                    boxShadow: "0 0 28px rgba(var(--accent-rgb), 0.45)",
                  }}
                />

                {voiceStatus === "connected" ? (
                  <button
                    type="button"
                    onClick={onStopVoice}
                    aria-label="End call"
                    className="holo-focus relative z-10 w-[68px] h-[68px] rounded-full flex items-center justify-center transition-transform hover:scale-[1.03] active:scale-[0.96] cursor-pointer"
                    style={{
                      background: "radial-gradient(circle at 35% 30%, #241022 0%, #05060F 85%)",
                      color: "var(--coral)",
                    }}
                  >
                    <Square className="h-6 w-6 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStartVoice}
                    disabled={voiceStatus === "connecting"}
                    aria-label="Start Live Voice"
                    className="holo-focus relative z-10 w-[68px] h-[68px] rounded-full flex items-center justify-center transition-transform hover:scale-[1.03] active:scale-[0.96] disabled:opacity-60 cursor-pointer"
                    style={{
                      background: "radial-gradient(circle at 35% 30%, #101A3B 0%, #05060F 85%)",
                      color: "var(--text)",
                    }}
                  >
                    <Mic
                      className={`h-6 w-6 ${voiceStatus === "connecting" ? "animate-pulse" : ""}`}
                      style={{ color: "var(--accent)" }}
                    />
                  </button>
                )}
              </div>

              <div className="flex flex-col items-center gap-0.5">
                <span className="font-hud text-[10px] font-semibold" style={{ color: "var(--text)" }}>
                  {voiceStatus === "connected"
                    ? "End call"
                    : voiceStatus === "connecting"
                      ? "Connecting…"
                      : "Tap to talk"}
                </span>
                <span className="text-[11px]" style={{ color: "var(--muted)" }}>
                  Use headphones for best results
                </span>
              </div>
            </div>
          </div>

          {/* Scenario Cards Row */}
          <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}>
            <div className="font-hud text-[10px] font-semibold" style={{ color: "var(--muted)" }}>
              Quick scenarios
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
              {SCENARIO_CARDS.map((card) => (
                <button
                  key={card.accessibleName}
                  type="button"
                  aria-label={card.accessibleName}
                  disabled={sendingTurn}
                  onClick={() => void onSendTextTurn(card.prompt)}
                  className="holo-focus text-left rounded-[14px] px-3.5 py-2.5 transition-all disabled:opacity-50 cursor-pointer hover:-translate-y-0.5"
                  style={{
                    background: "rgba(12, 16, 36, 0.65)",
                    border: "1px solid rgba(120, 200, 255, 0.2)",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08)",
                  }}
                >
                  <div className="text-xs font-semibold truncate" style={{ color: "var(--text)" }}>
                    {card.title}
                  </div>
                  <div className="text-[11px] mt-0.5 truncate" style={{ color: "var(--muted)" }}>
                    {card.subtitle}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Friendly Model Busy / Error Toast + Secondary Text Composer */}
          <div className="space-y-3">
            {textError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 text-xs rounded-[14px] px-4 py-3"
                style={{
                  background: "rgba(255, 92, 122, 0.14)",
                  border: "1px solid rgba(255, 92, 122, 0.45)",
                  color: "#FFE2E8",
                }}
              >
                <span>{textError}</span>
                {textErrorRetryable && onRetryTextTurn && (
                  <button
                    type="button"
                    disabled={sendingTurn}
                    onClick={() => void onRetryTextTurn()}
                    className="holo-focus inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    style={{ background: "var(--coral)" }}
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Type instead… type a caller utterance (EN, தமிழ், हिंदी, తెలుగు…)"
                aria-label="Type instead"
                className="holo-focus flex-1 rounded-full px-4 py-2.5 text-sm transition-colors"
                style={{
                  background: "rgba(5, 6, 15, 0.65)",
                  border: "1px solid rgba(120, 200, 255, 0.22)",
                  color: "var(--text)",
                }}
              />
              <button
                type="submit"
                aria-label="Send Turn"
                disabled={sendingTurn || !draft.trim()}
                className="holo-focus inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full text-sm font-semibold text-white disabled:opacity-45 transition-transform active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
                style={{
                  background: "linear-gradient(120deg, var(--cyan) 0%, var(--violet) 55%, var(--magenta) 100%)",
                  boxShadow: "0 0 22px rgba(var(--accent-rgb), 0.28)",
                }}
              >
                <Send className="h-4 w-4" />
                <span>{sendingTurn ? "Routing…" : "Send"}</span>
              </button>
            </form>
          </div>
        </section>

        {/* Right Column: Spatial Tilt Panels (Shared Context, Sentiment, Tool Calls) */}
        <aside className="lg:col-span-4 flex flex-col gap-5">
          {/* Card 1: Shared Context */}
          <SpatialPanel className="p-5 space-y-4">
            <div className="pb-3 border-b flex items-center justify-between" style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}>
              <div>
                <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--accent)" }}>
                  Shared Context
                </h2>
                <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
                  Passed by reference on A2A hand-off
                </p>
              </div>
              <Cpu className="h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} />
            </div>

            <dl className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt style={{ color: "var(--muted)" }}>Active agent</dt>
                <dd
                  className="font-semibold flex items-center gap-1.5"
                  style={{
                    color: context.activeAgent === "escalation" ? "var(--coral)" : "var(--cyan)",
                  }}
                >
                  <UserCheck className="h-4 w-4" />
                  <span>
                    {context.activeAgent === "escalation" ? "EscalationAgent" : "FrontAgent"}
                  </span>
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt style={{ color: "var(--muted)" }}>Customer</dt>
                <dd className="font-medium truncate max-w-[180px]" style={{ color: "var(--text)" }}>
                  {context.customerName ?? "Unidentified"}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt style={{ color: "var(--muted)" }}>Language</dt>
                <dd className="font-mono text-xs" style={{ color: "var(--text)" }}>
                  {langInfo.short} · {langInfo.label}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt style={{ color: "var(--muted)" }}>Turns</dt>
                <dd className="font-mono tabular-nums" style={{ color: "var(--text)" }}>
                  {context.turns.length}
                </dd>
              </div>
            </dl>
          </SpatialPanel>

          {/* Card 2: Holographic Sentiment Gauge */}
          <SpatialPanel className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--accent)" }}>
                Sentiment Gate
              </h2>
              <span className="font-mono text-[11px]" style={{ color: "var(--muted)" }}>
                Threshold {context.escalationThreshold.toFixed(2)}
              </span>
            </div>

            <SentimentGauge
              score={context.sentimentScore}
              threshold={context.escalationThreshold}
            />

            <div className="pt-2 border-t space-y-2" style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}>
              <div className="font-hud text-[10px]" style={{ color: "var(--muted)" }}>
                Last Signals
              </div>
              {latestSentimentPoint && latestSentimentPoint.signals.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {latestSentimentPoint.signals.map((sig) => {
                    const neg =
                      sig.includes("frustration") ||
                      sig.includes("escalation") ||
                      sig.includes("unresolved");
                    return (
                      <span
                        key={sig}
                        className="font-mono text-[11px] px-2.5 py-0.5 rounded-full"
                        style={{
                          background: neg ? "rgba(255, 92, 122, 0.14)" : "rgba(12, 16, 36, 0.72)",
                          border: neg
                            ? "1px solid rgba(255, 92, 122, 0.42)"
                            : "1px solid rgba(120, 200, 255, 0.2)",
                          color: neg ? "var(--coral)" : "var(--muted)",
                        }}
                      >
                        {sig}
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs" style={{ color: "var(--faint)" }}>
                  No escalation signals triggered yet.
                </p>
              )}
            </div>
          </SpatialPanel>

          {/* Card 3: Spatial Tool Call Cards */}
          <SpatialPanel className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--lime)" }}>
                Tool Calls
              </h2>
              <span className="font-mono text-[11px]" style={{ color: "var(--muted)" }}>
                SQLite Grounded
              </span>
            </div>

            {recentToolEvents.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--faint)" }}>
                Booking lookups, warehouse inventory checks, and escalation tickets appear here in real time.
              </p>
            ) : (
              <div className="space-y-2.5">
                <AnimatePresence initial={false}>
                  {recentToolEvents.map(({ tc, latencyMs, turnId }, idx) => {
                    const isTicket = tc.name === "create_ticket";
                    const accentHex = isTicket ? "var(--coral)" : "var(--lime)";
                    const borderStyle = isTicket
                      ? "1px solid rgba(255, 92, 122, 0.52)"
                      : "1px solid rgba(61, 255, 181, 0.45)";
                    const glowStyle = isTicket
                      ? "0 0 18px rgba(255, 92, 122, 0.16)"
                      : "0 0 18px rgba(61, 255, 181, 0.14)";

                    return (
                      <motion.div
                        key={`${turnId}-${tc.name}-${tc.ts}-${idx}`}
                        initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94, y: 6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                        className="rounded-[12px] px-3 py-2.5 font-mono text-xs"
                        style={{
                          background: "rgba(5, 6, 15, 0.72)",
                          border: borderStyle,
                          boxShadow: glowStyle,
                        }}
                      >
                        <div className="flex items-center gap-1.5" style={{ color: accentHex }}>
                          {isTicket ? (
                            <Ticket className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <Database className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span className="truncate font-semibold">
                            {tc.name}({formatToolArgsInline(tc.args)})
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] flex items-center justify-between gap-2" style={{ color: "var(--text)" }}>
                          <span className="truncate">→ {summarizeToolResult(tc)}</span>
                          <span className="shrink-0 tabular-nums" style={{ color: "var(--muted)" }}>
                            · {latencyMs !== undefined ? `${latencyMs} ms` : "SQLite"}
                          </span>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </SpatialPanel>
        </aside>
      </div>
    </div>
  );
};
