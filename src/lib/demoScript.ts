import type {
  CallSummary,
  ConversationContextSnapshot,
  ToolCallRecord,
  TurnRecord,
} from "../types";

export const DEMO_DURATION_MS = 60000;

export interface DemoBeatMarker {
  id: string;
  label: string;
  startMs: number;
}

export const DEMO_BEATS: DemoBeatMarker[] = [
  { id: "ready", label: "Ready", startMs: 0 },
  { id: "ask-bk", label: "Caller BK-1001", startMs: 3500 },
  { id: "tool-bk", label: "get_booking", startMs: 10000 },
  { id: "front-reply", label: "FrontAgent", startMs: 13500 },
  { id: "angry-caller", label: "Angry Caller", startMs: 21500 },
  { id: "escalation", label: "A2A Escalation", startMs: 29000 },
  { id: "specialist-p1", label: "Specialist P1", startMs: 35500 },
  { id: "telugu-followup", label: "Telugu Follow-up", startMs: 44000 },
  { id: "telugu-reply", label: "Telugu + Subtitle", startMs: 49500 },
  { id: "call-summary", label: "Call Summary", startMs: 56000 },
];

export interface DemoFrame {
  elapsedMs: number;
  beatLabel: string;
  voiceStatus: "idle" | "connected";
  sendingTurn: boolean;
  handingOff: boolean;
  didEscalateThisTurn: boolean;
  demoListening: boolean;
  demoSpeaking: boolean;
  micLevel: number;
  agentAudioLevel: number;
  interimCaller: string;
  interimAgent: string;
  pendingToolCalls: ToolCallRecord[];
  demoSubtitle?: string;
  demoCallSummary?: CallSummary | null;
  context: ConversationContextSnapshot;
}

const CALLER_Q1 = "Hi, can you check the status of booking BK-1001?";
const FRONT_A1 =
  "I checked booking BK-1001 for Karthikeyan Sundaram at our Chennai HVAC service centre. Your HVAC compressor inspection is confirmed for 29 Nov at 10:00.";
const CALLER_Q2 =
  "This is my third time calling about BK-1001 and it is still not fixed! I need a specialist right now.";
const SPECIALIST_A2 =
  "I have your full context for BK-1001, Karthikeyan—no need to repeat anything. I've opened priority P1 ticket TK-2023 and dispatched our senior HVAC lead from the Chennai service centre for your 29 Nov 10:00 slot.";
const CALLER_Q3_TE = "ధన్యవాదాలు, చెన్నై సర్వీస్ సెంటర్ నుండి టెక్నీషియన్ ఎప్పుడు వస్తారు?";
const SPECIALIST_A3_TE =
  "తప్పకుండా కార్తికేయన్. P1 టికెట్ TK-2023 ద్వారా మా సీనియర్ HVAC టెక్నీషియన్ 29 నవంబర్ ఉదయం 10:00 గంటలకు చెన్నై సర్వీస్ సెంటర్ నుండి వస్తారు.";
const SPECIALIST_A3_SUBTITLE_EN =
  "Certainly Karthikeyan. Under priority P1 ticket TK-2023, our senior HVAC technician from the Chennai service centre will arrive on November 29 at 10:00 AM.";

const BOOKING_TOOL: ToolCallRecord = {
  name: "get_booking",
  args: { booking_id: "BK-1001" },
  result: {
    found: true,
    id: "BK-1001",
    customer_name: "Karthikeyan Sundaram",
    service: "HVAC Compressor Inspection",
    status: "confirmed",
    slot_time: "2026-11-29 10:00",
  },
  ts: 1700000011500,
};

const TICKET_TOOL: ToolCallRecord = {
  name: "create_ticket",
  args: {
    booking_id: "BK-1001",
    customer_name: "Karthikeyan Sundaram",
    priority: "P1",
    issue: "Repeat unresolved Chennai HVAC compressor inspection — immediate specialist dispatch",
  },
  result: {
    id: "TK-2023",
    priority: "P1",
    status: "open",
  },
  ts: 1700000033200,
};

const TURN_C1: TurnRecord = {
  id: "demo-c1",
  speaker: "caller",
  text: CALLER_Q1,
  ts: 1700000010000,
};

const TURN_A1: TurnRecord = {
  id: "demo-a1",
  speaker: "agent",
  agentRole: "front",
  text: FRONT_A1,
  ts: 1700000013500,
  toolCalls: [BOOKING_TOOL],
  latencyMs: 620,
  model: "gemini-3.8-live",
  inputTokens: 410,
  outputTokens: 96,
  totalTokens: 506,
};

