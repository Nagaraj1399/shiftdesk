/**
 * Single pricing configuration constant and real-session impact helper.
 * Clearly labelled as "estimate" in the UI, derived from published Gemini Flash/Live rates.
 */
import type { ConversationContextSnapshot, SessionCallMetric } from "../types";

export const GEMINI_INR_COST_CONFIG = {
  label: "estimate",
  // Blended published Gemini token rate converted at ₹84 / USD
  inrPer1kTokensEstimate: 0.059,
} as const;

export function estimateCostPerMinuteInr(params: {
  totalTokens: number;
  durationMs: number;
}): number | null {
  if (params.totalTokens <= 0) return null;
  const minutes = Math.max(0.25, params.durationMs / 60_000);
  const totalInr = (params.totalTokens / 1000) * GEMINI_INR_COST_CONFIG.inrPer1kTokensEstimate;
  return Number((totalInr / minutes).toFixed(2));
}

export function buildLiveSessionMetric(ctx: ConversationContextSnapshot): SessionCallMetric | null {
  if (ctx.turns.length === 0) return null;
  const agentTurns = ctx.turns.filter((t) => t.speaker === "agent");
  const latenciesMs = agentTurns
    .map((t) => t.latencyMs)
    .filter((v): v is number => typeof v === "number");

  const totalTokens = ctx.turns.reduce((sum, t) => sum + (t.totalTokens ?? 0), 0);

  // Count distinct carried-over IDs + customer facts that EscalationAgent avoids re-asking
  let repeatQuestionsAvoided = 0;
  if (ctx.escalated) {
    const idSet = new Set<string>();
    const idPattern = /\b(?:BK|SKU|TK|TKT)-\d+\b/gi;
    for (const t of ctx.turns) {
      const m = t.text.match(idPattern);
      if (m) {
        for (const id of m) idSet.add(id.toUpperCase());
      }
      if (t.toolCalls) {
        for (const tc of t.toolCalls) {
          const argMatches = JSON.stringify(tc.args).match(idPattern);
          if (argMatches) {
            for (const id of argMatches) idSet.add(id.toUpperCase());
          }
          const resMatches = JSON.stringify(tc.result).match(idPattern);
          if (resMatches) {
            for (const id of resMatches) idSet.add(id.toUpperCase());
          }
        }
      }
    }
    const priorCallerTurnsBeforeEscalation = ctx.turns.filter(
      (t) => t.speaker === "caller" && (!ctx.escalatedAt || t.ts <= ctx.escalatedAt)
    ).length;
    repeatQuestionsAvoided =
      idSet.size + (ctx.customerName ? 1 : 0) + Math.max(0, priorCallerTurnsBeforeEscalation);
  }

  const firstTs = ctx.turns[0]?.ts ?? Date.now();
  const lastTs = ctx.turns[ctx.turns.length - 1]?.ts ?? firstTs;

  return {
    sessionId: ctx.sessionId,
    resolvedByFrontOnly: !ctx.escalated && agentTurns.length > 0,
    escalatedWithZeroRepeat: ctx.escalated && ctx.turns.some((t) => t.agentRole === "escalation"),
    latenciesMs,
    totalTokens,
    repeatQuestionsAvoided,
    durationMs: Math.max(15_000, lastTs - firstTs),
  };
}
