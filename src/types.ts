export interface BookingRow {
  id: string;
  customer_name: string;
  service: string;
  status: "confirmed" | "pending" | "cancelled";
  slot_time: string;
}

export interface InventoryRow {
  sku: string;
  name: string;
  qty_available: number;
}

export interface TicketRow {
  id: string;
  customer_name: string;
  issue: string;
  status: "open" | "in_progress" | "resolved";
  created_at: string;
}

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  ts: number;
}

export interface TurnRecord {
  id: string;
  speaker: "caller" | "agent";
  agentRole?: "front" | "escalation";
  text: string;
  ts: number;
  toolCalls?: ToolCallRecord[];
  latencyMs?: number;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface CallSummary {
  sessionId: string;
  issue: string;
  ids: string[];
  actionsTaken: string[];
  escalationReason: string | null;
  nextStep: string;
  callerLanguage: string;
  summaryLocalized: string;
  summaryEnglish: string;
  generatedAt: string;
}

export interface SessionCallMetric {
  sessionId: string;
  resolvedByFrontOnly: boolean;
  escalatedWithZeroRepeat: boolean;
  latenciesMs: number[];
  totalTokens: number;
  repeatQuestionsAvoided: number;
  durationMs: number;
}

export interface SentimentHistoryPoint {
  turnIndex: number;
  score: number;
  signals: string[];
  ts: number;
}

export interface ConversationContextSnapshot {
  sessionId: string;
  turns: TurnRecord[];
  customerName: string | null;
  detectedLanguage: string;
  sentimentScore: number;
  sentimentHistory: SentimentHistoryPoint[];
  escalated: boolean;
  escalationReason: string | null;
  escalatedAt: number | null;
  activeAgent: "front" | "escalation";
  escalationThreshold: number;
}

export interface GroundingData {
  bookings: BookingRow[];
  inventory: InventoryRow[];
  tickets: TicketRow[];
}