const TURN_C2: TurnRecord = {
  id: "demo-c2",
  speaker: "caller",
  text: CALLER_Q2,
  ts: 1700000029000,
};

const TURN_A2: TurnRecord = {
  id: "demo-a2",
  speaker: "agent",
  agentRole: "escalation",
  text: SPECIALIST_A2,
  ts: 1700000035500,
  toolCalls: [TICKET_TOOL],
  latencyMs: 580,
  model: "gemini-3.8-live",
  inputTokens: 690,
  outputTokens: 132,
  totalTokens: 822,
};

const TURN_C3_TE: TurnRecord = {
  id: "demo-c3",
  speaker: "caller",
  text: CALLER_Q3_TE,
  ts: 1700000048000,
};

const TURN_A3_TE: TurnRecord = {
  id: "demo-a3",
  speaker: "agent",
  agentRole: "escalation",
  text: SPECIALIST_A3_TE,
  ts: 1700000049500,
  latencyMs: 610,
  model: "gemini-3.8-live",
  inputTokens: 520,
  outputTokens: 118,
  totalTokens: 638,
};

export const DEMO_CALL_SUMMARY: CallSummary = {
  sessionId: "demo-bk1001",
  issue:
    "Repeat unresolved HVAC compressor inspection on booking BK-1001 for Karthikeyan Sundaram at Chennai service centre.",
  ids: ["BK-1001", "TK-2023"],
  actionsTaken: [
    "FrontAgent verified booking BK-1001 (confirmed, 29 Nov 10:00)",
    "EscalationAgent inherited full context without caller repetition",
    "Created priority P1 dispatch ticket TK-2023",
  ],
  escalationReason: "Repeat-contact frustration (3x) and sentiment -0.78 crossed -0.50 gate on BK-1001",
  nextStep: "Senior HVAC technician from Chennai service centre dispatched for 29 Nov at 10:00 AM.",
  callerLanguage: "te",
  summaryLocalized:
    "బుకింగ్ BK-1001 కోసం కార్తికేయన్ సుందరం గారి సమస్యపై స్పెషలిస్ట్ P1 టికెట్ TK-2023 ఓపెన్ చేశారు. చెన్నై సర్వీస్ సెంటర్ నుండి సీనియర్ HVAC టెక్నీషియన్ 29 నవంబర్ ఉదయం 10:00 గంటలకు వస్తారు.",
  summaryEnglish:
    "Escalated repeat inquiry for Karthikeyan Sundaram on booking BK-1001 with zero caller repetition and opened priority P1 ticket TK-2023. Senior HVAC technician from the Chennai service centre is scheduled for 29 Nov at 10:00 AM.",
  generatedAt: "2026-12-02T00:00:00.000Z",
};

function sliceWordsProgress(text: string, progress: number): string {
  const words = text.split(/\s+/);
  const clamped = Math.max(0, Math.min(1, progress));
  const count = Math.max(1, Math.ceil(clamped * words.length));
  return words.slice(0, count).join(" ");
}

export function computeSyntheticVoiceWave(elapsedMs: number, intensity = 1): number {
  const t = elapsedMs * 0.001;
  const syllabic = 0.45 + 0.35 * Math.sin(t * 11.5) * Math.cos(t * 4.3);
  const micro = 0.12 * Math.sin(t * 23.0);
  return Math.max(0.18, Math.min(0.95, (syllabic + micro) * intensity));
}

