import type {
  ConversationContextSnapshot,
  SentimentHistoryPoint,
  ToolCallRecord,
  TurnRecord,
} from "./types.ts";

export class ConversationContext {
  public readonly sessionId: string;
  public turns: TurnRecord[] = [];
  public customerName: string | null = null;
  public detectedLanguage: string = "en";
  public sentimentScore: number = 0;
  public sentimentHistory: SentimentHistoryPoint[] = [];
  public escalated: boolean = false;
  public escalationReason: string | null = null;
  public escalatedAt: number | null = null;
  public activeAgent: "front" | "escalation" = "front";
  public escalationThreshold: number = -0.5;

  constructor(sessionId: string, escalationThreshold = -0.5) {
    this.sessionId = sessionId;
    this.escalationThreshold = escalationThreshold;
  }

  public addTurn(
    speaker: "caller" | "agent",
    text: string,
    options?: {
      agentRole?: "front" | "escalation";
      toolCalls?: ToolCallRecord[];
      latencyMs?: number;
      model?: string;
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    }
  ): this {
    this.turns.push({
      id: `turn-${this.turns.length + 1}-${Date.now()}`,
      speaker,
      agentRole: options?.agentRole,
      text,
      ts: Date.now(),
      toolCalls: options?.toolCalls && options.toolCalls.length > 0 ? options.toolCalls : undefined,
      ...(options?.latencyMs !== undefined ? { latencyMs: options.latencyMs } : {}),
      ...(options?.model ? { model: options.model } : {}),
      ...(options?.inputTokens !== undefined ? { inputTokens: options.inputTokens } : {}),
      ...(options?.outputTokens !== undefined ? { outputTokens: options.outputTokens } : {}),
      ...(options?.totalTokens !== undefined ? { totalTokens: options.totalTokens } : {}),
    });
    return this;
  }

  public recordSentiment(score: number, signals: string[]): void {
    this.sentimentScore = score;
    this.sentimentHistory.push({
      turnIndex: this.turns.length,
      score,
      signals,
      ts: Date.now(),
    });
  }

  public escalate(reason: string): void {
    if (!this.escalated) {
      this.escalated = true;
      this.escalationReason = reason;
      this.escalatedAt = Date.now();
      this.activeAgent = "escalation";
    }
  }

  public toSnapshot(): ConversationContextSnapshot {
    return {
      sessionId: this.sessionId,
      turns: this.turns,
      customerName: this.customerName,
      detectedLanguage: this.detectedLanguage,
      sentimentScore: this.sentimentScore,
      sentimentHistory: this.sentimentHistory,
      escalated: this.escalated,
      escalationReason: this.escalationReason,
      escalatedAt: this.escalatedAt,
      activeAgent: this.activeAgent,
      escalationThreshold: this.escalationThreshold,
    };
  }
}

const sessionContexts = new Map<string, ConversationContext>();

export function getOrCreateContext(sessionId: string, threshold = -0.5): ConversationContext {
  const existing = sessionContexts.get(sessionId);
  if (existing) {
    return existing;
  }
  const ctx = new ConversationContext(sessionId, threshold);
  sessionContexts.set(sessionId, ctx);
  return ctx;
}

export function resetContext(sessionId: string, threshold = -0.5): ConversationContext {
  const ctx = new ConversationContext(sessionId, threshold);
  sessionContexts.set(sessionId, ctx);
  return ctx;
}
