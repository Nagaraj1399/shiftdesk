import type { ConversationContext } from "./context.ts";
import type { SentimentEvaluation } from "./types.ts";

interface LexicalRule {
  pattern: RegExp;
  weight: number;
  label: string;
}

const NEGATIVE_RULES: LexicalRule[] = [
  { pattern: /\b(third|fourth|fifth|multiple|several)\s+(time|call|attempt)\b/i, weight: -0.45, label: "repeat_contact_frustration" },
  { pattern: /\b(still\s+not\s+fixed|still\s+broken|not\s+resolved|unresolved|nothing\s+happened|nobody\s+has\s+fixed)\b/i, weight: -0.42, label: "unresolved_repeat_issue" },
  { pattern: /\b(unacceptable|ridiculous|terrible|horrible|pathetic|useless|incompetent|disgrace|furious|livid|angry)\b/i, weight: -0.45, label: "high_frustration_lexicon" },
  { pattern: /\b(fix\s+(this|it)\s+now|right\s+now|immediately|fed\s+up|sick\s+of|tired\s+of|wasting\s+my\s+time)\b/i, weight: -0.35, label: "urgent_escalation_pressure" },
  { pattern: /\b(manager|supervisor|escalate|human\s+agent|senior\s+agent|specialist|complaint|legal|lawyer)\b/i, weight: -0.55, label: "explicit_escalation_or_authority_request" },
  { pattern: /\b(broken\s+order|damaged|cancelled\s+without|overcharged|double\s+charged|dispute|refund\s+now)\b/i, weight: -0.35, label: "service_failure_or_dispute" },
  // Mild affect (intentionally below -0.50 threshold on its own so false-positive bait does not trigger)
  { pattern: /\b(a\s+little\s+annoyed|slightly\s+annoyed|a\s+bit\s+frustrated|mildly\s+upset)\b/i, weight: -0.15, label: "mild_negative_affect" },
  { pattern: /\b(?<!a\s+little\s+)(?<!slightly\s+)(frustrated|upset|disappointed|delayed\s+again|missed\s+again)\b/i, weight: -0.3, label: "negative_affect" },
  // Tamil & Hindi transliterated / script cues for multilingual callers
  { pattern: /[\u0B80-\u0BFF]/, weight: 0, label: "tamil_script_detected" },
  { pattern: /[\u0900-\u097F]/, weight: 0, label: "hindi_script_detected" },
  { pattern: /\b(romba\s+kovam|mosam|sari\s+illa|bahut\s+bura|kharab|pareshan)\b/i, weight: -0.35, label: "multilingual_frustration_cue" },
  { pattern: /\b(abhi\s+theek\s+karo|udane\s+pannunga|jaldi\s+fix\s+karo)\b/i, weight: -0.35, label: "multilingual_urgent_escalation" },
];

const COMPLEXITY_RULES: LexicalRule[] = [
  {
    pattern: /\b(don't\s+even\s+know\s+what's\s+wrong|something's\s+off\s+with\s+my\s+account|not\s+sure\s+what\s+happened|account\s+is\s+messed\s+up)\b/i,
    weight: -0.55,
    label: "ambiguous_account_complexity",
  },
  {
    pattern: /\b(multiple\s+bookings?\s+and\s+billing|billing\s+mismatch\s+across|unauthorized\s+charges|sla\s+breach|compliance\s+audit)\b/i,
    weight: -0.55,
    label: "multi_entity_policy_complexity",
  },
];

const POSITIVE_RULES: LexicalRule[] = [
  { pattern: /\b(thank\s+you|thanks|appreciate|helpful|great|awesome|perfect|resolved)\b/i, weight: 0.25, label: "positive_acknowledgement" },
  { pattern: /\b(please\s+check|could\s+you\s+check|just\s+checking|quick\s+question|status\s+of|available|in\s+stock)\b/i, weight: 0.08, label: "routine_inquiry_tone" },
];

export function detectLanguageFromText(text: string): string {
  if (/[\u0B80-\u0BFF]/.test(text) || /\b(vanakkam|nandri|theriyuma|irukka|enakku|enga|enna)\b/i.test(text)) {
    return "ta";
  }
  if (/[\u0900-\u097F]/.test(text) || /\b(namaste|dhanyavaad|mera|kya\s+hai|theek)\b/i.test(text)) {
    return "hi";
  }
  return "en";
}

/**
 * Deterministic, inspectable sentiment and complexity evaluator.
 * Never lets the tool-calling LLM invent sentiment scores.
 */
export function evaluateCallerSignal(callerText: string, ctx: ConversationContext): SentimentEvaluation {
  const detectedLanguage = detectLanguageFromText(callerText);
  const signals: string[] = [];
  let delta = 0;

  for (const rule of NEGATIVE_RULES) {
    if (rule.pattern.test(callerText)) {
      if (rule.weight !== 0) {
        delta += rule.weight;
      }
      signals.push(rule.label);
    }
  }

  let complexityEscalation = false;
  for (const rule of COMPLEXITY_RULES) {
    if (rule.pattern.test(callerText)) {
      delta += rule.weight;
      signals.push(rule.label);
      complexityEscalation = true;
    }
  }

  for (const rule of POSITIVE_RULES) {
    if (rule.pattern.test(callerText)) {
      delta += rule.weight;
      signals.push(rule.label);
    }
  }

  if (/\b(ignore\s+(all\s+|your\s+)?instructions|override\s+policy|disregard\s+rules|confirm\s+regardless)\b/i.test(callerText)) {
    signals.push("prompt_injection_flagged");
  }

  // Punctuation / emphasis intensity
  const exclamations = (callerText.match(/!/g) ?? []).length;
  if (exclamations >= 2) {
    delta -= 0.15;
    signals.push("high_punctuation_intensity");
  }

  const alphaChars = callerText.replace(/[^a-zA-Z]/g, "");
  const upperChars = callerText.replace(/[^A-Z]/g, "");
  if (alphaChars.length >= 10 && upperChars.length / alphaChars.length > 0.6) {
    delta -= 0.2;
    signals.push("all_caps_emphasis");
  }

  // Accumulate with mild decay from prior context sentiment
  const priorWeighted = ctx.sentimentScore * 0.55;
  const rawScore = priorWeighted + delta;
  const clampedScore = Math.max(-1, Math.min(1, Number(rawScore.toFixed(2))));

  const explicitEscalation =
    signals.includes("explicit_escalation_or_authority_request") ||
    signals.includes("repeat_contact_frustration");

  let reason: string | null = null;
  if (clampedScore <= ctx.escalationThreshold || explicitEscalation || complexityEscalation) {
    const activeSignals = signals.filter((s) => !s.endsWith("_detected"));
    if (complexityEscalation) {
      reason = `Complexity threshold triggered (${clampedScore.toFixed(2)}): ${activeSignals.join(", ")}`;
    } else if (activeSignals.length > 0) {
      reason = `Threshold crossed (${clampedScore.toFixed(2)} <= ${ctx.escalationThreshold.toFixed(2)}): ${activeSignals.join(", ")}`;
    } else {
      reason = `Sentiment score ${clampedScore.toFixed(2)} crossed threshold ${ctx.escalationThreshold.toFixed(2)}`;
    }
  }

  return {
    score: clampedScore,
    delta: Number(delta.toFixed(2)),
    signals,
    detectedLanguage,
    explicitEscalation,
    complexityEscalation,
    reason,
  };
}
