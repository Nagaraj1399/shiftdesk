import { GoogleGenAI } from "@google/genai";

export type GeminiAuthMode = "vertex" | "api-key";

export function getTextModel(): string {
  return process.env.TEXT_MODEL?.trim() || "gemini-4-hydrogen";
}

export function getTextFallbackModel(): string {
  return process.env.TEXT_FALLBACK_MODEL?.trim() || "gemini-3.1-flash-lite";
}

export function getLiveModel(): string {
  return process.env.LIVE_MODEL?.trim() || "gemini-3.8-live";
}

export function getGeminiMode(): GeminiAuthMode {
  return process.env.GOOGLE_GENAI_USE_VERTEXAI === "true" ? "vertex" : "api-key";
}

export function isGeminiConfigured(): boolean {
  if (getGeminiMode() === "vertex") {
    return Boolean(
      process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
        process.env.GCLOUD_PROJECT?.trim()
    );
  }
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== "MY_GEMINI_API_KEY");
}

let cachedClient: GoogleGenAI | null = null;
let cachedCacheKey: string | null = null;

export function getGeminiClient(): GoogleGenAI {
  const mode = getGeminiMode();

  if (mode === "vertex") {
    const project = process.env.GOOGLE_CLOUD_PROJECT?.trim() || undefined;
    const location = process.env.GOOGLE_CLOUD_LOCATION?.trim() || "us-central1";
    const cacheKey = `vertex:${project ?? ""}:${location}`;

    if (!cachedClient || cachedCacheKey !== cacheKey) {
      cachedClient = new GoogleGenAI({
        vertexai: true,
        project,
        location,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
      cachedCacheKey = cacheKey;
    }
    return cachedClient;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error(
      "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in Settings > Secrets for AI Studio API-key mode, or set GOOGLE_GENAI_USE_VERTEXAI=true with GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION for Vertex AI mode."
    );
  }

  const apiVersion = process.env.GOOGLE_GENAI_API_VERSION?.trim() || "v1beta";
  const cacheKey = `api-key:${apiKey}:${apiVersion}`;
  if (!cachedClient || cachedCacheKey !== cacheKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      apiVersion,
      httpOptions: {
        apiVersion,
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedCacheKey = cacheKey;
  }
  return cachedClient;
}
