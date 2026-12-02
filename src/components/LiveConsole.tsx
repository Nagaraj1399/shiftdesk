import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Compass,
  Copy,
  Cpu,
  Database,
  FileText,
  Mic,
  RefreshCw,
  Send,
  Share2,
  ShieldAlert,
  Sparkles,
  Square,
  Subtitles,
  Ticket,
  UserCheck,
  X,
} from "lucide-react";
import type {
  CallSummary,
  ConversationContextSnapshot,
  SessionCallMetric,
  ToolCallRecord,
  TurnRecord,
} from "../types";
import type { VoiceAudioEngine } from "../lib/audioClient";
import { computeSyntheticVoiceWave } from "../lib/demoScript";
import { getLanguageMeta, LANGUAGE_COVERAGE_CLAIM } from "../lib/languages";
import { HoloOrb, type HoloOrbState } from "./HoloOrb";
import { SentimentGauge } from "./SentimentGauge";
import { SpatialPanel } from "./SpatialPanel";

interface LiveConsoleProps {
  context: ConversationContextSnapshot;
  aiConfigured?: boolean;
  aiMode?: "api-key" | "vertex";
  demoActive?: boolean;
  voiceStatus: "idle" | "connecting" | "connected" | "error";
  wsReconnecting?: boolean;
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
  demoSubtitle?: string;
  showSubtitles?: boolean;
  onToggleSubtitles?: () => void;
  subtitleMap?: Record<string, string>;
  subtitlePendingIds?: Record<string, boolean>;
  callSummary?: CallSummary | null;
  summaryLoading?: boolean;
  summaryError?: string | null;
  onDismissSummary?: () => void;
  sessionHistory?: SessionCallMetric[];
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
    subtitle: "Chennai HVAC BK-1001",
    prompt: "Can you check the status of booking BK-1001?",
  },
  {
    accessibleName: "Stock check SKU-103",
    title: "Stock check",
    subtitle: "Capacitor SKU-103 qty",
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
    subtitle: "தமிழ் / Tanglish",
    prompt: "Vanakkam, booking BK-1002 status enna irukku?",
  },
  {
    accessibleName: "Telugu caller",
    title: "Telugu caller",
    subtitle: "తెలుగు · Chennai dispatch",
    prompt: "నమస్కారం, చెన్నై సర్వీస్ సెంటర్ బుకింగ్ BK-1004 స్థితి ఏమిటి?",
  },
  {
    accessibleName: "Spanish caller",
    title: "Spanish caller",
    subtitle: "Español · BK-1001",
    prompt: "Hola, ¿cuál es el estado de mi reserva BK-1001?",
  },
];

const TOUR_STORAGE_KEY = "shiftdesk_judge_tour_dismissed";

function readTourDismissed(): boolean {
  try {
    return window.localStorage.getItem(TOUR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeTourDismissed(): void {
  try {
    window.localStorage.setItem(TOUR_STORAGE_KEY, "1");
  } catch {
    // Ignore storage restrictions
  }
}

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

function extractTransferredIdsList(turns: TurnRecord[]): string[] {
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
          for (const m of argMatches ?? []) found.add(m.toUpperCase());
          for (const m of resMatches) found.add(m.toUpperCase());
        }
      }
    }
  }
  return Array.from(found).slice(0, 4);
}

function extractTransferredIds(turns: TurnRecord[]): string {
  const list = extractTransferredIdsList(turns);
  return list.length > 0 ? list.slice(0, 3).join(", ") : "shared IDs";
}

function extractFirstSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^.*?[.!?।؟](?:\s|$)/);
  if (match && match[0].trim().length >= 12) {
    return match[0].trim();
  }
  return trimmed.length > 180 ? `${trimmed.slice(0, 177)}…` : trimmed;
}

