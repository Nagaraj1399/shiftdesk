import { isRetryableGeminiError } from "./agentRunner.ts";

export type TurnErrorCode = "MODEL_BUSY" | "CONFIG" | "INTERNAL";

export interface FriendlyErrorResponse {
  status: number;
  body: {
    error: string;
    code: TurnErrorCode;
    retryable: boolean;
  };
}

function extractRawText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const rec = err as { reason?: unknown; message?: unknown };
    if (typeof rec.reason === "string" && rec.reason.trim()) return rec.reason;
    if (typeof rec.message === "string" && rec.message.trim()) return rec.message;
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export function mapTurnErrorToHttpResponse(err: unknown): FriendlyErrorResponse {
  const raw = extractRawText(err);

  if (
    /GEMINI_API_KEY|GOOGLE_CLOUD_PROJECT|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED|credentials|Unexpected server response:\s*(401|403)\b/i.test(
      raw
    )
  ) {
    return {
      status: 503,
      body: {
        error: "AI service configuration is missing or invalid. Please check server credentials.",
        code: "CONFIG",
        retryable: false,
      },
    };
  }

  if (isRetryableGeminiError(err)) {
    return {
      status: 503,
      body: {
        error: "The AI model is busy right now. Please try again in a few seconds.",
        code: "MODEL_BUSY",
        retryable: true,
      },
    };
  }

  return {
    status: 500,
    body: {
      error: "Unable to process your request right now. Please try again.",
      code: "INTERNAL",
      retryable: true,
    },
  };
}
