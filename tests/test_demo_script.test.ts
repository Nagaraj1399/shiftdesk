import test from "node:test";
import assert from "node:assert/strict";
import { DEMO_DURATION_MS, evaluateDemoFrame } from "../src/lib/demoScript.ts";

test("60-second scripted demo sequence hits every beat deterministically", () => {
  assert.equal(DEMO_DURATION_MS, 60000);

  // Beat 1: Ready
  const ready = evaluateDemoFrame(0);
  assert.equal(ready.voiceStatus, "idle");
  assert.equal(ready.context.activeAgent, "front");
  assert.equal(ready.context.turns.length, 0);

  // Beat 2: Listening — caller asks about BK-1001
  const listening = evaluateDemoFrame(9000);
  assert.equal(listening.voiceStatus, "connected");
  assert.equal(listening.demoListening, true);
  assert.match(listening.interimCaller, /BK-1001/);

  // Beat 3: Thinking with get_booking tool card
  const thinking = evaluateDemoFrame(12000);
  assert.equal(thinking.sendingTurn, true);
  assert.equal(thinking.pendingToolCalls[0]?.name, "get_booking");
  assert.equal(thinking.context.customerName, "Karthikeyan Sundaram");

  // Beat 4: FrontAgent speaks answer with synthetic voice envelope
  const frontSpeak = evaluateDemoFrame(16000);
  assert.equal(frontSpeak.sendingTurn, false);
  assert.equal(frontSpeak.demoSpeaking, true);
  assert.ok(frontSpeak.agentAudioLevel > 0.15);
  assert.equal(frontSpeak.context.turns[1]?.agentRole, "front");

  // Beat 5: Caller gets angry ("third time calling, still not fixed")
  const angry = evaluateDemoFrame(27000);
  assert.equal(angry.demoListening, true);
  assert.match(angry.interimCaller, /third time calling/i);

  // Beat 6: Sentiment drops past -0.50 -> Escalation banner + shockwave
  const escalate = evaluateDemoFrame(30000);
  assert.ok(escalate.context.sentimentScore < -0.5);
  assert.equal(escalate.context.escalated, true);
  assert.equal(escalate.handingOff, true);
  assert.equal(escalate.didEscalateThisTurn, true);
  assert.equal(escalate.context.activeAgent, "escalation");

  // Beat 7: Specialist speaks with P1 ticket card
  const specialist = evaluateDemoFrame(38000);
  assert.equal(specialist.demoSpeaking, true);
  assert.equal(specialist.context.turns.at(-1)?.agentRole, "escalation");
  assert.equal(specialist.context.turns.at(-1)?.toolCalls?.[0]?.name, "create_ticket");
  assert.equal(
    specialist.context.turns.at(-1)?.toolCalls?.[0]?.args.priority,
    "P1"
  );

  // Beat 8-9: Telugu follow-up answered in Telugu with English subtitle
  const teluguAsk = evaluateDemoFrame(47500);
  assert.equal(teluguAsk.context.detectedLanguage, "te");
  assert.equal(teluguAsk.demoListening, true);

  const teluguReply = evaluateDemoFrame(55000);
  assert.equal(teluguReply.context.detectedLanguage, "te");
  assert.equal(teluguReply.demoSpeaking, true);
  assert.match(teluguReply.context.turns.at(-1)?.text ?? "", /TK-2023/);
  assert.match(teluguReply.demoSubtitle ?? "", /TK-2023/);

  // Beat 10: Ends on Call Summary glass card
  const summaryBeat = evaluateDemoFrame(58000);
  assert.equal(summaryBeat.voiceStatus, "idle");
  assert.ok(summaryBeat.demoCallSummary);
  assert.ok(summaryBeat.demoCallSummary?.ids.includes("BK-1001"));
  assert.ok(summaryBeat.demoCallSummary?.ids.includes("TK-2023"));
  assert.equal(summaryBeat.demoCallSummary?.callerLanguage, "te");
});
