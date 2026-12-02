export interface LanguageMeta {
  code: string;
  nativeLabel: string;
  englishName: string;
  label: string;
}

const LANGUAGE_MAP: Record<string, LanguageMeta> = {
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
};

export function getLanguageMeta(code?: string | null): LanguageMeta {
  const normalized = (code || "en").trim().toLowerCase();
  return LANGUAGE_MAP[normalized] ?? LANGUAGE_MAP.en;
}
