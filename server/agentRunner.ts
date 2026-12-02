import type { Content, FunctionCall, GenerateContentResponse } from "@google/genai";
import { getGeminiClient, getTextFallbackModel, getTextModel } from "./geminiClient.ts";

export interface ModelTurnInput {
  model: string;
  contents: Content[];
  systemInstruction: string;
  agentRole: "front" | "escalation";
  tools: Array<{ functionDeclarations: unknown[] }>;
  deadlineMs?: number;
}

export interface ModelTurnOutput {
  text?: string;
  functionCalls?: FunctionCall[];
  modelContent?: Content;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export type GenerateTurnFn = (input: ModelTurnInput) => Promise<ModelTurnOutput>;

export const RETRY_BACKOFF_MS = [500, 1500, 3500] as const;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 30_000;
export const DEFAULT_TURN_CAP_MS = 60_000;

export class TurnTimeoutError extends Error {
  public readonly status = 503;
  public readonly code = "MODEL_BUSY";

  constructor(message = "Gemini model request timed out.") {
    super(message);
    this.name = "TurnTimeoutError";
  }
}

export function isRetryableGeminiError(err: unknown): boolean {
  if (err instanceof TurnTimeoutError) {
    return true;
  }

  if (!err || typeof err !== "object") {
    if (typeof err === "string") {
      return /\b(429|500|503)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|TIMEOUT|TIMED OUT|ABORTED/i.test(
        err
      );
    }
    return false;
  }

  const record = err as Record<string, unknown>;
  if (record.name === "AbortError" || record.name === "TimeoutError" || record.name === "TurnTimeoutError") {
    return true;
  }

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
      if (
        retryableStatuses.has(upper) ||
        upper === "429" ||
        upper === "500" ||
        upper === "503" ||
        upper === "ETIMEDOUT" ||
        upper === "ABORT_ERR"
      ) {
        return true;
      }
    }
  }

  const message = typeof record.message === "string" ? record.message : "";
  if (message) {
    if (/\b(UNAVAILABLE|RESOURCE_EXHAUSTED)\b/.test(message)) {
      return true;
    }
    if (/timed?\s*out|timeout|aborted/i.test(message)) {
      return true;
    }
    if (/"code"\s*:\s*(429|500|503)\b/.test(message)) {
      return true;
    }
    if (/\b(HTTP|status(?:\s+code)?)\s*[:=]?\s*(429|500|503)\b/i.test(message)) {
      return true;
    }
    if (/Unexpected server response:\s*(429|500|503)\b/i.test(message)) {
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
  attemptTimeoutMs?: number;
  turnCapMs?: number;
  deadlineMs?: number;
  now?: () => number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function runWithAttemptTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  if (timeoutMs <= 0) {
    throw new TurnTimeoutError(`${label} exceeded turn time budget.`);
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TurnTimeoutError(`${label} timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

export async function withRetry<T>(
  fn: (signal?: AbortSignal) => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const backoffMs = options.backoffMs ?? RETRY_BACKOFF_MS;
  const jitterMs = options.jitterMs ?? 200;
  const sleep = options.sleep ?? defaultSleep;
  const attemptTimeoutMs = options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const turnCapMs = options.turnCapMs ?? DEFAULT_TURN_CAP_MS;
  const now = options.now ?? Date.now;
  const deadline = options.deadlineMs ?? now() + turnCapMs;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const remainingBeforeAttempt = deadline - now();
    if (remainingBeforeAttempt <= 0) {
      throw lastError ?? new TurnTimeoutError("Turn exceeded 45s time cap.");
    }

    const effectiveTimeout = Math.max(1, Math.min(attemptTimeoutMs, remainingBeforeAttempt));
    try {
      return await runWithAttemptTimeout(
        (signal) => fn(signal),
        effectiveTimeout,
        `Attempt ${attempt + 1}`
      );
    } catch (err) {
      lastError = err;
      const shouldRetry = attempt < maxAttempts - 1 && isRetryableGeminiError(err);
      if (!shouldRetry) {
        throw err;
      }

      const baseDelay = backoffMs[Math.min(attempt, backoffMs.length - 1)] ?? 3500;
      const jitter = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
      const waitMs = baseDelay + jitter;
      const remainingAfterAttempt = deadline - now();
      if (remainingAfterAttempt <= waitMs) {
        throw err;
      }
      await sleep(waitMs);
    }
  }

  throw lastError;
}

export async function generateContentWithRetryAndFallback(
  input: ModelTurnInput,
  invokeGenerateContent: (model: string, signal?: AbortSignal) => Promise<GenerateContentResponse>,
  retryOptions: RetryOptions = {}
): Promise<ModelTurnOutput> {
  const primaryModel = input.model || getTextModel();
  const fallbackModel = getTextFallbackModel();
  const now = retryOptions.now ?? Date.now;
  const turnCapMs = retryOptions.turnCapMs ?? DEFAULT_TURN_CAP_MS;
  const attemptTimeoutMs = retryOptions.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const deadlineMs = retryOptions.deadlineMs ?? input.deadlineMs ?? now() + turnCapMs;

  let response: GenerateContentResponse;
  let usedModel = primaryModel;
  try {
    response = await withRetry((signal) => invokeGenerateContent(primaryModel, signal), {
      ...retryOptions,
      deadlineMs,
      attemptTimeoutMs,
      turnCapMs,
      now,
    });
  } catch (err) {
    const remainingMs = deadlineMs - now();
    if (
      remainingMs > 0 &&
      isRetryableGeminiError(err) &&
      fallbackModel &&
      fallbackModel !== primaryModel
    ) {
      usedModel = fallbackModel;
      const fallbackTimeout = Math.max(1, Math.min(attemptTimeoutMs, remainingMs));
      response = await runWithAttemptTimeout(
        (signal) => invokeGenerateContent(fallbackModel, signal),
        fallbackTimeout,
        `Fallback model ${fallbackModel}`
      );
    } else {
      throw err;
    }
  }

  const inputTokens = response.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
  const totalTokens = response.usageMetadata?.totalTokenCount ?? inputTokens + outputTokens;

  return {
    text: response.text,
    functionCalls: response.functionCalls,
    modelContent: response.candidates?.[0]?.content,
    model: usedModel,
    inputTokens,
    outputTokens,
    totalTokens,
  };
}

export const defaultGeminiGenerateTurn: GenerateTurnFn = async (input) => {
  const ai = getGeminiClient();
  return generateContentWithRetryAndFallback(input, (model, signal) =>
    ai.models.generateContent({
      model,
      contents: input.contents,
      config: {
        systemInstruction: input.systemInstruction,
        tools: input.tools as never,
        ...(signal ? { abortSignal: signal } : {}),
      },
    })
  );
};