export const LiveConsole: React.FC<LiveConsoleProps> = ({
  context,
  aiConfigured = true,
  aiMode = "api-key",
  demoActive = false,
  voiceStatus,
  wsReconnecting = false,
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
  demoSubtitle,
  showSubtitles = true,
  onToggleSubtitles,
  subtitleMap = {},
  subtitlePendingIds = {},
  callSummary = null,
  summaryLoading = false,
  summaryError = null,
  onDismissSummary,
  sessionHistory = [],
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

  // D4: Dismissible 3-step Judge Tour
  const [tourDismissed, setTourDismissed] = useState<boolean>(() => readTourDismissed());

  // D2: Language switch chip pop key
  const [langPopKey, setLangPopKey] = useState(0);
  const prevLangRef = useRef(context.detectedLanguage);

  useEffect(() => {
    if (prevLangRef.current !== context.detectedLanguage) {
      prevLangRef.current = context.detectedLanguage;
      setLangPopKey((k) => k + 1);
    }
  }, [context.detectedLanguage]);

  // Word-by-word holographic reveal state + synthetic speaking envelope for text replies
  const [revealedWordCount, setRevealedWordCount] = useState<number>(Infinity);
  const [isSynthesizingReply, setIsSynthesizingReply] = useState(false);
  const lastAnimatedTurnIdRef = useRef<string | null>(null);
  const syntheticAmpRef = useRef(0);

  // D3: 4-second Specialist spotlight state
  const [spotlightText, setSpotlightText] = useState<string | null>(null);
  const [spotlightVisible, setSpotlightVisible] = useState(false);
  const shownSpotlightKeyRef = useRef<string | null>(null);

  // E1 & A3 Clipboard feedback state
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copiedLinkedIn, setCopiedLinkedIn] = useState(false);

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

  const firstSpecialistTurn = useMemo(
    () => context.turns.find((t) => t.speaker === "agent" && t.agentRole === "escalation") ?? null,
    [context.turns]
  );

  useEffect(() => {
    if (!firstSpecialistTurn) {
      shownSpotlightKeyRef.current = null;
      setSpotlightVisible(false);
      setSpotlightText(null);
      return;
    }
    const key = `${context.sessionId}:${firstSpecialistTurn.id}`;
    if (shownSpotlightKeyRef.current === key) return;
    shownSpotlightKeyRef.current = key;
    setSpotlightText(extractFirstSentence(firstSpecialistTurn.text));
    setSpotlightVisible(true);
    const timer = window.setTimeout(() => {
      setSpotlightVisible(false);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [context.sessionId, firstSpecialistTurn]);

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

  const handleDismissTour = () => {
    setTourDismissed(true);
    writeTourDismissed();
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

  const isNonEnglishAgentCaption = useMemo(() => {
    if (!captionAgentText) return false;
    if (context.detectedLanguage && context.detectedLanguage !== "en" && context.detectedLanguage !== "auto") {
      return true;
    }
    return /[^\x00-\x7F]/.test(captionAgentText);
  }, [captionAgentText, context.detectedLanguage]);

  const resolvedSubtitle = useMemo(() => {
    if (demoSubtitle) return demoSubtitle;
    if (lastAgentTurn && subtitleMap[lastAgentTurn.id]) {
      return subtitleMap[lastAgentTurn.id];
    }
    return null;
  }, [demoSubtitle, lastAgentTurn, subtitleMap]);

  const isSubtitlePending = Boolean(
    lastAgentTurn && !interimAgent && !resolvedSubtitle && subtitlePendingIds[lastAgentTurn.id]
  );

  const transferredIdsList = useMemo(
    () => extractTransferredIdsList(context.turns),
    [context.turns]
  );
  const transferredIdsSummary = useMemo(
    () => extractTransferredIds(context.turns),
    [context.turns]
  );

  const handleCopySummary = async () => {
    if (!callSummary) return;
    const text = [
      `ShiftDesk AI — Call Summary (${callSummary.sessionId})`,
      `Issue: ${callSummary.issue}`,
      `IDs: ${callSummary.ids.join(", ") || "none"}`,
      `Actions: ${callSummary.actionsTaken.join("; ")}`,
      callSummary.escalationReason ? `Escalation: ${callSummary.escalationReason}` : "",
      `Next step: ${callSummary.nextStep}`,
      `Summary (${getLanguageMeta(callSummary.callerLanguage).nativeLabel}): ${callSummary.summaryLocalized}`,
      `English: ${callSummary.summaryEnglish}`,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleShareLinkedIn = async () => {
    const allLatencies = [
      ...sessionHistory.flatMap((m) => m.latenciesMs),
      ...context.turns
        .filter((t) => t.speaker === "agent" && typeof t.latencyMs === "number")
        .map((t) => t.latencyMs!),
    ];
    const avgMs =
      allLatencies.length > 0
        ? Math.round(allLatencies.reduce((s, v) => s + v, 0) / allLatencies.length)
        : null;

    const metricSnippet = avgMs
      ? `Measured ${avgMs} ms time-to-first-response in this live session with zero caller repetition on specialist hand-off.`
      : `${callSummary?.ids.join(", ") || "Full call"} context carried into specialist hand-off with zero caller repetition.`;

    const postText = [
      "Just tested ShiftDesk AI — a real-time Gemini Live voice desk for frontline support teams that answers in the caller's language and hands off escalated calls to a specialist without making anyone repeat themselves.",
      metricSnippet,
      "Try it live: https://shiftdesk-ai.ai.studio/",
      "#BuildwithGemini @GoogleCloud @YourStory @Hack2skill",
    ].join("\n\n");

    try {
      await navigator.clipboard.writeText(postText);
      setCopiedLinkedIn(true);
      window.setTimeout(() => setCopiedLinkedIn(false), 2500);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 min-w-0">
      {/* C2 & A1: Story Framing + D4 Top-Right Judge Tour Row */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <p className="text-sm sm:text-base font-medium leading-snug" style={{ color: "var(--text)" }}>
            Voice desk for frontline teams: answers in the caller&apos;s language, hands off without repeats.
          </p>
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            Chennai HVAC &amp; appliance service centre · {LANGUAGE_COVERAGE_CLAIM}.
          </p>
        </div>

        {/* D4: Dismissible 3-Step Judge Tour Card */}
        {!tourDismissed && (
          <aside
            data-testid="judge-tour-card"
            aria-label="Judge tour"
            className="holo-glass px-3.5 py-2.5 w-full lg:w-[340px] shrink-0 space-y-2"
            style={{ borderColor: "rgba(0, 229, 255, 0.32)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="inline-flex items-center gap-1.5 font-hud text-[10px] font-semibold"
                style={{ color: "var(--cyan)" }}
              >
                <Compass className="h-3.5 w-3.5" />
                Judge tour
              </span>
              <button
                type="button"
                aria-label="Dismiss judge tour"
                onClick={handleDismissTour}
                className="holo-focus p-0.5 rounded-full cursor-pointer"
                style={{ color: "var(--muted)" }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <button
                type="button"
                disabled={sendingTurn}
                onClick={() => void onSendTextTurn("Can you check the status of booking BK-1001?")}
                className="holo-focus px-2.5 py-1 rounded-full transition-colors disabled:opacity-50 cursor-pointer text-left"
                style={{
                  background: "rgba(0, 229, 255, 0.1)",
                  border: "1px solid rgba(0, 229, 255, 0.28)",
                  color: "var(--text)",
                }}
              >
                1) Try a routine booking
              </button>
              <button
                type="button"
                disabled={sendingTurn}
                onClick={() =>
                  void onSendTextTurn(
                    "This is the third time I've called about booking BK-1001 and it is still not fixed! I need a specialist right now."
                  )
                }
                className="holo-focus px-2.5 py-1 rounded-full transition-colors disabled:opacity-50 cursor-pointer text-left"
                style={{
                  background: "rgba(255, 92, 122, 0.12)",
                  border: "1px solid rgba(255, 92, 122, 0.3)",
                  color: "var(--text)",
                }}
              >
                2) Now be an angry repeat caller
              </button>
              <div className="flex flex-wrap items-center gap-1">
                <span className="px-1" style={{ color: "var(--muted)" }}>
                  3) Ask in:
                </span>
                <button
                  type="button"
                  disabled={sendingTurn}
                  onClick={() =>
                    void onSendTextTurn(
                      "నమస్కారం, చెన్నై సర్వీస్ సెంటర్ బుకింగ్ BK-1004 స్థితి ఏమిటి?"
                    )
                  }
                  className="holo-focus px-2 py-0.5 rounded-full transition-colors disabled:opacity-50 cursor-pointer"
                  style={{
                    background: "rgba(124, 77, 255, 0.14)",
                    border: "1px solid rgba(124, 77, 255, 0.35)",
                    color: "var(--text)",
                  }}
                >
                  Telugu
                </button>
                <button
                  type="button"
                  disabled={sendingTurn}
                  onClick={() =>
                    void onSendTextTurn("Hola, ¿cuál es el estado de mi reserva BK-1001?")
                  }
                  className="holo-focus px-2 py-0.5 rounded-full transition-colors disabled:opacity-50 cursor-pointer"
                  style={{
                    background: "rgba(255, 43, 214, 0.12)",
                    border: "1px solid rgba(255, 43, 214, 0.32)",
                    color: "var(--text)",
                  }}
                >
                  Spanish
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Clear Setup Notice when neither Gemini API Key nor Vertex AI config is present */}
      {!aiConfigured && (
        <div
          data-testid="setup-notice-banner"
          role="status"
          className="holo-glass holo-scanlines px-4 sm:px-5 py-4 flex items-start gap-3"
          style={{ borderColor: "rgba(255, 184, 77, 0.45)" }}
        >
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" style={{ color: "var(--amber)" }} />
          <div className="space-y-1 min-w-0">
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
            className="relative overflow-hidden rounded-[18px] px-4 sm:px-5 py-4 border"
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
              <div className="flex items-start gap-3 min-w-0">
                <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" style={{ color: "var(--coral)" }} />
                <div className="min-w-0">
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
                    <ArrowRight className="h-4 w-4 shrink-0" style={{ color: "var(--coral)" }} />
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

      {/* D3: 4-Second Specialist Spotlight Glass Card with Carried-Over ID Chips */}
      <AnimatePresence>
        {spotlightVisible && spotlightText && (
          <motion.div
            data-testid="specialist-spotlight"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="holo-glass px-4 sm:px-5 py-3.5 space-y-2"
            style={{
              borderColor: "rgba(255, 92, 122, 0.65)",
              background: "linear-gradient(110deg, rgba(255,92,122,0.16), rgba(12,16,36,0.82))",
              boxShadow: "0 0 32px rgba(255, 92, 122, 0.25)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="inline-flex items-center gap-1.5 font-hud text-[10px] font-semibold"
                style={{ color: "var(--coral)" }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Specialist Spotlight · Context Inherited
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {context.customerName && (
                  <span
                    className="font-mono text-[11px] px-2 py-0.5 rounded-full"
                    style={{
                      background: "rgba(0, 229, 255, 0.12)",
                      border: "1px solid rgba(0, 229, 255, 0.34)",
                      color: "var(--cyan)",
                    }}
                  >
                    {context.customerName}
                  </span>
                )}
                {transferredIdsList.map((id) => (
                  <span
                    key={id}
                    className="font-mono text-[11px] px-2 py-0.5 rounded-full"
                    style={{
                      background: "rgba(255, 92, 122, 0.16)",
                      border: "1px solid rgba(255, 92, 122, 0.42)",
                      color: "var(--coral)",
                    }}
                  >
                    {id}
                  </span>
                ))}
              </div>
            </div>
            <p className="text-sm sm:text-base font-medium leading-snug" style={{ color: "var(--text)" }}>
              &ldquo;{spotlightText}&rdquo;
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Disconnected / WebSocket Error Banner */}
      {voiceStatus === "error" && voiceError && !micPermissionDenied && (
        <div
          data-testid="voice-error-banner"
          role="alert"
          className="holo-glass holo-scanlines flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 sm:px-5 py-3.5"
          style={{ borderColor: "rgba(255, 184, 77, 0.48)" }}
        >
          <div className="flex items-center gap-2.5 text-sm min-w-0" style={{ color: "var(--text)" }}>
            <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: "var(--amber)" }} />
            <span className="break-words">
              <strong className="font-semibold" style={{ color: "var(--amber)" }}>
                Voice stream disconnected:
              </strong>{" "}
              {voiceError}
            </span>
          </div>
          <button
            type="button"
            onClick={onStartVoice}
            className="holo-focus inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full text-xs font-semibold text-white transition-transform active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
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
          className="holo-glass holo-scanlines flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 px-4 sm:px-5 py-4"
          style={{ borderColor: "rgba(255, 184, 77, 0.45)" }}
        >
          <div className="space-y-1 min-w-0">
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

      {/* A3 & E1: Post-Call Summary Glass Card (with Skeleton + Localized/English + Copy + Share Build) */}
      {(summaryLoading || callSummary || summaryError) && (
        <section
          data-testid="call-summary-card"
          aria-label="Call summary"
          className="holo-glass holo-scanlines p-4 sm:p-5 space-y-3"
          style={{ borderColor: "rgba(61, 255, 181, 0.38)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b" style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}>
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 shrink-0" style={{ color: "var(--lime)" }} />
              <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--lime)" }}>
                Call summary
              </h2>
              {callSummary && (
                <span className="font-mono text-[11px]" style={{ color: "var(--muted)" }}>
                  · {callSummary.sessionId}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {callSummary && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopySummary()}
                    className="holo-focus inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium cursor-pointer"
                    style={{
                      background: "rgba(12, 16, 36, 0.72)",
                      border: "1px solid rgba(120, 200, 255, 0.28)",
                      color: "var(--text)",
                    }}
                  >
                    {copiedSummary ? (
                      <>
                        <Check className="h-3.5 w-3.5" style={{ color: "var(--lime)" }} />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleShareLinkedIn()}
                    className="holo-focus inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold text-white cursor-pointer"
                    style={{
                      background: "linear-gradient(120deg, var(--cyan) 0%, var(--violet) 60%, var(--magenta) 100%)",
                      boxShadow: "0 0 18px rgba(var(--accent-rgb), 0.25)",
                    }}
                  >
                    {copiedLinkedIn ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied LinkedIn post!
                      </>
                    ) : (
                      <>
                        <Share2 className="h-3.5 w-3.5" />
                        Share build
                      </>
                    )}
                  </button>
                </>
              )}

              {onDismissSummary && (
                <button
                  type="button"
                  aria-label="Dismiss call summary"
                  onClick={onDismissSummary}
                  className="holo-focus p-1 rounded-full cursor-pointer"
                  style={{ color: "var(--muted)" }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {summaryLoading && (
            <div className="space-y-2.5 animate-pulse" aria-label="Generating call summary">
              <div className="h-4 w-3/4 rounded" style={{ background: "rgba(120, 200, 255, 0.14)" }} />
              <div className="h-3 w-1/2 rounded" style={{ background: "rgba(120, 200, 255, 0.1)" }} />
              <div className="h-14 w-full rounded" style={{ background: "rgba(120, 200, 255, 0.08)" }} />
            </div>
          )}

          {summaryError && !summaryLoading && (
            <p className="text-xs" style={{ color: "var(--amber)" }}>
              {summaryError}
            </p>
          )}

          {callSummary && !summaryLoading && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 text-xs sm:text-sm">
              <div className="md:col-span-5 space-y-2.5">
                <div>
                  <div className="font-hud text-[10px]" style={{ color: "var(--muted)" }}>
                    Caller Issue
                  </div>
                  <p className="mt-0.5 leading-snug" style={{ color: "var(--text)" }}>
                    {callSummary.issue}
                  </p>
                </div>

                {callSummary.ids.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {callSummary.ids.map((id) => (
                      <span
                        key={id}
                        className="font-mono text-[11px] px-2 py-0.5 rounded-full"
                        style={{
                          background: "rgba(61, 255, 181, 0.12)",
                          border: "1px solid rgba(61, 255, 181, 0.36)",
                          color: "var(--lime)",
                        }}
                      >
                        {id}
                      </span>
                    ))}
                  </div>
                )}

                <div>
                  <div className="font-hud text-[10px]" style={{ color: "var(--muted)" }}>
                    Actions Taken
                  </div>
                  <ul className="mt-1 space-y-1 list-disc list-inside text-xs" style={{ color: "var(--text)" }}>
                    {callSummary.actionsTaken.map((act, idx) => (
                      <li key={idx}>{act}</li>
                    ))}
                  </ul>
                </div>

                {callSummary.escalationReason && (
                  <div>
                    <div className="font-hud text-[10px]" style={{ color: "var(--coral)" }}>
                      Escalation Reason
                    </div>
                    <p className="mt-0.5 text-xs" style={{ color: "var(--muted)" }}>
                      {callSummary.escalationReason}
                    </p>
                  </div>
                )}

                <div>
                  <div className="font-hud text-[10px]" style={{ color: "var(--cyan)" }}>
                    Next Step
                  </div>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--text)" }}>
                    {callSummary.nextStep}
                  </p>
                </div>
              </div>

              <div
                className="md:col-span-7 rounded-[14px] p-3.5 space-y-3"
                style={{
                  background: "rgba(5, 6, 15, 0.56)",
                  border: "1px solid rgba(120, 200, 255, 0.16)",
                }}
              >
                <div>
                  <div className="font-hud text-[10px]" style={{ color: "var(--accent)" }}>
                    Summary ({getLanguageMeta(callSummary.callerLanguage).nativeLabel})
                  </div>
                  <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--text)" }}>
                    {callSummary.summaryLocalized}
                  </p>
                </div>

                {callSummary.summaryEnglish &&
                  callSummary.summaryEnglish !== callSummary.summaryLocalized && (
                    <div className="pt-2.5 border-t" style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}>
                      <div className="font-hud text-[10px]" style={{ color: "var(--muted)" }}>
                        English Summary
                      </div>
                      <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                        {callSummary.summaryEnglish}
                      </p>
                    </div>
                  )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Main Responsive 2-Column Spatial Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* Left/Center Spatial Hero: 3D Voice Orb + Captions + Talk Button + Controls */}
        <section
          className="lg:col-span-8 min-w-0 holo-glass holo-scanlines p-4 sm:p-7 flex flex-col gap-5 sm:gap-6 transition-colors duration-300"
          style={{
            borderColor: "rgba(var(--accent-rgb), 0.28)",
          }}
        >
          {/* Top HUD Telemetry Bar */}
          <div
            className="flex flex-wrap items-center justify-between gap-2.5 pb-3.5 border-b"
            style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className="h-2 w-2 rounded-full inline-block shrink-0"
                style={{
                  backgroundColor: wsReconnecting
                    ? "var(--amber)"
                    : voiceStatus === "connected"
                      ? "var(--lime)"
                      : voiceStatus === "connecting"
                        ? "var(--amber)"
                        : "var(--muted)",
                  boxShadow: wsReconnecting
                    ? "0 0 10px var(--amber)"
                    : voiceStatus === "connected"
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

              {wsReconnecting && (
                <span
                  data-testid="ws-reconnecting-pill"
                  className="font-mono text-[11px] px-2.5 py-0.5 rounded-full animate-pulse"
                  style={{
                    background: "rgba(255, 184, 77, 0.16)",
                    border: "1px solid rgba(255, 184, 77, 0.45)",
                    color: "var(--amber)",
                  }}
                >
                  Reconnecting…
                </span>
              )}
            </div>

            {/* HUD Chips: Language (D2 pop), Latency, Active Agent */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span
                key={`lang-chip-${langPopKey}`}
                data-testid="language-chip"
                className={`font-mono text-xs px-2.5 sm:px-3 py-1 rounded-full ${
                  langPopKey > 0 ? "animate-holo-lang-pop" : ""
                }`}
                style={{
                  background: "rgba(12, 16, 36, 0.72)",
                  border: "1px solid rgba(var(--accent-rgb), 0.36)",
                  color: "var(--text)",
                }}
                title={`Detected language: ${langInfo.label}`}
              >
                {langInfo.short}
              </span>

              {lastLatencyMs !== undefined && latencyBadgeStyle && (
                <span
                  className="font-mono text-xs px-2.5 sm:px-3 py-1 rounded-full tabular-nums"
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
                className="font-hud text-[10px] px-2.5 sm:px-3 py-1 rounded-full"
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
          <div className="flex flex-col items-center justify-center pt-1 pb-1 gap-4 sm:gap-5">
            <HoloOrb
              state={orbState}
              activeAgent={context.activeAgent}
              audioLevel={orbAudioLevel}
              language={context.detectedLanguage}
              audioEngineRef={audioEngineRef}
              syntheticAmpRef={syntheticAmpRef}
              didEscalateThisTurn={didEscalateThisTurn}
            />

            {/* Holographic Live Captions + A4 Subtitle Toggle */}
            <div
              className="w-full rounded-[16px] px-3.5 py-3.5 sm:px-6 sm:py-5 min-h-[140px] flex flex-col justify-center gap-3"
              style={{
                background: "rgba(5, 6, 15, 0.56)",
                border: "1px solid rgba(120, 200, 255, 0.16)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.06)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-hud text-[9px]" style={{ color: "var(--faint)" }}>
                  Live captions
                </span>
                {onToggleSubtitles && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showSubtitles}
                    onClick={onToggleSubtitles}
                    className="holo-focus inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full cursor-pointer transition-colors"
                    style={{
                      background: showSubtitles
                        ? "rgba(0, 229, 255, 0.12)"
                        : "rgba(12, 16, 36, 0.72)",
                      border: showSubtitles
                        ? "1px solid rgba(0, 229, 255, 0.34)"
                        : "1px solid rgba(120, 200, 255, 0.18)",
                      color: showSubtitles ? "var(--cyan)" : "var(--muted)",
                    }}
                  >
                    <Subtitles className="h-3 w-3" />
                    <span>Show English subtitles</span>
                  </button>
                )}
              </div>

              {context.turns.length === 0 && !interimCaller && !interimAgent ? (
                <p className="text-center text-sm sm:text-base py-2" style={{ color: "var(--muted)" }}>
                  Tap talk below or launch a scenario — routine SQLite lookups stay with{" "}
                  <span style={{ color: "var(--cyan)" }}>FrontAgent</span>, while caller frustration triggers an instant{" "}
                  <span style={{ color: "var(--coral)" }}>Specialist</span> hand-off.
                </p>
              ) : (
                <div className="space-y-3.5">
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
                        className="text-[17px] sm:text-[20px] leading-snug font-normal break-words"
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
                          className="text-[19px] sm:text-[25px] leading-[1.35] font-medium break-words"
                          style={{
                            color: "var(--text)",
                            textShadow: "0 0 18px rgba(var(--accent-rgb), 0.25)",
                          }}
                        >
                          {interimAgent}
                        </p>
                      ) : (
                        <p
                          className="text-[19px] sm:text-[25px] leading-[1.35] font-medium break-words"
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

                      {/* A4: Async Cached English Subtitle under non-English agent caption */}
                      {showSubtitles &&
                        isNonEnglishAgentCaption &&
                        (resolvedSubtitle || isSubtitlePending) && (
                          <p
                            data-testid="english-subtitle"
                            className="text-xs sm:text-sm leading-relaxed pt-1"
                            style={{ color: "var(--muted)" }}
                          >
                            {resolvedSubtitle ? (
                              <>
                                <span className="font-hud text-[9px] mr-1.5" style={{ color: "var(--cyan)" }}>
                                  EN
                                </span>
                                {resolvedSubtitle}
                              </>
                            ) : (
                              "Translating English subtitle…"
                            )}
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

              <div className="flex flex-col items-center gap-0.5 text-center">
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

          {/* Scenario Cards Row (D6 includes Telugu caller & Spanish caller) */}
          <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}>
            <div className="font-hud text-[10px] font-semibold" style={{ color: "var(--muted)" }}>
              Quick scenarios
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {SCENARIO_CARDS.map((card) => (
                <button
                  key={card.accessibleName}
                  type="button"
                  aria-label={card.accessibleName}
                  disabled={sendingTurn}
                  onClick={() => void onSendTextTurn(card.prompt)}
                  className="holo-focus text-left rounded-[14px] px-3.5 py-2.5 transition-all disabled:opacity-50 cursor-pointer hover:-translate-y-0.5 min-w-0"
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
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs rounded-[14px] px-4 py-3"
                style={{
                  background: "rgba(255, 92, 122, 0.14)",
                  border: "1px solid rgba(255, 92, 122, 0.45)",
                  color: "#FFE2E8",
                }}
              >
                <span className="break-words">{textError}</span>
                {textErrorRetryable && onRetryTextTurn && (
                  <button
                    type="button"
                    disabled={sendingTurn}
                    onClick={() => void onRetryTextTurn()}
                    className="holo-focus inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    style={{ background: "var(--coral)" }}
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Type instead… type a caller utterance (EN, தமிழ், తెలుగు, Español…)"
                aria-label="Type instead"
                className="holo-focus min-w-0 flex-1 rounded-full px-3.5 sm:px-4 py-2.5 text-sm transition-colors"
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
                className="holo-focus inline-flex items-center justify-center gap-1.5 px-4 sm:px-5 py-2.5 rounded-full text-sm font-semibold text-white disabled:opacity-45 transition-transform active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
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
        <aside className="lg:col-span-4 min-w-0 flex flex-col gap-5">
          {/* Card 1: Shared Context */}
          <SpatialPanel className="p-4 sm:p-5 space-y-4">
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
                <dd className="font-mono text-xs truncate max-w-[190px]" style={{ color: "var(--text)" }}>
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
          <SpatialPanel className="p-4 sm:p-5 space-y-3">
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
                      sig.includes("unresolved") ||
                      sig.includes("repeat_id");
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
          <SpatialPanel className="p-4 sm:p-5 space-y-3">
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
