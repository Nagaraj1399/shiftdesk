import React from "react";
import { ArrowRight, Database, ShieldAlert, Ticket } from "lucide-react";
import type { ConversationContextSnapshot } from "../types";
import { SpatialPanel } from "./SpatialPanel";

interface HandoffTraceViewProps {
  context: ConversationContextSnapshot;
  onGoToConsole: () => void;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export const HandoffTraceView: React.FC<HandoffTraceViewProps> = ({
  context,
  onGoToConsole,
}) => {
  return (
    <div className="space-y-6">
      <div>
        <div className="font-hud text-[10px] font-semibold" style={{ color: "var(--accent)" }}>
          A2A Trace Log
        </div>
        <h1 className="text-xl font-semibold mt-1" style={{ color: "var(--text)" }}>
          Handoff Trace &amp; Tool Provenance
        </h1>
        <p className="text-sm mt-1" style={{ color: "var(--muted)" }}>
          Vertical neon timeline shifting from <span style={{ color: "var(--cyan)" }}>FrontAgent</span> to{" "}
          <span style={{ color: "var(--coral)" }}>Specialist</span> at the deterministic hand-off gate.
        </p>
      </div>

      {context.turns.length === 0 ? (
        <div className="holo-glass holo-scanlines p-10 text-center space-y-3">
          <p className="text-base font-semibold" style={{ color: "var(--text)" }}>
            No turns recorded in this session yet
          </p>
          <p className="text-sm max-w-md mx-auto" style={{ color: "var(--muted)" }}>
            Run a routine lookup or escalation scenario in Live Desk to inspect the vertical neon timeline and SQLite provenance here.
          </p>
          <button
            type="button"
            onClick={onGoToConsole}
            className="holo-focus inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-white cursor-pointer"
            style={{
              background:
                "linear-gradient(120deg, var(--cyan) 0%, var(--violet) 55%, var(--magenta) 100%)",
            }}
          >
            Open Live Desk
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Vertical Neon Timeline */}
          <section className="lg:col-span-8 holo-glass holo-scanlines p-5 sm:p-6 space-y-5">
            <div
              className="pb-3.5 border-b flex items-center justify-between"
              style={{ borderColor: "rgba(120, 200, 255, 0.16)" }}
            >
              <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--accent)" }}>
                Conversation &amp; SQLite Timeline
              </h2>
              <span className="text-xs font-mono tabular-nums" style={{ color: "var(--muted)" }}>
                {context.turns.length} turn(s)
              </span>
            </div>

            <div className="relative pl-6 space-y-5">
              {/* Vertical rail colored cyan -> coral if escalated */}
              <div
                aria-hidden="true"
                className="absolute left-2 top-2 bottom-2 w-[2px]"
                style={{
                  background: context.escalated
                    ? "linear-gradient(to bottom, var(--cyan) 0%, var(--violet) 45%, var(--coral) 100%)"
                    : "linear-gradient(to bottom, var(--cyan) 0%, rgba(0, 229, 255, 0.25) 100%)",
                  boxShadow: "0 0 12px rgba(var(--accent-rgb), 0.35)",
                }}
              />

              {context.turns.map((turn, idx) => {
                const prevTurn = idx > 0 ? context.turns[idx - 1] : null;
                const isCaller = turn.speaker === "caller";
                const isEscalationAgent = turn.speaker === "agent" && turn.agentRole === "escalation";
                const showEscalationMarker =
                  isEscalationAgent && (!prevTurn || prevTurn.agentRole !== "escalation") && idx > 0;

                const barColor = isCaller
                  ? "var(--muted)"
                  : isEscalationAgent
                    ? "var(--coral)"
                    : "var(--cyan)";

                return (
                  <React.Fragment key={turn.id}>
                    {showEscalationMarker && (
                      <div
                        className="relative rounded-[14px] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        style={{
                          background:
                            "linear-gradient(110deg, rgba(0,229,255,0.16) 0%, rgba(255,92,122,0.22) 100%)",
                          border: "1px solid rgba(255, 92, 122, 0.5)",
                          boxShadow: "0 0 24px rgba(255, 92, 122, 0.2)",
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="absolute -left-[22px] top-4 h-3.5 w-3.5 rounded-full"
                          style={{ background: "var(--coral)", boxShadow: "0 0 12px #FF5C7A" }}
                        />
                        <div className="flex items-start gap-2.5 text-xs">
                          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" style={{ color: "var(--coral)" }} />
                          <div>
                            <div className="font-hud text-[10px] font-semibold" style={{ color: "var(--coral)" }}>
                              A2A Hand-off Point
                            </div>
                            <div className="mt-1 text-xs" style={{ color: "var(--text)" }}>
                              {context.escalationReason ?? "Sentiment or complexity threshold reached."}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono text-xs shrink-0" style={{ color: "var(--coral)" }}>
                          Score {context.sentimentScore.toFixed(2)}
                        </span>
                      </div>
                    )}

                    <div className="relative flex gap-3.5">
                      {/* Node dot */}
                      <span
                        aria-hidden="true"
                        className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor: barColor,
                          boxShadow: isCaller ? undefined : `0 0 10px ${barColor}`,
                        }}
                      />

                      {/* Neon Color Bar */}
                      <div
                        aria-hidden="true"
                        className="w-1 rounded-full shrink-0"
                        style={{
                          backgroundColor: barColor,
                          boxShadow: isCaller ? undefined : `0 0 8px ${barColor}`,
                        }}
                      />

                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className="font-hud text-[10px] font-semibold"
                            style={{ color: isCaller ? "var(--text)" : barColor }}
                          >
                            {isCaller
                              ? "CALLER"
                              : isEscalationAgent
                                ? "SPECIALIST"
                                : "FRONTAGENT"}
                          </span>
                          <span style={{ color: "var(--faint)" }} aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums" style={{ color: "var(--muted)" }}>
                            {formatTime(turn.ts)}
                          </span>
                          {turn.latencyMs !== undefined && (
                            <>
                              <span style={{ color: "var(--faint)" }} aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono tabular-nums" style={{ color: "var(--lime)" }}>
                                {turn.latencyMs} ms
                              </span>
                            </>
                          )}
                        </div>

                        <p className="text-sm leading-relaxed whitespace-pre-wrap" style={{ color: "var(--text)" }}>
                          {turn.text}
                        </p>

                        {turn.toolCalls && turn.toolCalls.length > 0 && (
                          <div className="space-y-2 pt-1">
                            {turn.toolCalls.map((tc, tIdx) => {
                              const isTicket = tc.name === "create_ticket";
                              return (
                                <div
                                  key={`${turn.id}-tc-${tIdx}`}
                                  className="rounded-[12px] p-3 space-y-1.5"
                                  style={{
                                    background: "rgba(5, 6, 15, 0.72)",
                                    border: isTicket
                                      ? "1px solid rgba(255, 92, 122, 0.45)"
                                      : "1px solid rgba(61, 255, 181, 0.38)",
                                  }}
                                >
                                  <div
                                    className="flex items-center gap-1.5 font-mono text-xs font-medium"
                                    style={{ color: isTicket ? "var(--coral)" : "var(--lime)" }}
                                  >
                                    {isTicket ? (
                                      <Ticket className="h-3.5 w-3.5 shrink-0" />
                                    ) : (
                                      <Database className="h-3.5 w-3.5 shrink-0" />
                                    )}
                                    <span>{tc.name}</span>
                                  </div>
                                  <pre
                                    className="text-[11px] font-mono overflow-x-auto whitespace-pre-wrap"
                                    style={{ color: "var(--muted)" }}
                                  >
                                    Args: {JSON.stringify(tc.args)}
                                    {"\n"}
                                    Result: {JSON.stringify(tc.result, null, 2)}
                                  </pre>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </section>

          {/* Sentiment Gate Evaluations */}
          <SpatialPanel className="lg:col-span-4 p-5 sm:p-6 space-y-4">
            <div
              className="pb-3 border-b flex items-center justify-between"
              style={{ borderColor: "rgba(120, 200, 255, 0.16)" }}
            >
              <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--accent)" }}>
                Sentiment Gate Log
              </h2>
              <span className="text-xs font-mono tabular-nums" style={{ color: "var(--muted)" }}>
                Gate {context.escalationThreshold.toFixed(2)}
              </span>
            </div>

            <div className="divide-y" style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}>
              {context.sentimentHistory.map((pt, idx) => {
                const crossed = pt.score <= context.escalationThreshold;
                return (
                  <div
                    key={`${pt.ts}-${idx}`}
                    className="py-3 flex items-start justify-between gap-3"
                    style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="text-xs font-medium" style={{ color: "var(--text)" }}>
                        Turn {idx + 1} Evaluation
                      </div>
                      <div className="text-xs font-mono break-words" style={{ color: "var(--muted)" }}>
                        {pt.signals.length > 0 ? pt.signals.join(" · ") : "neutral_baseline"}
                      </div>
                    </div>
                    <span
                      className="font-mono text-xs font-semibold tabular-nums px-2.5 py-0.5 rounded-full shrink-0"
                      style={{
                        background: crossed ? "rgba(255, 92, 122, 0.16)" : "rgba(12, 16, 36, 0.72)",
                        color: crossed ? "var(--coral)" : "var(--lime)",
                        border: crossed
                          ? "1px solid rgba(255, 92, 122, 0.45)"
                          : "1px solid rgba(120, 200, 255, 0.2)",
                      }}
                    >
                      {pt.score.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
          </SpatialPanel>
        </div>
      )}
    </div>
  );
};
