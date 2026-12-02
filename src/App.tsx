import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, X } from "lucide-react";
import { HoloBackground } from "./components/HoloBackground";
import { LiveConsole } from "./components/LiveConsole";
import { VoiceAudioEngine } from "./lib/audioClient";
import { DEMO_BEATS, DEMO_DURATION_MS, evaluateDemoFrame } from "./lib/demoScript";
import { buildLiveSessionMetric } from "./lib/pricing";
import type {
  CallSummary,
  ConversationContextSnapshot,
  GroundingData,
  SessionCallMetric,
} from "./types";

const GroundingDbView = lazy(() =>
  import("./components/GroundingDbView").then((m) => ({ default: m.GroundingDbView }))
);
const HandoffTraceView = lazy(() =>
  import("./components/HandoffTraceView").then((m) => ({ default: m.HandoffTraceView }))
);
const MetricsView = lazy(() =>
  import("./components/MetricsView").then((m) => ({ default: m.MetricsView }))
);
const ArchitectureView = lazy(() =>
  import("./components/ArchitectureView").then((m) => ({ default: m.ArchitectureView }))
);

type NavView = "console" | "grounding" | "trace" | "metrics" | "architecture";

function createInitialSessionId(): string {
  return `call-${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyContext(sessionId: string): ConversationContextSnapshot {
  return {
    sessionId,
    turns: [],
    customerName: null,
    detectedLanguage: "en",
    sentimentScore: 0,
    sentimentHistory: [],
    escalated: false,
    escalationReason: null,
    escalatedAt: null,
    activeAgent: "front",
    escalationThreshold: -0.5,
  };
}

function computePcm16Rms(base64Pcm: string): number {
  try {
    const binary = atob(base64Pcm);
    const sampleCount = Math.floor(binary.length / 2);
    if (sampleCount === 0) return 0;
    const step = Math.max(1, Math.floor(sampleCount / 64));
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < sampleCount; i += step) {
      const lo = binary.charCodeAt(i * 2);
      const hi = binary.charCodeAt(i * 2 + 1);
      let sample = (hi << 8) | lo;
      if (sample >= 0x8000) sample -= 0x10000;
      const norm = sample / 0x8000;
      sumSq += norm * norm;
      count += 1;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, count));
    return Math.min(1, rms * 3.2);
  } catch {
    return 0.35;
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<NavView>("console");
  const [sessionId, setSessionId] = useState<string>(() => createInitialSessionId());
  const [context, setContext] = useState<ConversationContextSnapshot>(() =>
    createEmptyContext(sessionId)
  );
  const contextRef = useRef<ConversationContextSnapshot>(context);
  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  const [liveModelName, setLiveModelName] = useState<string>("gemini-3.8-live");
  const [aiConfigured, setAiConfigured] = useState<boolean>(true);
  const [aiMode, setAiMode] = useState<"api-key" | "vertex">("api-key");

  // Voice WebSocket & Audio state
  const [voiceStatus, setVoiceStatus] = useState<"idle" | "connecting" | "connected" | "error">(
    "idle"
  );
  const [wsReconnecting, setWsReconnecting] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [micPermissionDenied, setMicPermissionDenied] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [agentAudioLevel, setAgentAudioLevel] = useState(0);
  const [interimCaller, setInterimCaller] = useState("");
  const [interimAgent, setInterimAgent] = useState("");

  // Escalation hand-off pulse state
  const [handingOff, setHandingOff] = useState(false);
  const [didEscalateThisTurn, setDidEscalateThisTurn] = useState(false);

  // Text turn state
  const [sendingTurn, setSendingTurn] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);
  const [textErrorRetryable, setTextErrorRetryable] = useState(false);
  const [lastFailedTurnText, setLastFailedTurnText] = useState<string | null>(null);

  // A4: Async cached English subtitles under non-English captions
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [subtitleMap, setSubtitleMap] = useState<Record<string, string>>({});
  const [subtitlePendingIds, setSubtitlePendingIds] = useState<Record<string, boolean>>({});
  const subtitleRequestedRef = useRef<Set<string>>(new Set());

  // A3 & C1: Post-call summary & accumulated session impact metrics
  const [callSummary, setCallSummary] = useState<CallSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [sessionHistory, setSessionHistory] = useState<SessionCallMetric[]>([]);

  // Grounding DB state
  const [groundingData, setGroundingData] = useState<GroundingData | null>(null);
  const [groundingLoading, setGroundingLoading] = useState(false);
  const [groundingError, setGroundingError] = useState<string | null>(null);

  // Hidden-by-default 60s scripted Demo mode (keyboard shortcut: D)
  const [demoActive, setDemoActive] = useState(false);
  const [demoPaused, setDemoPaused] = useState(false);
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);
  const [demoHudHidden, setDemoHudHidden] = useState(false);
  const demoElapsedRef = useRef(0);

  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<VoiceAudioEngine | null>(null);
  const intentionalCloseRef = useRef(false);
  const voiceModeRef = useRef<"idle" | "voice" | "text">("idle");
  const agentPulseTimerRef = useRef<number | null>(null);
  const handoffTimerRef = useRef<number | null>(null);
  const turnTimerRef = useRef<number | null>(null);
  const pendingTurnTextRef = useRef<string | null>(null);

  const clearTurnTimer = useCallback(() => {
    if (turnTimerRef.current !== null) {
      window.clearTimeout(turnTimerRef.current);
      turnTimerRef.current = null;
    }
  }, []);

  const triggerHandoffMoment = useCallback(() => {
    setDidEscalateThisTurn(true);
    setHandingOff(true);
    if (handoffTimerRef.current !== null) {
      window.clearTimeout(handoffTimerRef.current);
    }
    handoffTimerRef.current = window.setTimeout(() => {
      setHandingOff(false);
    }, 1400);
  }, []);

  const archiveSessionMetric = useCallback((snapshot: ConversationContextSnapshot) => {
    const metric = buildLiveSessionMetric(snapshot);
    if (!metric) return;
    setSessionHistory((prev) => {
      const idx = prev.findIndex((m) => m.sessionId === metric.sessionId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = metric;
        return next;
      }
      return [...prev, metric];
    });
  }, []);

  const requestCallSummary = useCallback(
    async (targetSessionId: string, snapshot: ConversationContextSnapshot) => {
      if (snapshot.turns.length === 0) return;
      archiveSessionMetric(snapshot);
      setSummaryLoading(true);
      setSummaryError(null);
      setCallSummary(null);
      try {
        const resp = await fetch(`/api/session/${encodeURIComponent(targetSessionId)}/summary`, {
          method: "POST",
        });
        const payload = (await resp.json()) as CallSummary & { error?: string };
        if (!resp.ok) {
          setSummaryError(payload.error ?? "Unable to generate call summary right now.");
          return;
        }
        setCallSummary(payload);
      } catch {
        setSummaryError("Unable to reach server to generate call summary.");
      } finally {
        setSummaryLoading(false);
      }
    },
    [archiveSessionMetric]
  );

  // A4: Async non-blocking English subtitle translation & caching
  useEffect(() => {
    if (!showSubtitles || demoActive) return;
    const lastAgentTurn = [...context.turns].reverse().find((t) => t.speaker === "agent");
    if (!lastAgentTurn) return;
    const text = lastAgentTurn.text.trim();
    if (!text) return;
    const isNonEnglish =
      (context.detectedLanguage &&
        context.detectedLanguage !== "en" &&
        context.detectedLanguage !== "auto") ||
      /[^\x00-\x7F]/.test(text);
    if (!isNonEnglish) return;
    if (subtitleMap[lastAgentTurn.id] || subtitleRequestedRef.current.has(lastAgentTurn.id)) {
      return;
    }

    subtitleRequestedRef.current.add(lastAgentTurn.id);
    setSubtitlePendingIds((prev) => ({ ...prev, [lastAgentTurn.id]: true }));

    let cancelled = false;
    void fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        sourceLanguage: context.detectedLanguage,
      }),
    })
      .then(async (resp) => {
        if (!resp.ok) return null;
        const data = (await resp.json()) as { translation?: string };
        return data.translation?.trim() || null;
      })
      .then((translation) => {
        if (cancelled || !translation) return;
        setSubtitleMap((prev) => ({ ...prev, [lastAgentTurn.id]: translation }));
      })
      .catch(() => {
        // Silently ignore non-blocking subtitle errors
      })
      .finally(() => {
        if (cancelled) return;
        setSubtitlePendingIds((prev) => {
          const next = { ...prev };
          delete next[lastAgentTurn.id];
          return next;
        });
      });

    return () => {
      cancelled = true;
    };
  }, [context.turns, context.detectedLanguage, showSubtitles, demoActive, subtitleMap]);

  const fetchHealth = useCallback(async () => {
    try {
      const resp = await fetch("/api/health");
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        liveModel?: string;
        mode?: "api-key" | "vertex";
        configured?: boolean;
        models?: { live?: string };
      };
      const resolvedLiveModel = data.liveModel ?? data.models?.live;
      if (resolvedLiveModel) {
        setLiveModelName(resolvedLiveModel);
      }
      if (data.mode === "api-key" || data.mode === "vertex") {
        setAiMode(data.mode);
      }
      if (typeof data.configured === "boolean") {
        setAiConfigured(data.configured);
      }
    } catch {
      // keep default live model name
    }
  }, []);

  const fetchGrounding = useCallback(async () => {
    setGroundingLoading(true);
    setGroundingError(null);
    try {
      const resp = await fetch("/api/grounding/all");
      if (!resp.ok) {
        throw new Error(`Failed to fetch SQLite data (${resp.status})`);
      }
      const data = (await resp.json()) as GroundingData;
      setGroundingData(data);
    } catch (err) {
      setGroundingError(err instanceof Error ? err.message : "Failed to load grounding database");
    } finally {
      setGroundingLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
    void fetchGrounding();
  }, [fetchHealth, fetchGrounding]);

  const stopVoice = useCallback(() => {
    intentionalCloseRef.current = true;
    voiceModeRef.current = "idle";
    clearTurnTimer();
    pendingTurnTextRef.current = null;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.stop();
      audioRef.current = null;
    }
    if (agentPulseTimerRef.current !== null) {
      window.clearTimeout(agentPulseTimerRef.current);
      agentPulseTimerRef.current = null;
    }
    setWsReconnecting(false);
    setVoiceStatus("idle");
    setSendingTurn(false);
    setMicLevel(0);
    setAgentAudioLevel(0);
    setInterimCaller("");
    setInterimAgent("");
  }, [clearTurnTimer]);

  useEffect(() => {
    return () => {
      intentionalCloseRef.current = true;
      clearTurnTimer();
      wsRef.current?.close();
      audioRef.current?.stop();
      if (agentPulseTimerRef.current !== null) {
        window.clearTimeout(agentPulseTimerRef.current);
      }
      if (handoffTimerRef.current !== null) {
        window.clearTimeout(handoffTimerRef.current);
      }
    };
  }, [clearTurnTimer]);

  const openLiveSocket = useCallback(
    (captureMic: boolean): Promise<boolean> => {
      stopVoice();
      intentionalCloseRef.current = false;
      voiceModeRef.current = captureMic ? "voice" : "text";
      if (captureMic) {
        setVoiceStatus("connecting");
        setVoiceError(null);
        setMicPermissionDenied(false);
      }

      const engine = new VoiceAudioEngine();
      audioRef.current = engine;

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws/voice/${encodeURIComponent(sessionId)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      return new Promise<boolean>((resolve) => {
        let settled = false;
        const settle = (ok: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(connectTimer);
          resolve(ok);
        };

        const connectTimer = window.setTimeout(() => {
          if (!settled && !captureMic) {
            intentionalCloseRef.current = true;
            ws.close();
            engine.stop();
            if (audioRef.current === engine) audioRef.current = null;
            if (wsRef.current === ws) wsRef.current = null;
            voiceModeRef.current = "idle";
            settle(false);
          }
        }, 6000);

        ws.onopen = async () => {
          if (!captureMic) return;
          try {
            await engine.startCapture(
              (base64Audio) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ audio: base64Audio }));
                }
              },
              (level) => {
                setMicLevel(level);
              }
            );
          } catch (err) {
            const msg =
              err instanceof Error
                ? err.message
                : "Microphone access denied or unavailable in this browser.";
            const isDenied =
              (err instanceof DOMException &&
                (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) ||
              /permission|denied|notallowed/i.test(msg);
            intentionalCloseRef.current = true;
            ws.close();
            engine.stop();
            audioRef.current = null;
            voiceModeRef.current = "idle";
            if (isDenied) {
              setMicPermissionDenied(true);
              setVoiceStatus("idle");
            } else {
              setVoiceStatus("error");
              setVoiceError(msg);
            }
            settle(false);
          }
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data) as {
              type?: string;
              audio?: string;
              text?: string;
              detectedLanguage?: string;
              error?: string;
              message?: string;
              retryable?: boolean;
              didEscalateThisTurn?: boolean;
              context?: ConversationContextSnapshot;
            };

            if (msg.type === "ready") {
              setWsReconnecting(false);
              setVoiceStatus("connected");
              if (msg.context) setContext(msg.context);
              settle(true);
              return;
            }

            if (msg.type === "reconnecting") {
              setWsReconnecting(true);
              return;
            }

            if (msg.type === "reconnected") {
              setWsReconnecting(false);
              setVoiceStatus("connected");
              if (msg.context) setContext(msg.context);
              return;
            }

            if (msg.type === "audio" && msg.audio) {
              engine.enqueueOutputChunk(msg.audio);
              setAgentAudioLevel(Math.max(0.2, computePcm16Rms(msg.audio)));
              if (agentPulseTimerRef.current !== null) {
                window.clearTimeout(agentPulseTimerRef.current);
              }
              agentPulseTimerRef.current = window.setTimeout(() => {
                setAgentAudioLevel(0);
              }, 260);

              (window as unknown as Record<string, unknown>).__shiftdeskAudioDebug = {
                activeSources: engine.getActiveSourceCount(),
                bargeInCount: engine.getBargeInCount(),
              };
              return;
            }

            if (msg.type === "interrupted") {
              engine.clearOutputQueue();
              setAgentAudioLevel(0);
              (window as unknown as Record<string, unknown>).__shiftdeskAudioDebug = {
                activeSources: engine.getActiveSourceCount(),
                bargeInCount: engine.getBargeInCount(),
              };
              setInterimAgent("");
              return;
            }

            if (msg.type === "interim_caller") {
              setInterimCaller(msg.text ?? "");
              if (msg.detectedLanguage) {
                setContext((prev) =>
                  prev.detectedLanguage === msg.detectedLanguage
                    ? prev
                    : { ...prev, detectedLanguage: msg.detectedLanguage! }
                );
              }
              return;
            }

            if (msg.type === "interim_agent") {
              setInterimAgent(msg.text ?? "");
              return;
            }

            if (msg.type === "tool_activity" && msg.context) {
              setContext(msg.context);
              void fetchGrounding();
              return;
            }

            if (msg.type === "sidecar") {
              if (msg.error === "disconnected") {
                if (!settled && !captureMic) {
                  // WebSocket could not complete Gemini Live setup; let caller fall back to REST /turn
                  intentionalCloseRef.current = true;
                  engine.stop();
                  if (audioRef.current === engine) audioRef.current = null;
                  if (wsRef.current === ws) wsRef.current = null;
                  voiceModeRef.current = "idle";
                  ws.close();
                  settle(false);
                  return;
                }

                intentionalCloseRef.current = true;
                clearTurnTimer();
                setWsReconnecting(false);
                setSendingTurn(false);
                engine.stop();
                if (audioRef.current === engine) audioRef.current = null;
                if (voiceModeRef.current === "text") {
                  voiceModeRef.current = "idle";
                  setVoiceStatus("idle");
                  const isRetryable = msg.retryable ?? true;
                  setTextError(
                    msg.message ?? "Unable to process your request right now. Please try again."
                  );
                  setTextErrorRetryable(isRetryable);
                  if (isRetryable && pendingTurnTextRef.current) {
                    setLastFailedTurnText(pendingTurnTextRef.current);
                  }
                } else {
                  voiceModeRef.current = "idle";
                  setVoiceStatus("error");
                  setVoiceError(
                    msg.message ?? "Unable to process your request right now. Please try again."
                  );
                }
                return;
              }

              if (msg.didEscalateThisTurn) {
                triggerHandoffMoment();
              }
              if (msg.context) {
                setContext(msg.context);
              }
              clearTurnTimer();
              pendingTurnTextRef.current = null;
              setSendingTurn(false);
              setInterimCaller("");
              setInterimAgent("");
              void fetchGrounding();
            }
          } catch {
            // Ignore malformed server frame
          }
        };

        ws.onerror = () => {
          if (!settled && !captureMic) {
            intentionalCloseRef.current = true;
            engine.stop();
            if (audioRef.current === engine) audioRef.current = null;
            if (wsRef.current === ws) wsRef.current = null;
            voiceModeRef.current = "idle";
            settle(false);
            return;
          }
          if (!intentionalCloseRef.current) {
            clearTurnTimer();
            setWsReconnecting(false);
            setSendingTurn(false);
            engine.stop();
            if (audioRef.current === engine) audioRef.current = null;
            if (voiceModeRef.current === "text") {
              voiceModeRef.current = "idle";
              setVoiceStatus("idle");
              setTextError("The AI model is busy right now. Please try again in a few seconds.");
              setTextErrorRetryable(true);
              if (pendingTurnTextRef.current) {
                setLastFailedTurnText(pendingTurnTextRef.current);
              }
            } else {
              voiceModeRef.current = "idle";
              setVoiceStatus("error");
              setVoiceError("WebSocket connection error during live voice session.");
            }
          }
        };

        ws.onclose = () => {
          if (!settled && !captureMic) {
            engine.stop();
            if (audioRef.current === engine) audioRef.current = null;
            if (wsRef.current === ws) wsRef.current = null;
            voiceModeRef.current = "idle";
            settle(false);
            return;
          }
          if (!intentionalCloseRef.current) {
            clearTurnTimer();
            setWsReconnecting(false);
            setSendingTurn(false);
            engine.stop();
            if (audioRef.current === engine) audioRef.current = null;
            if (voiceModeRef.current === "text") {
              voiceModeRef.current = "idle";
              setVoiceStatus("idle");
              if (pendingTurnTextRef.current) {
                setTextError("Live connection closed before reply completed. Please try again.");
                setTextErrorRetryable(true);
                setLastFailedTurnText(pendingTurnTextRef.current);
              }
            } else {
              voiceModeRef.current = "idle";
              setVoiceStatus("error");
              setVoiceError((prev) => prev ?? "Voice WebSocket connection closed unexpectedly.");
            }
          }
          if (wsRef.current === ws) wsRef.current = null;
        };
      });
    },
    [sessionId, stopVoice, clearTurnTimer, fetchGrounding, triggerHandoffMoment]
  );

  const startVoice = useCallback(async () => {
    setCallSummary(null);
    setSummaryError(null);
    await openLiveSocket(true);
  }, [openLiveSocket]);

  const sendRestTurnFallback = useCallback(
    async (text: string) => {
      const controller = new AbortController();
      // B1: 60,000 ms client turn cap matching backend 30s attempt + 60s total cap
      const abortTimer = window.setTimeout(() => controller.abort(), 60_000);
      try {
        const resp = await fetch(`/api/session/${encodeURIComponent(sessionId)}/turn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
          signal: controller.signal,
        });

        const payload = (await resp.json()) as {
          error?: string;
          code?: string;
          retryable?: boolean;
          didEscalateThisTurn?: boolean;
          context?: ConversationContextSnapshot;
        };

        if (!resp.ok) {
          setTextError(payload.error ?? "Unable to process your request right now.");
          setTextErrorRetryable(Boolean(payload.retryable));
          setLastFailedTurnText(payload.retryable ? text : null);
          return;
        }

        setLastFailedTurnText(null);
        if (payload.didEscalateThisTurn) {
          triggerHandoffMoment();
        } else {
          setDidEscalateThisTurn(false);
        }
        if (payload.context) {
          setContext(payload.context);
        }
        void fetchGrounding();
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === "AbortError";
        setTextError(
          isAbort
            ? "The AI model is busy right now. Please try again in a few seconds."
            : "Network error while reaching the server. Please try again."
        );
        setTextErrorRetryable(true);
        setLastFailedTurnText(text);
      } finally {
        window.clearTimeout(abortTimer);
        clearTurnTimer();
        pendingTurnTextRef.current = null;
        setSendingTurn(false);
      }
    },
    [sessionId, clearTurnTimer, fetchGrounding, triggerHandoffMoment]
  );

  const handleSendTextTurn = useCallback(
    async (text: string) => {
      setTextError(null);
      setTextErrorRetryable(false);
      setLastFailedTurnText(null);
      setCallSummary(null);
      setSummaryError(null);
      clearTurnTimer();
      pendingTurnTextRef.current = text;
      setSendingTurn(true);

      turnTimerRef.current = window.setTimeout(() => {
        pendingTurnTextRef.current = null;
        setSendingTurn(false);
        setTextError("The AI model is busy right now. Please try again in a few seconds.");
        setTextErrorRetryable(true);
        setLastFailedTurnText(text);
      }, 60_000);

      // Prefer Live WebSocket session (audio + captions) when open or connectable
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ text }));
        return;
      }

      const liveConnected = await openLiveSocket(false);
      if (liveConnected && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ text }));
        return;
      }

      // REST /turn fallback only when WebSocket cannot connect
      await sendRestTurnFallback(text);
    },
    [clearTurnTimer, openLiveSocket, sendRestTurnFallback]
  );

  const handleRetryTextTurn = useCallback(async () => {
    if (!lastFailedTurnText || sendingTurn) return;
    await handleSendTextTurn(lastFailedTurnText);
  }, [lastFailedTurnText, sendingTurn, handleSendTextTurn]);

  // Keyboard shortcut D toggles scripted Demo mode (ignored inside inputs/selects)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === "d" || e.key === "D") {
        e.preventDefault();
        setDemoActive((prev) => {
          const next = !prev;
          if (next) {
            stopVoice();
            setActiveView("console");
            demoElapsedRef.current = 0;
            setDemoElapsedMs(0);
            setDemoPaused(false);
            setDemoHudHidden(false);
          }
          return next;
        });
        return;
      }

      if (!demoActive) return;

      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        demoElapsedRef.current = 0;
        setDemoElapsedMs(0);
        setDemoPaused(false);
      } else if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        setDemoHudHidden((prev) => !prev);
      } else if (e.key === " " && target?.tagName !== "BUTTON") {
        e.preventDefault();
        setDemoPaused((prev) => {
          if (prev && demoElapsedRef.current >= DEMO_DURATION_MS) {
            demoElapsedRef.current = 0;
            setDemoElapsedMs(0);
          }
          return !prev;
        });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [demoActive, stopVoice]);

  // Advance scripted 60-second demo timeline smoothly when active & unpaused
  useEffect(() => {
    if (!demoActive || demoPaused) return;
    let lastTick = performance.now();
    let lastCommit = lastTick;
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min(100, now - lastTick);
      lastTick = now;
      demoElapsedRef.current = Math.min(DEMO_DURATION_MS, demoElapsedRef.current + dt);

      if (now - lastCommit >= 50 || demoElapsedRef.current >= DEMO_DURATION_MS) {
        lastCommit = now;
        setDemoElapsedMs(demoElapsedRef.current);
      }

      if (demoElapsedRef.current >= DEMO_DURATION_MS) {
        setDemoPaused(true);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [demoActive, demoPaused]);

  const demoFrame = useMemo(
    () => (demoActive ? evaluateDemoFrame(demoElapsedMs) : null),
    [demoActive, demoElapsedMs]
  );

  const handleNewSession = useCallback(async () => {
    const endingSnapshot = contextRef.current;
    const endingSessionId = endingSnapshot.sessionId;
    const hadTurns = endingSnapshot.turns.length > 0 && !demoActive;

    setDemoActive(false);
    stopVoice();
    setTextError(null);
    setTextErrorRetryable(false);
    setLastFailedTurnText(null);
    setVoiceError(null);
    setMicPermissionDenied(false);
    setHandingOff(false);
    setDidEscalateThisTurn(false);

    if (hadTurns) {
      void requestCallSummary(endingSessionId, endingSnapshot);
    } else {
      setCallSummary(null);
      setSummaryError(null);
    }

    const nextId = createInitialSessionId();
    setSessionId(nextId);
    setContext(createEmptyContext(nextId));
    try {
      await fetch(`/api/session/${encodeURIComponent(nextId)}/reset`, {
        method: "POST",
      });
    } catch {
      // client state is already reset
    }
  }, [demoActive, requestCallSummary, stopVoice]);

  const navItems: Array<{ id: NavView; label: string }> = [
    { id: "console", label: "Live Desk" },
    { id: "grounding", label: "Data" },
    { id: "trace", label: "Handoff Trace" },
    { id: "metrics", label: "Metrics" },
    { id: "architecture", label: "Architecture" },
  ];

  // Derived display state: real live session when Demo is off, scripted frame when Demo is on
  const activeContext = demoFrame ? demoFrame.context : context;
  const activeVoiceStatus = demoFrame ? demoFrame.voiceStatus : voiceStatus;
  const activeMicLevel = demoFrame ? demoFrame.micLevel : micLevel;
  const activeAgentAudioLevel = demoFrame ? demoFrame.agentAudioLevel : agentAudioLevel;
  const activeInterimCaller = demoFrame ? demoFrame.interimCaller : interimCaller;
  const activeInterimAgent = demoFrame ? demoFrame.interimAgent : interimAgent;
  const activeSendingTurn = demoFrame ? demoFrame.sendingTurn : sendingTurn;
  const activeHandingOff = demoFrame ? demoFrame.handingOff : handingOff;
  const activeDidEscalateThisTurn = demoFrame
    ? demoFrame.didEscalateThisTurn
    : didEscalateThisTurn;

  // Dynamic --accent theme state: coral for Specialist, violet while thinking, cyan for FrontAgent
  const agentThemeAttr: "front" | "thinking" | "escalation" =
    activeContext.activeAgent === "escalation" || activeHandingOff
      ? "escalation"
      : activeSendingTurn
        ? "thinking"
        : "front";

  return (
    <div
      data-agent={agentThemeAttr}
      className="relative min-h-screen flex flex-col overflow-x-clip"
      style={{ backgroundColor: "var(--bg)", color: "var(--text)" }}
    >
      <HoloBackground />

      {/* Sticky Top Spatial HUD Header */}
      <header
        className="relative z-20 border-b"
        style={{
          background: "rgba(5, 6, 15, 0.72)",
          backdropFilter: "blur(18px)",
          WebkitBackdropFilter: "blur(18px)",
          borderColor: "rgba(120, 200, 255, 0.16)",
        }}
      >
        <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-3.5 flex items-center justify-between gap-2 sm:gap-8">
          {/* Logo Mark + Exact Wordmark "ShiftDesk AI" + HOLO HUD Tag */}
          <a
            href="#console"
            onClick={(e) => {
              e.preventDefault();
              setActiveView("console");
            }}
            className="holo-focus inline-flex items-center gap-2 sm:gap-2.5 whitespace-nowrap shrink-0 rounded-full pr-1"
          >
            <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
              <defs>
                <linearGradient id="holo-logo-ring" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#00E5FF" />
                  <stop offset="50%" stopColor="#7C4DFF" />
                  <stop offset="100%" stopColor="#FF2BD6" />
                </linearGradient>
              </defs>
              <circle
                cx="13"
                cy="13"
                r="10.5"
                fill="rgba(12,16,36,0.9)"
                stroke="url(#holo-logo-ring)"
                strokeWidth="2"
              />
              <circle cx="13" cy="13" r="4.5" fill="var(--accent)" />
            </svg>
            <span
              className="text-base sm:text-lg font-bold tracking-tight"
              style={{ color: "var(--text)" }}
            >
              ShiftDesk AI
            </span>
            <span
              className="font-hud text-[9px] px-2 py-0.5 rounded-full"
              style={{
                background: "rgba(var(--accent-rgb), 0.12)",
                border: "1px solid rgba(var(--accent-rgb), 0.36)",
                color: "var(--accent)",
              }}
            >
              Holo
            </span>
          </a>

          {/* Navigation Pills */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-1 p-1 rounded-full"
            style={{
              background: "rgba(12, 16, 36, 0.72)",
              border: "1px solid rgba(120, 200, 255, 0.18)",
            }}
          >
            {navItems.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveView(item.id);
                    if (item.id === "grounding") {
                      void fetchGrounding();
                    }
                  }}
                  className="holo-focus px-3.5 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer"
                  style={
                    isActive
                      ? {
                          background: "rgba(var(--accent-rgb), 0.16)",
                          color: "var(--text)",
                          boxShadow: "inset 0 0 0 1px rgba(var(--accent-rgb), 0.38)",
                        }
                      : { color: "var(--muted)" }
                  }
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Right Controls: Gemini Live Pill + New Call */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <span
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs whitespace-nowrap"
              style={{
                background: "rgba(12, 16, 36, 0.72)",
                border: "1px solid rgba(120, 200, 255, 0.18)",
                color: "var(--muted)",
              }}
            >
              <span>Powered by Gemini Live</span>
              <span style={{ color: "var(--faint)" }} aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-[11px]" style={{ color: "var(--accent)" }}>
                {liveModelName}
              </span>
            </span>

            <button
              type="button"
              onClick={() => void handleNewSession()}
              className="holo-focus px-3.5 sm:px-4 py-2 text-xs font-semibold text-white rounded-full transition-transform hover:scale-[1.02] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
              style={{
                background:
                  "linear-gradient(120deg, var(--cyan) 0%, var(--violet) 55%, var(--magenta) 100%)",
                boxShadow: "0 0 20px rgba(var(--accent-rgb), 0.3)",
              }}
            >
              New call
            </button>
          </div>
        </div>

        {/* Mobile Navigation Row */}
        <div
          className="flex md:hidden border-t px-3.5 py-2 gap-1.5 overflow-x-auto text-xs font-medium"
          style={{ borderColor: "rgba(120, 200, 255, 0.14)" }}
        >
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveView(item.id);
                  if (item.id === "grounding") {
                    void fetchGrounding();
                  }
                }}
                className="holo-focus px-3 py-1 rounded-full whitespace-nowrap shrink-0 cursor-pointer"
                style={
                  isActive
                    ? {
                        background: "rgba(var(--accent-rgb), 0.16)",
                        color: "var(--text)",
                        border: "1px solid rgba(var(--accent-rgb), 0.38)",
                      }
                    : { color: "var(--muted)" }
                }
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content Container */}
      <main className="relative z-10 flex-1 max-w-[1440px] w-full mx-auto px-3.5 sm:px-6 py-4 sm:py-6">
        {activeView === "console" && (
          <LiveConsole
            context={activeContext}
            aiConfigured={demoFrame ? true : aiConfigured}
            aiMode={aiMode}
            demoActive={demoActive}
            voiceStatus={activeVoiceStatus}
            wsReconnecting={demoFrame ? false : wsReconnecting}
            voiceError={demoFrame ? null : voiceError}
            micPermissionDenied={demoFrame ? false : micPermissionDenied}
            micLevel={activeMicLevel}
            agentAudioLevel={activeAgentAudioLevel}
            audioEngineRef={audioRef}
            interimCaller={activeInterimCaller}
            interimAgent={activeInterimAgent}
            sendingTurn={activeSendingTurn}
            handingOff={activeHandingOff}
            didEscalateThisTurn={activeDidEscalateThisTurn}
            pendingToolCalls={demoFrame?.pendingToolCalls}
            demoSpeaking={demoFrame?.demoSpeaking ?? false}
            demoSubtitle={demoFrame?.demoSubtitle}
            showSubtitles={showSubtitles}
            onToggleSubtitles={() => setShowSubtitles((prev) => !prev)}
            subtitleMap={subtitleMap}
            subtitlePendingIds={subtitlePendingIds}
            callSummary={demoFrame ? (demoFrame.demoCallSummary ?? null) : callSummary}
            summaryLoading={demoFrame ? false : summaryLoading}
            summaryError={demoFrame ? null : summaryError}
            onDismissSummary={() => {
              setCallSummary(null);
              setSummaryError(null);
            }}
            sessionHistory={sessionHistory}
            textError={demoFrame ? null : textError}
            textErrorRetryable={demoFrame ? false : textErrorRetryable}
            onStartVoice={() => {
              setDemoActive(false);
              void startVoice();
            }}
            onStopVoice={() => {
              if (demoActive) {
                setDemoActive(false);
              } else {
                const snapshot = contextRef.current;
                const activeSession = snapshot.sessionId;
                stopVoice();
                if (snapshot.turns.length > 0) {
                  void requestCallSummary(activeSession, snapshot);
                }
              }
            }}
            onDismissMicDenied={() => setMicPermissionDenied(false)}
            onSendTextTurn={async (text) => {
              setDemoActive(false);
              await handleSendTextTurn(text);
            }}
            onRetryTextTurn={handleRetryTextTurn}
          />
        )}

        {activeView !== "console" && (
          <Suspense
            fallback={
              <div className="holo-glass p-6 text-sm" style={{ color: "var(--muted)" }}>
                Loading view…
              </div>
            }
          >
            {activeView === "grounding" && (
              <GroundingDbView
                data={groundingData}
                loading={groundingLoading}
                error={groundingError}
                onRefresh={() => void fetchGrounding()}
              />
            )}

            {activeView === "trace" && (
              <HandoffTraceView
                context={activeContext}
                onGoToConsole={() => setActiveView("console")}
              />
            )}

            {activeView === "metrics" && (
              <MetricsView context={activeContext} sessionHistory={sessionHistory} />
            )}

            {activeView === "architecture" && <ArchitectureView liveModel={liveModelName} />}
          </Suspense>
        )}
      </main>

      {/* Hidden-by-default Demo Playback HUD (toggled via D key; H hides pill for clean video) */}
      {demoActive && demoFrame && !demoHudHidden && (
        <aside
          data-testid="demo-controller"
          aria-label="Demo playback controls"
          className="fixed bottom-4 right-4 z-40 holo-glass px-3.5 py-2.5 flex flex-wrap items-center gap-3 max-w-[calc(100vw-2rem)]"
          style={{
            borderColor: "rgba(var(--accent-rgb), 0.45)",
            boxShadow: "0 12px 40px rgba(0,0,0,0.65), 0 0 24px rgba(var(--accent-rgb), 0.22)",
          }}
        >
          <button
            type="button"
            aria-label="Demo"
            onClick={() => setDemoActive(false)}
            className="holo-focus inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-hud text-[10px] font-semibold cursor-pointer"
            style={{
              background: "rgba(var(--accent-rgb), 0.16)",
              border: "1px solid rgba(var(--accent-rgb), 0.42)",
              color: "var(--accent)",
            }}
            title="Exit Demo (D)"
          >
            <span>Demo</span>
            <X className="h-3 w-3" />
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={demoPaused ? "Play demo" : "Pause demo"}
              onClick={() => {
                if (demoPaused && demoElapsedRef.current >= DEMO_DURATION_MS) {
                  demoElapsedRef.current = 0;
                  setDemoElapsedMs(0);
                }
                setDemoPaused((p) => !p);
              }}
              className="holo-focus p-1.5 rounded-full cursor-pointer"
              style={{
                background: "rgba(12, 16, 36, 0.8)",
                border: "1px solid rgba(120, 200, 255, 0.22)",
                color: "var(--text)",
              }}
            >
              {demoPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              aria-label="Restart demo"
              onClick={() => {
                demoElapsedRef.current = 0;
                setDemoElapsedMs(0);
                setDemoPaused(false);
              }}
              className="holo-focus p-1.5 rounded-full cursor-pointer"
              style={{
                background: "rgba(12, 16, 36, 0.8)",
                border: "1px solid rgba(120, 200, 255, 0.22)",
                color: "var(--muted)",
              }}
              title="Restart (R)"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="hidden sm:flex items-center gap-1.5" aria-label="Demo beat jump">
            {DEMO_BEATS.map((beat, idx) => {
              const nextStart = DEMO_BEATS[idx + 1]?.startMs ?? DEMO_DURATION_MS;
              const isCurrent = demoElapsedMs >= beat.startMs && demoElapsedMs < nextStart;
              const isPassed = demoElapsedMs >= beat.startMs;
              return (
                <button
                  key={beat.id}
                  type="button"
                  onClick={() => {
                    demoElapsedRef.current = beat.startMs;
                    setDemoElapsedMs(beat.startMs);
                  }}
                  title={`${beat.label} (${Math.round(beat.startMs / 1000)}s)`}
                  aria-label={`Jump to ${beat.label}`}
                  className="holo-focus h-2 rounded-full transition-all cursor-pointer"
                  style={{
                    width: isCurrent ? 18 : 7,
                    background: isCurrent
                      ? "var(--accent)"
                      : isPassed
                        ? "rgba(var(--accent-rgb), 0.5)"
                        : "rgba(120, 200, 255, 0.22)",
                  }}
                />
              );
            })}
          </div>

          <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--muted)" }}>
            00:{String(Math.floor(demoFrame.elapsedMs / 1000)).padStart(2, "0")} / 01:00 ·{" "}
            <span style={{ color: "var(--text)" }}>{demoFrame.beatLabel}</span>
          </span>
        </aside>
      )}

      {/* E2: Exact Hackathon Footer */}
      <footer
        className="relative z-10 border-t"
        style={{
          background: "rgba(5, 6, 15, 0.72)",
          borderColor: "rgba(120, 200, 255, 0.14)",
        }}
      >
        <div
          className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ color: "var(--faint)" }}
        >
          <span>Built for #BuildwithGemini · Team Ctrl Alt Elite</span>
          <span>MIT License · Synthetic Grounding Fixtures</span>
        </div>
      </footer>
    </div>
  );
}
