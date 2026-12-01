import type { Content, FunctionCall, GenerateContentResponse } from "@google/genai";
import { getGeminiClient, getTextFallbackModel, getTextModel } from "./geminiClient.ts";

export interface ModelTurnInput {
  model: string;
  contents: Content[];
  systemInstruction: string;
  agentRole: "front" | "escalation";
  tools: Array<{ functionDeclarations: unknown[] }>;
}

export interface ModelTurnOutput {
  text?: string;
  functionCalls?: FunctionCall[];
  modelContent?: Content;
  totalTokens?: number;
}

export type GenerateTurnFn = (input: ModelTurnInput) => Promise<ModelTurnOutput>;

export const RETRY_BACKOFF_MS = [500, 1500, 3500] as const;
export const DEFAULT_MAX_ATTEMPTS = 3;

export function isRetryableGeminiError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    if (typeof err === "string") {
      return /\b(429|500|503)\b|UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(err);
    }
    return false;
  }

  const record = err as Record<string, unknown>;
  const retryableCodes = new Set([429, 500, 503]);
  const retryableStatuses = new Set(["UNAVAILABLE", "RESOURCE_EXHAUSTED"]);

  const candidates = [
    record.status,
    record.statusCode,
    record.code,
    (record.error as Record<string, unknown> | undefined)?.code,
    (record.error as Record<string, unknown> | undefined)?.status,
  ];

  for (const val of candidates) {
    if (typeof val === "number" && retryableCodes.has(val)) {
      return true;
    }
    if (typeof val === "string") {
      const upper = val.toUpperCase();
      if (retryableStatuses.has(upper) || upper === "429" || upper === "500" || upper === "503") {
        return true;
      }
    }
  }

  const message = typeof record.message === "string" ? record.message : "";
  if (message) {
    if (/\b(UNAVAILABLE|RESOURCE_EXHAUSTED)\b/.test(message)) {
      return true;
    }
    if (/"code"\s*:\s*(429|500|503)\b/.test(message)) {
      return true;
    }
    if (/\b(HTTP|status(?:\s+code)?)\s*[:=]?\s*(429|500|503)\b/i.test(message)) {
      return true;
    }
  }

  return false;
}

export interface RetryOptions {
  maxAttempts?: number;
  backoffMs?: readonly number[];
  jitterMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const backoffMs = options.backoffMs ?? RETRY_BACKOFF_MS;
  const jitterMs = options.jitterMs ?? 200;
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const shouldRetry = attempt < maxAttempts - 1 && isRetryableGeminiError(err);
      if (!shouldRetry) {
        throw err;
      }
      const baseDelay = backoffMs[Math.min(attempt, backoffMs.length - 1)] ?? 3500;
      const jitter = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
      await sleep(baseDelay + jitter);
    }
  }

  throw lastError;
}

export async function generateContentWithRetryAndFallback(
  input: ModelTurnInput,
  invokeGenerateContent: (model: string) => Promise<GenerateContentResponse>,
  retryOptions: RetryOptions = {}
): Promise<ModelTurnOutput> {
  const primaryModel = input.model || getTextModel();
  const fallbackModel = getTextFallbackModel();

  let response: GenerateContentResponse;
  try {
    response = await withRetry(() => invokeGenerateContent(primaryModel), retryOptions);
  } catch (err) {
    if (
      isRetryableGeminiError(err) &&
      fallbackModel &&
      fallbackModel !== primaryModel
    ) {
      response = await invokeGenerateContent(fallbackModel);
    } else {
      throw err;
    }
  }

  return {
    text: response.text,
    functionCalls: response.functionCalls,
    modelContent: response.candidates?.[0]?.content,
    totalTokens: response.usageMetadata?.totalTokenCount ?? 0,
  };
}

export const defaultGeminiGenerateTurn: GenerateTurnFn = async (input) => {
  const ai = getGeminiClient();
  return generateContentWithRetryAndFallback(input, (model) =>
    ai.models.generateContent({
      model,
      contents: input.contents,
      config: {
        systemInstruction: input.systemInstruction,
        tools: input.tools as never,
      },
    })
  );
};
