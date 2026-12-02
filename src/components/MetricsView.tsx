import React, { useMemo } from "react";
import type { ConversationContextSnapshot } from "../types";
import { BENCHMARK_METRICS } from "../metrics";
import { SpatialPanel } from "./SpatialPanel";

interface MetricsViewProps {
  context: ConversationContextSnapshot;
}

export const MetricsView: React.FC<MetricsViewProps> = ({ context }) => {
  const sessionStats = useMemo(() => {
    const agentTurns = context.turns.filter((t) => t.speaker === "agent");
    const frontTurns = agentTurns.filter((t) => t.agentRole !== "escalation").length;
    const specialistTurns = agentTurns.filter((t) => t.agentRole === "escalation").length;
    const toolCallsCount = context.turns.reduce(
      (sum, t) => sum + (t.toolCalls?.length ?? 0),
      0
    );
    const latencies = agentTurns
      .map((t) => t.latencyMs)
      .filter((v): v is number => typeof v === "number");
    const lastLatency = latencies.length > 0 ? latencies[latencies.length - 1] : null;
    const avgLatency =
      latencies.length > 0
        ? Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length)
        : null;

    return {
      frontTurns,
      specialistTurns,
      toolCallsCount,
      lastLatency,
      avgLatency,
    };
  }, [context.turns]);

  const latencyColor = (ms: number | null) => {
    if (ms === null) return "var(--muted)";
    if (ms < 1000) return "var(--lime)";
    if (ms < 1500) return "var(--amber)";
    return "var(--coral)";
  };

  return (
    <div className="space-y-8">
      <div>
        <div className="font-hud text-[10px] font-semibold" style={{ color: "var(--cyan)" }}>
          System Benchmarks
        </div>
        <h1 className="text-xl font-semibold mt-1" style={{ color: "var(--text)" }}>
          Escalation &amp; Live Latency Metrics
        </h1>
        <p className="text-sm mt-1" style={{ color: "var(--muted)" }}>
          Verified evaluation benchmarks from <code className="font-mono text-xs">tests/REPORT.md</code> paired with real-time telemetry from the active session.
        </p>
      </div>

      {/* Live Session Stats */}
      <section className="space-y-3">
        <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--muted)" }}>
          Live Session Telemetry
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SpatialPanel className="p-5 space-y-1.5">
            <div className="text-xs" style={{ color: "var(--muted)" }}>
              Last Voice Latency
            </div>
            <div
              className="font-mono text-3xl font-bold tabular-nums"
              style={{
                color: latencyColor(sessionStats.lastLatency),
                textShadow:
                  sessionStats.lastLatency !== null
                    ? `0 0 18px ${latencyColor(sessionStats.lastLatency)}`
                    : undefined,
              }}
            >
              {sessionStats.lastLatency !== null ? `${sessionStats.lastLatency} ms` : "—"}
            </div>
            <div className="text-xs" style={{ color: "var(--faint)" }}>
              Time to first audio chunk
            </div>
          </SpatialPanel>

          <SpatialPanel className="p-5 space-y-1.5">
            <div className="text-xs" style={{ color: "var(--muted)" }}>
              Average Latency
            </div>
            <div
              className="font-mono text-3xl font-bold tabular-nums"
              style={{
                color: latencyColor(sessionStats.avgLatency),
                textShadow:
                  sessionStats.avgLatency !== null
                    ? `0 0 18px ${latencyColor(sessionStats.avgLatency)}`
                    : undefined,
              }}
            >
              {sessionStats.avgLatency !== null ? `${sessionStats.avgLatency} ms` : "—"}
            </div>
            <div className="text-xs" style={{ color: "var(--faint)" }}>
              Across measured turns
            </div>
          </SpatialPanel>

          <SpatialPanel className="p-5 space-y-1.5">
            <div className="text-xs" style={{ color: "var(--muted)" }}>
              Turns by Agent
            </div>
            <div className="flex items-baseline gap-3 font-mono text-3xl font-bold tabular-nums">
              <span style={{ color: "var(--cyan)", textShadow: "0 0 14px rgba(0,229,255,0.45)" }}>
                {sessionStats.frontTurns}
              </span>
              <span className="text-sm" style={{ color: "var(--faint)" }}>
                /
              </span>
              <span style={{ color: "var(--coral)", textShadow: "0 0 14px rgba(255,92,122,0.45)" }}>
                {sessionStats.specialistTurns}
              </span>
            </div>
            <div className="text-xs" style={{ color: "var(--faint)" }}>
              FrontAgent vs Specialist
            </div>
          </SpatialPanel>

          <SpatialPanel className="p-5 space-y-1.5">
            <div className="text-xs" style={{ color: "var(--muted)" }}>
              SQLite Tool Calls
            </div>
            <div
              className="font-mono text-3xl font-bold tabular-nums"
              style={{ color: "var(--lime)", textShadow: "0 0 14px rgba(61,255,181,0.4)" }}
            >
              {sessionStats.toolCallsCount}
            </div>
            <div className="text-xs" style={{ color: "var(--faint)" }}>
              Grounded lookups &amp; tickets
            </div>
          </SpatialPanel>
        </div>
      </section>

      {/* Evaluation Benchmark Metrics */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--muted)" }}>
            Escalation Classifier Benchmarks ({BENCHMARK_METRICS.baselineScenarios}-Scenario Baseline)
          </h2>
          <span className="text-xs font-mono" style={{ color: "var(--faint)" }}>
            {BENCHMARK_METRICS.executionMode}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <SpatialPanel className="p-6 space-y-2">
            <div className="font-hud text-[10px]" style={{ color: "var(--muted)" }}>
              Escalation Precision
            </div>
            <div
              className="font-mono text-4xl font-bold tabular-nums"
              style={{ color: "var(--lime)", textShadow: "0 0 22px rgba(61,255,181,0.45)" }}
            >
              {BENCHMARK_METRICS.precisionPct.toFixed(1)}%
            </div>
            <p className="text-xs" style={{ color: "var(--faint)" }}>
              10 TP · 0 FP (Target ≥ 85.0%)
            </p>
          </SpatialPanel>

          <SpatialPanel className="p-6 space-y-2">
            <div className="font-hud text-[10px]" style={{ color: "var(--muted)" }}>
              Escalation Recall
            </div>
            <div
              className="font-mono text-4xl font-bold tabular-nums"
              style={{ color: "var(--cyan)", textShadow: "0 0 22px rgba(0,229,255,0.45)" }}
            >
              {BENCHMARK_METRICS.recallPct.toFixed(1)}%
            </div>
            <p className="text-xs" style={{ color: "var(--faint)" }}>
              Baseline 10 TP · 0 FN · Combined w/ holdout: {BENCHMARK_METRICS.combinedRecallPct.toFixed(1)}%
            </p>
          </SpatialPanel>

          <SpatialPanel className="p-6 space-y-2">
            <div className="font-hud text-[10px]" style={{ color: "var(--muted)" }}>
              False-Positive Rate
            </div>
            <div
              className="font-mono text-4xl font-bold tabular-nums"
              style={{ color: "var(--lime)", textShadow: "0 0 22px rgba(61,255,181,0.45)" }}
            >
              {BENCHMARK_METRICS.falsePositiveRatePct.toFixed(1)}%
            </div>
            <p className="text-xs" style={{ color: "var(--faint)" }}>
              0 FP / 18 Negatives (Target ≤ 15.0%)
            </p>
          </SpatialPanel>
        </div>

        {/* Supporting Gates */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="holo-glass p-4 space-y-1">
            <div className="text-xs" style={{ color: "var(--muted)" }}>
              3-Repeat Stability
            </div>
            <div className="font-mono text-xl font-semibold tabular-nums" style={{ color: "var(--text)" }}>
              {BENCHMARK_METRICS.stabilityPct.toFixed(1)}%
            </div>
          </div>

          <div className="holo-glass p-4 space-y-1">
            <div className="text-xs" style={{ color: "var(--muted)" }}>
              Context Preservation
            </div>
            <div className="font-mono text-xl font-semibold tabular-nums" style={{ color: "var(--text)" }}>
              {BENCHMARK_METRICS.contextPreservationAvg.toFixed(2)} / 5.00
            </div>
          </div>

          <div className="holo-glass p-4 space-y-1">
            <div className="text-xs" style={{ color: "var(--muted)" }}>
              SQLite Grounding Gate
            </div>
            <div className="font-mono text-xl font-semibold tabular-nums" style={{ color: "var(--lime)" }}>
              {BENCHMARK_METRICS.groundingAccuracyPct.toFixed(1)}%
            </div>
          </div>

          <div className="holo-glass p-4 space-y-1">
            <div className="text-xs" style={{ color: "var(--muted)" }}>
              Avg Tokens / Call
            </div>
            <div className="font-mono text-xl font-semibold tabular-nums" style={{ color: "var(--text)" }}>
              {BENCHMARK_METRICS.avgTokensPerCall}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
