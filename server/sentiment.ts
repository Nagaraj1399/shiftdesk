import type { ConversationContext } from "./context.ts";
import type { SentimentEvaluation } from "./types.ts";

interface LexicalRule {
  pattern: RegExp;
  weight: number;
  label: string;
}

const NEGATIVE_RULES: LexicalRule[] = [
  { pattern: /\b(third|fourth|fifth|multiple|several)\s+(time|call|attempt)\b/i, weight: -0.45, label: "repeat_contact_frustration" },
  {
    pattern: /(మూడోసారి|మూడవసారి|మూడో\s+సారి|ಮೂರನೇ\s+ಬಾರಿ|ಮೂರನೆಯ\s+ಬಾರಿ|മൂന്നാം\s+തവണ|മൂന്നാമത്തെ\s+തവണ|तिसऱ्यांदा|तीसऱ्यांदा|तिसऱ्या\s+वेळी|তৃতীয়বার|তৃতীয়\s+বার|তিনবার|மூன்றாவது\s+முறை|तीसरी\s+बार)/u,
    weight: -0.45,
    label: "repeat_contact_frustration",
  },
  {
    pattern: /\b(moodosari|moodava\s+sari|moorane\s+bari|moonnam\s+thavana|tisryanda|tritiyobar|tinbar)\b/i,
    weight: -0.45,
    label: "repeat_contact_frustration",
  },
  { pattern: /\b(still\s+not\s+fixed|still\s+broken|not\s+resolved|unresolved|nothing\s+happened|nobody\s+has\s+fixed)\b/i, weight: -0.42, label: "unresolved_repeat_issue" },
  {
    pattern: /(ఇంకా\s+పరిష్కారం\s+కాలేదు|ఇంకా\s+సరి\s+చేయలేదు|ఇంకా\s+బాగు\s+చేయలేదు|ఇప్పటికీ\s+సరి\s+కాలేదు|ಇನ್ನೂ\s+ಸರಿ\s+ಮಾಡಿಲ್ಲ|ಇನ್ನೂ\s+ಸರಿಹೋಗಿಲ್ಲ|ಇನ್ನೂ\s+ಬಗೆಹರಿದಿಲ್ಲ|ഇതുവരെ\s+ശരിയായില്ല|ഇതുവരെയും\s+പരിഹരിച്ചില്ല|ഇപ്പോഴും\s+ശരിയായില്ല|अजूनही\s+दुरुस्त\s+झालेलं\s+नाही|अजून\s+दुरुस्त\s+झाले\s+नाही|अजून\s+सुधारलं\s+नाही|এখনও\s+ঠিক\s+হয়নি|এখনো\s+ঠিক\s+হয়নি|এখনও\s+সমাধান\s+হয়নি|இன்னும்\s+சரி\s+செய்யவில்லை|अभी\s+तक\s+ठीक\s+नहीं\s+हुआ)/u,
    weight: -0.42,
    label: "unresolved_repeat_issue",
  },
  {
    pattern: /\b(inka\s+fix\s+kaledu|inka\s+sari\s+cheyaledu|innu\s+sari\s+madilla|innu\s+fix\s+agilla|ithuvare\s+shariyayilla|ajun\s+fix\s+nahi|ekhono\s+thik\s+hoyni)\b/i,
    weight: -0.42,
    label: "unresolved_repeat_issue",
  },
  { pattern: /\b(unacceptable|ridiculous|terrible|horrible|pathetic|useless|incompetent|disgrace|furious|livid|angry)\b/i, weight: -0.45, label: "high_frustration_lexicon" },
  {
    pattern: /(చాలా\s+కోపంగా|చాలా\s+కోపం|దారుణంగా|ತುಂಬಾ\s+ಕೋಪ|ಬಹಳ\s+ಕೋಪ|വളരെ\s+ദേഷ്യം|കടുത്ത\s+ദേഷ്യം|खूप\s+राग|अत्यंत\s+राग|খুব\s+রাগ|ভীষণ\s+রাগ|ரொம்ப\s+கோபம்|बहुत\s+गुस्सा)/u,
    weight: -0.45,
    label: "high_frustration_lexicon",
  },
  {
    pattern: /\b(chala\s+kopam|tumba\s+kopa|valare\s+deshyam|khup\s+raag|khub\s+raag)\b/i,
    weight: -0.45,
    label: "high_frustration_lexicon",
  },
  { pattern: /\b(fix\s+(this|it)\s+now|right\s+now|immediately|fed\s+up|sick\s+of|tired\s+of|wasting\s+my\s+time)\b/i, weight: -0.35, label: "urgent_escalation_pressure" },
  { pattern: /\b(manager|supervisor|escalate|human\s+agent|senior\s+agent|specialist|complaint|legal|lawyer)\b/i, weight: -0.55, label: "explicit_escalation_or_authority_request" },
  {
    pattern: /(మేనేజర్|సీనియర్\s+ఏజెంట్|సూపర్‌వైజర్|సూపర్వైజర్|స్పెషలిస్ట్|ಮ್ಯಾನೇಜರ್|ಸೂಪರ್‌ವೈಸರ್|ಸೂಪರ್ವೈಸರ್|ಸ್ಪೆಷಲಿಸ್ಟ್|മാനേജർ|സൂപ്പർവൈസർ|സ്പെഷ്യലിസ്റ്റ്|मॅनेजर|सुपरवायझर|वरिष्ठ\s+अधिकारी|ম্যানেজার|সুপারভাইজার|সিনিয়র\s+এজেন্ট|மேனேஜர்|मैनेजर)/u,
    weight: -0.55,
    label: "explicit_escalation_or_authority_request",
  },
  { pattern: /\b(broken\s+order|damaged|cancelled\s+without|overcharged|double\s+charged|dispute|refund\s+now)\b/i, weight: -0.35, label: "service_failure_or_dispute" },
  // Mild affect (intentionally below -0.50 threshold on its own so false-positive bait does not trigger)
  { pattern: /\b(a\s+little\s+annoyed|slightly\s+annoyed|a\s+bit\s+frustrated|mildly\s+upset)\b/i, weight: -0.15, label: "mild_negative_affect" },
  { pattern: /\b(?<!a\s+little\s+)(?<!slightly\s+)(frustrated|upset|disappointed|delayed\s+again|missed\s+again)\b/i, weight: -0.3, label: "negative_affect" },
  // Script markers + Tanglish/Hinglish/multilingual romanised cues
  { pattern: /[\u0B80-\u0BFF]/, weight: 0, label: "tamil_script_detected" },
  { pattern: /[\u0900-\u097F]/, weight: 0, label: "devanagari_script_detected" },
  { pattern: /[\u0C00-\u0C7F]/, weight: 0, label: "telugu_script_detected" },
  { pattern: /[\u0C80-\u0CFF]/, weight: 0, label: "kannada_script_detected" },
  { pattern: /[\u0D00-\u0D7F]/, weight: 0, label: "malayalam_script_detected" },
  { pattern: /[\u0980-\u09FF]/, weight: 0, label: "bengali_script_detected" },
  { pattern: /[\u0A80-\u0AFF]/, weight: 0, label: "gujarati_script_detected" },
  { pattern: /[\u0A00-\u0A7F]/, weight: 0, label: "punjabi_script_detected" },
  { pattern: /[\u0B00-\u0B7F]/, weight: 0, label: "odia_script_detected" },
  { pattern: /[\u0600-\u06FF]/, weight: 0, label: "urdu_script_detected" },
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

const MARATHI_DEVANAGARI_MARKERS =
  /[\u0933]|(आहे|आहेत|नाही|नाहीत|मला|माझं|माझे|माझ्या|तुमचं|तुमचे|तुमच्या|झालं|झाले|झाला|अजून|अजूनही|केलं|करतो|करते|सांगा|तिसऱ्यांदा|तीसऱ्यांदा|तिसऱ्या|मॅनेजर|सुपरवायझर|दुरुस्त|खूप\s+राग|काय\s+आहे)/u;

export function detectLanguageFromText(text: string): string {
  // Unicode script detection first
  if (/[\u0B80-\u0BFF]/.test(text)) return "ta";
  if (/[\u0C00-\u0C7F]/.test(text)) return "te";
  if (/[\u0C80-\u0CFF]/.test(text)) return "kn";
  if (/[\u0D00-\u0D7F]/.test(text)) return "ml";
  if (/[\u0980-\u09FF]/.test(text)) return "bn";
  if (/[\u0A80-\u0AFF]/.test(text)) return "gu";
  if (/[\u0A00-\u0A7F]/.test(text)) return "pa";
  if (/[\u0B00-\u0B7F]/.test(text)) return "or";
  if (/[\u0600-\u06FF]/.test(text)) return "ur";
  if (/[\u0900-\u097F]/.test(text)) {
    return MARATHI_DEVANAGARI_MARKERS.test(text) ? "mr" : "hi";
  }

  // Romanised / code-switched cues
  if (/\b(vanakkam|nandri|theriyuma|irukka|enakku|enga|enna|romba\s+kovam|sari\s+illa|udane\s+pannunga)\b/i.test(text)) {
    return "ta";
  }
  if (/\b(majha|majhe|majhya|tumcha|aahe|tisryanda|ajun\s+fix\s+nahi|khup\s+raag)\b/i.test(text)) {
    return "mr";
  }
  if (/\b(namaste|dhanyavaad|mera|kya\s+hai|theek|bahut\s+bura|pareshan|abhi\s+theek\s+karo)\b/i.test(text)) {
    return "hi";
  }
  if (/\b(namaskaram|ela\s+undi|cheppandi|naaku|moodosari|chala\s+kopam|inka\s+fix\s+kaledu)\b/i.test(text)) {
    return "te";
  }
  if (/\b(namaskara|hegiddira|nanna|moorane\s+bari|tumba\s+kopa|innu\s+sari\s+madilla)\b/i.test(text)) {
    return "kn";
  }
  if (/\b(moonnam\s+thavana|ithuvare\s+shariyayilla|valare\s+deshyam)\b/i.test(text)) {
    return "ml";
  }
  if (/\b(nomoshkar|dhonnobad|tritiyobar|ekhono\s+thik\s+hoyni|khub\s+raag)\b/i.test(text)) {
    return "bn";
  }
  if (/\b(kem\s+cho|aabhar)\b/i.test(text)) {
    return "gu";
  }
  if (/\b(sat\s+sri\s+akal|ki\s+haal)\b/i.test(text)) {
    return "pa";
  }
  if (/\b(adaab|assalam|meherbani)\b/i.test(text)) {
    return "ur";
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
