import type {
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
  { id: "tamil-followup", label: "Tamil Follow-up", startMs: 45000 },
  { id: "tamil-reply", label: "Tamil Reply", startMs: 52500 },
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
  context: ConversationContextSnapshot;
}

const CALLER_Q1 = "Hi, can you check the status of booking BK-1001?";
const FRONT_A1 =
  "I checked booking BK-1001 for Karthikeyan Sundaram. Your HVAC compressor inspection is confirmed for 29 Nov at 10:00.";
const CALLER_Q2 =
  "This is my third time calling about BK-1001 and it is still not fixed! I need a specialist right now.";
const SPECIALIST_A2 =
  "I have your full context for BK-1001, Karthikeyan—no need to repeat anything. I've opened priority P1 ticket TK-2023 and dispatched our senior HVAC lead for your 29 Nov 10:00 slot.";
const CALLER_Q3_TA = "நன்றி, டெக்னீஷியன் எத்தனை மணிக்கு வருவார்?";
const SPECIALIST_A3_TA =
  "நிச்சயமாக கார்த்திகேயன். P1 டிக்கெட் TK-2023 மூலம் மூத்த டெக்னீஷியன் 29 நவம்பர் காலை 10:00 மணிக்கு சரியாக வருவார்.";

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
    issue: "Repeat unresolved HVAC compressor inspection — immediate specialist dispatch",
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
};

const TURN_C3_TA: TurnRecord = {
  id: "demo-c3",
  speaker: "caller",
  text: CALLER_Q3_TA,
  ts: 1700000050500,
};

const TURN_A3_TA: TurnRecord = {
  id: "demo-a3",
  speaker: "agent",
  agentRole: "escalation",
  text: SPECIALIST_A3_TA,
  ts: 1700000052500,
  latencyMs: 610,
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
  if (elapsedMs >= 50500) turns.push(TURN_C3_TA);
  if (elapsedMs >= 52500) turns.push(TURN_A3_TA);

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
        "frustration_language",
        "repeat_contact_3x",
        "explicit_escalation_request",
      ],
      ts: 1700000029000,
    });
  }
  if (elapsedMs >= 50500) {
    sentimentHistory.push({
      turnIndex: 3,
      score: -0.54,
      signals: ["tamil_follow_up", "specialist_engaged"],
      ts: 1700000050500,
    });
  }

  let sentimentScore = 0;
  if (elapsedMs >= 50500) {
    sentimentScore = -0.54;
  } else if (elapsedMs >= 29000) {
    sentimentScore = -0.78;
  } else if (elapsedMs >= 10000) {
    sentimentScore = 0.12;
  }

  const escalated = elapsedMs >= 29000;
  const activeAgent: "front" | "escalation" = escalated ? "escalation" : "front";
  const detectedLanguage = elapsedMs >= 45000 ? "ta" : "en";
  const customerName = elapsedMs >= 11500 ? "Karthikeyan Sundaram" : null;

  const voiceStatus: "idle" | "connected" = elapsedMs >= 3500 ? "connected" : "idle";
  const handingOff = elapsedMs >= 29000 && elapsedMs < 32200;
  const didEscalateThisTurn = elapsedMs >= 29000 && elapsedMs < 35500;

  const isThinkingBooking = elapsedMs >= 10000 && elapsedMs < 13500;
  const isThinkingTicket = elapsedMs >= 32200 && elapsedMs < 35500;
  const isThinkingTamil = elapsedMs >= 50500 && elapsedMs < 52500;
  const sendingTurn = isThinkingBooking || isThinkingTicket || isThinkingTamil;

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
  } else if (elapsedMs >= 45000 && elapsedMs < 50500) {
    demoListening = true;
    interimCaller = sliceWordsProgress(CALLER_Q3_TA, (elapsedMs - 45000) / 4500);
    micLevel = computeSyntheticVoiceWave(elapsedMs, 0.74);
  }

  const demoSpeaking =
    (elapsedMs >= 13500 && elapsedMs < 21000) ||
    (elapsedMs >= 35500 && elapsedMs < 44500) ||
    (elapsedMs >= 52500 && elapsedMs < 59000);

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
  if (elapsedMs >= 59000) {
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