export function evaluateDemoFrame(rawElapsedMs: number): DemoFrame {
  const elapsedMs = Math.max(0, Math.min(DEMO_DURATION_MS, rawElapsedMs));

  const turns: TurnRecord[] = [];
  if (elapsedMs >= 10000) turns.push(TURN_C1);
  if (elapsedMs >= 13500) turns.push(TURN_A1);
  if (elapsedMs >= 29000) turns.push(TURN_C2);
  if (elapsedMs >= 35500) turns.push(TURN_A2);
  if (elapsedMs >= 48000) turns.push(TURN_C3_TE);
  if (elapsedMs >= 49500) turns.push(TURN_A3_TE);

  const sentimentHistory = [];
  if (elapsedMs >= 10000) {
    sentimentHistory.push({
      turnIndex: 1,
      score: 0.12,
      signals: ["routine_booking_inquiry"],
      ts: 1700000010000,
    });
  }
  if (elapsedMs >= 29000) {
    sentimentHistory.push({
      turnIndex: 2,
      score: -0.78,
      signals: [
        "repeat_contact_frustration",
        "unresolved_repeat_issue",
        "explicit_escalation_or_authority_request",
      ],
      ts: 1700000029000,
    });
  }
  if (elapsedMs >= 48000) {
    sentimentHistory.push({
      turnIndex: 3,
      score: -0.54,
      signals: ["telugu_script_detected", "specialist_engaged"],
      ts: 1700000048000,
    });
  }

  let sentimentScore = 0;
  if (elapsedMs >= 48000) {
    sentimentScore = -0.54;
  } else if (elapsedMs >= 29000) {
    sentimentScore = -0.78;
  } else if (elapsedMs >= 10000) {
    sentimentScore = 0.12;
  }

  const escalated = elapsedMs >= 29000;
  const activeAgent: "front" | "escalation" = escalated ? "escalation" : "front";
  const detectedLanguage = elapsedMs >= 44000 ? "te" : "en";
  const customerName = elapsedMs >= 11500 ? "Karthikeyan Sundaram" : null;

  const voiceStatus: "idle" | "connected" =
    elapsedMs >= 3500 && elapsedMs < 56000 ? "connected" : "idle";
  const handingOff = elapsedMs >= 29000 && elapsedMs < 32200;
  const didEscalateThisTurn = elapsedMs >= 29000 && elapsedMs < 35500;

  const isThinkingBooking = elapsedMs >= 10000 && elapsedMs < 13500;
  const isThinkingTicket = elapsedMs >= 32200 && elapsedMs < 35500;
  const isThinkingTelugu = elapsedMs >= 48000 && elapsedMs < 49500;
  const sendingTurn = isThinkingBooking || isThinkingTicket || isThinkingTelugu;

  const pendingToolCalls: ToolCallRecord[] = [];
  if (elapsedMs >= 11500 && elapsedMs < 13500) {
    pendingToolCalls.push(BOOKING_TOOL);
  }
  if (elapsedMs >= 33200 && elapsedMs < 35500) {
    pendingToolCalls.push(TICKET_TOOL);
  }

  let interimCaller = "";
  let demoListening = false;
  let micLevel = 0;

  if (elapsedMs >= 3500 && elapsedMs < 10000) {
    demoListening = true;
    interimCaller = sliceWordsProgress(CALLER_Q1, (elapsedMs - 3500) / 5200);
    micLevel = computeSyntheticVoiceWave(elapsedMs, 0.72);
  } else if (elapsedMs >= 21500 && elapsedMs < 29000) {
    demoListening = true;
    interimCaller = sliceWordsProgress(CALLER_Q2, (elapsedMs - 21500) / 6200);
    micLevel = computeSyntheticVoiceWave(elapsedMs, 0.96);
  } else if (elapsedMs >= 44000 && elapsedMs < 48000) {
    demoListening = true;
    interimCaller = sliceWordsProgress(CALLER_Q3_TE, (elapsedMs - 44000) / 3400);
    micLevel = computeSyntheticVoiceWave(elapsedMs, 0.74);
  }

  const demoSpeaking =
    (elapsedMs >= 13500 && elapsedMs < 21000) ||
    (elapsedMs >= 35500 && elapsedMs < 43500) ||
    (elapsedMs >= 49500 && elapsedMs < 55500);

  const agentAudioLevel = demoSpeaking
    ? computeSyntheticVoiceWave(elapsedMs, escalated ? 0.92 : 0.8)
    : 0;

  let beatLabel = "Ready";
  for (let i = DEMO_BEATS.length - 1; i >= 0; i -= 1) {
    if (elapsedMs >= DEMO_BEATS[i].startMs) {
      beatLabel = DEMO_BEATS[i].label;
      break;
    }
  }
  if (elapsedMs >= 59500) {
    beatLabel = "Complete";
  }

  return {
    elapsedMs,
    beatLabel,
    voiceStatus,
    sendingTurn,
    handingOff,
    didEscalateThisTurn,
    demoListening,
    demoSpeaking,
    micLevel,
    agentAudioLevel,
    interimCaller,
    interimAgent: "",
    pendingToolCalls,
    demoSubtitle: elapsedMs >= 49500 ? SPECIALIST_A3_SUBTITLE_EN : undefined,
    demoCallSummary: elapsedMs >= 56000 ? DEMO_CALL_SUMMARY : null,
    context: {
      sessionId: "demo-bk1001",
      turns,
      customerName,
      detectedLanguage,
      sentimentScore,
      sentimentHistory,
      escalated,
      escalationReason: escalated
        ? "Repeat-contact frustration (3x) and sentiment -0.78 crossed -0.50 gate on BK-1001"
        : null,
      escalatedAt: escalated ? 1700000029000 : null,
      activeAgent,
      escalationThreshold: -0.5,
    },
  };
}
