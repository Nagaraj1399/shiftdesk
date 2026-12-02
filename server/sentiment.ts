import { franc } from "franc-min";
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
  {
    pattern: /(tercera\s+vez|troisi[èe]me\s+fois|dritte\s+mal|terceira\s+vez|ketiga\s+kalinya|المرة\s+الثالثة|3回目|第三次|третий\s+раз)/iu,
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
  {
    pattern: /\b(manager|supervisor|escalate|human\s+agent|senior\s+agent|specialist|complaint|legal|lawyer|gerente|jefe|encargado|agente\s+humano|persona\s+real|responsable|directeur|superviseur|agent\s+humain|conseiller\s+humain|vorgese?tzte[rn]?|filialleiter|menschliche[rn]?\s+mitarbeiter|atendente\s+humano|manajer|atasan|petugas\s+manusia)\b/i,
    weight: -0.55,
    label: "explicit_escalation_or_authority_request",
  },
  {
    pattern: /(మేనేజర్|సీనియర్\s+ఏజెంట్|సూపర్‌వైజర్|సూపర్వైజర్|స్పెషలిస్ట్|ಮ್ಯಾನೇಜರ್|ಸೂಪರ್‌ವೈಸರ್|ಸೂಪರ್ವೈಸರ್|ಸ್ಪೆಷಲಿಸ್ಟ್|മാനേജർ|സൂപ്പർവൈസർ|സ്പെഷ്യലിസ്റ്റ്|मॅनेजर|सुपरवायझर|वरिष्ठ\s+अधिकारी|ম্যানেজার|সুপারভাইজার|সিনিয়র\s+এজেন্ট|மேனேஜர்|मैनेजर|مدير|مشرف|مسؤول|موظف\s+بشري|شخص\s+حقيقي|マネージャー|上司|責任者|担当者|经理|主管|负责人|人工客服|真人|менеджер|руководитель|супервайзер|живой\s+оператор)/u,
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
  { pattern: /[\u0600-\u06FF]/, weight: 0, label: "arabic_script_detected" },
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

const URDU_MARKERS =
  /[\u0679\u0688\u0691\u06BA\u06C1\u06BE\u06D2\u06AF\u0686\u067E\u0698\u06A9]|(السلام\s+علیکم|بکنگ|اسٹیٹس|میری|حیثیت|مینیجر|مدد)/u;

const ISO639_3_TO_BCP47: Record<string, string> = {
  eng: "en",
  spa: "es",
  fra: "fr",
  deu: "de",
  por: "pt",
  ita: "it",
  ind: "id",
  zsm: "ms",
  sun: "id",
  nld: "nl",
  tur: "tr",
  vie: "vi",
  pol: "pl",
  swe: "sv",
  dan: "da",
  nob: "no",
  nno: "no",
  fin: "fi",
  rus: "ru",
  ukr: "uk",
  arb: "ar",
  pes: "fa",
  jpn: "ja",
  kor: "ko",
  cmn: "zh",
  tha: "th",
  tam: "ta",
  hin: "hi",
  mar: "mr",
  tel: "te",
  kan: "kn",
  mal: "ml",
  ben: "bn",
  guj: "gu",
  pan: "pa",
  ori: "or",
  urd: "ur",
  tgl: "tl",
  swa: "sw",
};

const ENGLISH_QUICK_WORDS =
  /\b(hi|hello|hey|ok|okay|yes|no|please|thanks|thank|check|booking|bookings|stock|inventory|status|what|where|when|why|how|can|could|would|help|still|broken|fixed|third|fourth|time|manager|supervisor|specialist|escalate|agent|call|calling|order|issue|account|need|right|now|broken|annoyed|frustrated|checking|available|my|the|is|are|for)\b/i;

export function detectLanguageFromText(text: string): string {
  const clean = text.trim();
  if (!clean) return "auto";

  // 1. Unicode script detection for all 11 Indian scripts + global scripts
  if (/[\u0B80-\u0BFF]/.test(clean)) return "ta";
  if (/[\u0C00-\u0C7F]/.test(clean)) return "te";
  if (/[\u0C80-\u0CFF]/.test(clean)) return "kn";
  if (/[\u0D00-\u0D7F]/.test(clean)) return "ml";
  if (/[\u0980-\u09FF]/.test(clean)) return "bn";
  if (/[\u0A80-\u0AFF]/.test(clean)) return "gu";
  if (/[\u0A00-\u0A7F]/.test(clean)) return "pa";
  if (/[\u0B00-\u0B7F]/.test(clean)) return "or";
  if (/[\u0900-\u097F]/.test(clean)) {
    return MARATHI_DEVANAGARI_MARKERS.test(clean) ? "mr" : "hi";
  }
  if (/[\u0600-\u06FF]/.test(clean)) {
    return URDU_MARKERS.test(clean) ? "ur" : "ar";
  }
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(clean)) return "ja";
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(clean)) return "ko";
  if (/[\u4E00-\u9FFF]/.test(clean)) return "zh";
  if (/[\u0400-\u04FF]/.test(clean)) return "ru";
  if (/[\u0E00-\u0E7F]/.test(clean)) return "th";
  if (/[\u0370-\u03FF]/.test(clean)) return "el";
  if (/[\u0590-\u05FF]/.test(clean)) return "he";

  // 2. Romanised Indian code-switching cues
  if (/\b(vanakkam|nandri|theriyuma|irukka|enakku|enga|enna|romba\s+kovam|sari\s+illa|udane\s+pannunga)\b/i.test(clean)) {
    return "ta";
  }
  if (/\b(majha|majhe|majhya|tumcha|aahe|tisryanda|ajun\s+fix\s+nahi|khup\s+raag)\b/i.test(clean)) {
    return "mr";
  }
  if (/\b(namaste|dhanyavaad|mera|kya\s+hai|theek|bahut\s+bura|pareshan|abhi\s+theek\s+karo)\b/i.test(clean)) {
    return "hi";
  }
  if (/\b(namaskaram|ela\s+undi|cheppandi|naaku|moodosari|chala\s+kopam|inka\s+fix\s+kaledu)\b/i.test(clean)) {
    return "te";
  }
  if (/\b(namaskara|hegiddira|nanna|moorane\s+bari|tumba\s+kopa|innu\s+sari\s+madilla)\b/i.test(clean)) {
    return "kn";
  }
  if (/\b(moonnam\s+thavana|ithuvare\s+shariyayilla|valare\s+deshyam)\b/i.test(clean)) {
    return "ml";
  }
  if (/\b(nomoshkar|dhonnobad|tritiyobar|ekhono\s+thik\s+hoyni|khub\s+raag)\b/i.test(clean)) {
    return "bn";
  }
  if (/\b(kem\s+cho|aabhar)\b/i.test(clean)) {
    return "gu";
  }
  if (/\b(sat\s+sri\s+akal|ki\s+haal)\b/i.test(clean)) {
    return "pa";
  }
  if (/\b(adaab|assalam|meherbani)\b/i.test(clean)) {
    return "ur";
  }

  // 3. Fast phrase cues for major world Latin languages
  if (/[¿¡ñ]|\b(hola|buenos\s+d[ií]as|gracias|reserva|cu[aá]l|necesito|gerente|por\s+favor|ayuda|tengo\s+un\s+problema)\b/i.test(clean)) {
    return "es";
  }
  if (/[àâçéèêëîïôùûüÿœæ]|\b(bonjour|merci|r[eé]servation|statut|quel\s+est|besoin|probl[eè]me|directeur|superviseur|s'il\s+vous\s+pla[iî]t)\b/i.test(clean)) {
    return "fr";
  }
  if (/[äöüß]|\b(hallo|guten\s+tag|danke|buchung|status\s+meiner|bitte|vorgese?tzte[rn]?)\b/i.test(clean)) {
    return "de";
  }
  if (/[ãõ]|\b(ol[aá]|obrigad[oa]|preciso\s+de|atendente|status\s+da\s+minha\s+reserva)\b/i.test(clean)) {
    return "pt";
  }
  if (/\b(halo|selamat|terima\s+kasih|pemesanan|bagaimana|manajer|tolong)\b/i.test(clean)) {
    return "id";
  }

  // 4. Lightweight trigram statistical detection (franc-min), stripping domain IDs so codes don't skew trigram score
  const withoutIds = clean.replace(/\b(?:BK|SKU|TK|TKT)-\d+\b/gi, "").trim();
  if (withoutIds.length >= 10) {
    const iso = franc(withoutIds, { minLength: 8 });
    if (iso && iso !== "und" && ISO639_3_TO_BCP47[iso]) {
      return ISO639_3_TO_BCP47[iso];
    }
  }

  // 5. Short English fallback before falling back to "auto"
  if (ENGLISH_QUICK_WORDS.test(clean)) {
    return "en";
  }

  return "auto";
}

export function findRepeatedEntityIds(callerText: string, ctx: ConversationContext): string[] {
  const idPattern = /\b(?:BK|SKU)-\d+\b/gi;
  const currentMatches = callerText.match(idPattern);
  if (!currentMatches || currentMatches.length === 0) {
    return [];
  }

  const currentUnique = new Set(currentMatches.map((id) => id.toUpperCase()));
  const priorCallerCounts = new Map<string, number>();
  for (const turn of ctx.turns) {
    if (turn.speaker !== "caller") continue;
    const matches = turn.text.match(idPattern);
    if (!matches) continue;
    const uniqueInTurn = new Set(matches.map((m) => m.toUpperCase()));
    for (const id of uniqueInTurn) {
      priorCallerCounts.set(id, (priorCallerCounts.get(id) ?? 0) + 1);
    }
  }

  const repeatedIds: string[] = [];
  for (const id of currentUnique) {
    const mentionsInPriorTurns = priorCallerCounts.get(id) ?? 0;
    const mentionsInCurrent = currentMatches.filter((m) => m.toUpperCase() === id).length;
    if (mentionsInPriorTurns + 1 >= 3 || mentionsInCurrent >= 3) {
      repeatedIds.push(id);
    }
  }
  return repeatedIds;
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

  const repeatedIds = findRepeatedEntityIds(callerText, ctx);
  const repeatIdEscalation = repeatedIds.length > 0;
  if (repeatIdEscalation) {
    delta -= 0.55;
    signals.push("repeat_id_complaint_3x");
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
    signals.includes("repeat_contact_frustration") ||
    repeatIdEscalation;

  let reason: string | null = null;
  if (clampedScore <= ctx.escalationThreshold || explicitEscalation || complexityEscalation) {
    const activeSignals = signals.filter((s) => !s.endsWith("_detected"));
    if (repeatIdEscalation) {
      reason = `Repeated issue 3+ times on ${repeatedIds.join(", ")} (${clampedScore.toFixed(2)})`;
    } else if (complexityEscalation) {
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
