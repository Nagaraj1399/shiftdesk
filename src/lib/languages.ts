export interface LanguageMeta {
  code: string;
  nativeLabel: string;
  englishName: string;
  label: string;
}

const LANGUAGE_MAP: Record<string, LanguageMeta> = {
  auto: { code: "auto", nativeLabel: "Auto", englishName: "Auto", label: "Auto" },
  en: { code: "en", nativeLabel: "English", englishName: "English", label: "English (en)" },
  ta: { code: "ta", nativeLabel: "தமிழ்", englishName: "Tamil", label: "Tamil (ta)" },
  hi: { code: "hi", nativeLabel: "हिंदी", englishName: "Hindi", label: "Hindi (hi)" },
  te: { code: "te", nativeLabel: "తెలుగు", englishName: "Telugu", label: "Telugu (te)" },
  kn: { code: "kn", nativeLabel: "ಕನ್ನಡ", englishName: "Kannada", label: "Kannada (kn)" },
  ml: { code: "ml", nativeLabel: "മലയാളം", englishName: "Malayalam", label: "Malayalam (ml)" },
  mr: { code: "mr", nativeLabel: "मराठी", englishName: "Marathi", label: "Marathi (mr)" },
  bn: { code: "bn", nativeLabel: "বাংলা", englishName: "Bengali", label: "Bengali (bn)" },
  gu: { code: "gu", nativeLabel: "ગુજરાતી", englishName: "Gujarati", label: "Gujarati (gu)" },
  pa: { code: "pa", nativeLabel: "ਪੰਜਾਬੀ", englishName: "Punjabi", label: "Punjabi (pa)" },
  or: { code: "or", nativeLabel: "ଓଡ଼ିଆ", englishName: "Odia", label: "Odia (or)" },
  ur: { code: "ur", nativeLabel: "اردو", englishName: "Urdu", label: "Urdu (ur)" },
  es: { code: "es", nativeLabel: "Español", englishName: "Spanish", label: "Spanish (es)" },
  fr: { code: "fr", nativeLabel: "Français", englishName: "French", label: "French (fr)" },
  de: { code: "de", nativeLabel: "Deutsch", englishName: "German", label: "German (de)" },
  pt: { code: "pt", nativeLabel: "Português", englishName: "Portuguese", label: "Portuguese (pt)" },
  it: { code: "it", nativeLabel: "Italiano", englishName: "Italian", label: "Italian (it)" },
  ar: { code: "ar", nativeLabel: "العربية", englishName: "Arabic", label: "Arabic (ar)" },
  ja: { code: "ja", nativeLabel: "日本語", englishName: "Japanese", label: "Japanese (ja)" },
  ko: { code: "ko", nativeLabel: "한국어", englishName: "Korean", label: "Korean (ko)" },
  zh: { code: "zh", nativeLabel: "中文", englishName: "Chinese", label: "Chinese (zh)" },
  ru: { code: "ru", nativeLabel: "Русский", englishName: "Russian", label: "Russian (ru)" },
  id: { code: "id", nativeLabel: "Bahasa Indonesia", englishName: "Indonesian", label: "Indonesian (id)" },
  ms: { code: "ms", nativeLabel: "Bahasa Melayu", englishName: "Malay", label: "Malay (ms)" },
  th: { code: "th", nativeLabel: "ไทย", englishName: "Thai", label: "Thai (th)" },
  vi: { code: "vi", nativeLabel: "Tiếng Việt", englishName: "Vietnamese", label: "Vietnamese (vi)" },
  nl: { code: "nl", nativeLabel: "Nederlands", englishName: "Dutch", label: "Dutch (nl)" },
  tr: { code: "tr", nativeLabel: "Türkçe", englishName: "Turkish", label: "Turkish (tr)" },
  pl: { code: "pl", nativeLabel: "Polski", englishName: "Polish", label: "Polish (pl)" },
  uk: { code: "uk", nativeLabel: "Українська", englishName: "Ukrainian", label: "Ukrainian (uk)" },
  he: { code: "he", nativeLabel: "עברית", englishName: "Hebrew", label: "Hebrew (he)" },
  el: { code: "el", nativeLabel: "Ελληνικά", englishName: "Greek", label: "Greek (el)" },
  fa: { code: "fa", nativeLabel: "فارسی", englishName: "Persian", label: "Persian (fa)" },
  sv: { code: "sv", nativeLabel: "Svenska", englishName: "Swedish", label: "Swedish (sv)" },
  da: { code: "da", nativeLabel: "Dansk", englishName: "Danish", label: "Danish (da)" },
  no: { code: "no", nativeLabel: "Norsk", englishName: "Norwegian", label: "Norwegian (no)" },
  fi: { code: "fi", nativeLabel: "Suomi", englishName: "Finnish", label: "Finnish (fi)" },
  sw: { code: "sw", nativeLabel: "Kiswahili", englishName: "Swahili", label: "Swahili (sw)" },
  tl: { code: "tl", nativeLabel: "Tagalog", englishName: "Tagalog", label: "Tagalog (tl)" },
};

export const ORBIT_LANGUAGES: LanguageMeta[] = [
  LANGUAGE_MAP.en,
  LANGUAGE_MAP.ta,
  LANGUAGE_MAP.te,
  LANGUAGE_MAP.hi,
  LANGUAGE_MAP.kn,
  LANGUAGE_MAP.ml,
  LANGUAGE_MAP.bn,
  LANGUAGE_MAP.es,
  LANGUAGE_MAP.fr,
  LANGUAGE_MAP.ar,
  LANGUAGE_MAP.ja,
];

export const LANGUAGE_COVERAGE_CLAIM =
  "All languages supported by Gemini Live, with 11 Indian languages fully supported";

export function getLanguageMeta(code?: string | null): LanguageMeta {
  const normalized = (code || "en").trim().toLowerCase();
  if (!normalized || normalized === "auto") {
    return LANGUAGE_MAP.auto;
  }
  if (LANGUAGE_MAP[normalized]) {
    return LANGUAGE_MAP[normalized];
  }
  return {
    code: normalized,
    nativeLabel: `Auto · ${normalized}`,
    englishName: normalized.toUpperCase(),
    label: `Auto · ${normalized}`,
  };
}
