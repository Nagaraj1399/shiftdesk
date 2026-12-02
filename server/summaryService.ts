import type express from "express";
import { getOrCreateContext, type ConversationContext } from "./context.ts";
import type { CallSummary } from "./types.ts";
import { getGeminiClient, getTextFallbackModel, getTextModel } from "./geminiClient.ts";
import { DEFAULT_ATTEMPT_TIMEOUT_MS, withRetry } from "./agentRunner.ts";
import { mapTurnErrorToHttpResponse } from "./errorMapper.ts";

export interface SummaryModelOutput {
  issue?: string;
  ids?: string[];
  actionsTaken?: string[];
  escalationReason?: string | null;
  nextStep?: string;
  summaryLocalized?: string;
  summaryEnglish?: string;
}

export type SummaryGeneratorFn = (prompt: string) => Promise<SummaryModelOutput>;
export type TranslateGeneratorFn = (prompt: string) => Promise<string>;

export function extractSessionIds(ctx: ConversationContext): string[] {
  const found = new Set<string>();
  const idPattern = /\b(?:BK|SKU|TK|TKT)-\d+\b/gi;
  for (const turn of ctx.turns) {
    const textMatches = turn.text.match(idPattern);
    if (textMatches) {
      for (const m of textMatches) found.add(m.toUpperCase());
    }
    if (turn.toolCalls) {
      for (const tc of turn.toolCalls) {
        const argMatches = JSON.stringify(tc.args).match(idPattern);
        if (argMatches) {
          for (const m of argMatches) found.add(m.toUpperCase());
        }
        const resMatches = JSON.stringify(tc.result).match(idPattern);
        if (resMatches) {
          for (const m of resMatches) found.add(m.toUpperCase());
        }
      }
    }
  }
  return Array.from(found);
}

const defaultSummaryGenerator: SummaryGeneratorFn = async (prompt) => {
  const ai = getGeminiClient();
  const model = getTextModel();
  const fallbackModel = getTextFallbackModel();

  const invoke = (targetModel: string, signal?: AbortSignal) =>
    ai.models.generateContent({
      model: targetModel,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        ...(signal ? { abortSignal: signal } : {}),
      },
    });

  let resp;
  try {
    resp = await withRetry((signal) => invoke(model, signal), {
      attemptTimeoutMs: DEFAULT_ATTEMPT_TIMEOUT_MS,
      maxAttempts: 2,
    });
  } catch {
    if (fallbackModel && fallbackModel !== model) {
      resp = await invoke(fallbackModel);
    } else {
      throw new Error("Summary model request failed");
    }
  }

  const rawText = (resp.text ?? "").trim();
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned) as SummaryModelOutput;
};

const defaultTranslateGenerator: TranslateGeneratorFn = async (prompt) => {
  const ai = getGeminiClient();
  // Prefer the fast primary text model for non-blocking caption subtitles
  const primary = getTextModel();
  const resp = await withRetry(
    (signal) =>
      ai.models.generateContent({
        model: primary,
        contents: prompt,
        config: {
          ...(signal ? { abortSignal: signal } : {}),
        },
      }),
    {
      attemptTimeoutMs: 15_000,
      maxAttempts: 2,
    }
  );
  return (resp.text ?? "").trim();
};

export async function generateCallSummary(
  ctx: ConversationContext,
  generator: SummaryGeneratorFn = defaultSummaryGenerator
): Promise<CallSummary> {
  const ids = extractSessionIds(ctx);
  const actionsFromTools = ctx.turns.flatMap((t) =>
    (t.toolCalls ?? []).map((tc) => `${tc.name}(${JSON.stringify(tc.args)})`)
  );

  const transcript = ctx.turns
    .map((t, idx) => {
      const role =
        t.speaker === "caller"
          ? "CALLER"
          : t.agentRole === "escalation"
            ? "SPECIALIST"
            : "FRONTAGENT";
      return `${idx + 1}. ${role}: ${t.text}`;
    })
    .join("\n");

  const prompt = [
    "Generate a concise post-call operations summary in JSON for a ShiftDesk AI voice call.",
    `Caller language code: ${ctx.detectedLanguage}`,
    `Customer: ${ctx.customerName ?? "Unidentified"}`,
    `Escalated: ${ctx.escalated ? "Yes" : "No"}`,
    ctx.escalationReason ? `Escalation reason: ${ctx.escalationReason}` : "",
    `Referenced IDs: ${ids.join(", ") || "none"}`,
    `Tool actions executed: ${actionsFromTools.join("; ") || "none"}`,
    "Transcript:",
    transcript,
    "",
    "Return JSON matching this exact schema:",
    JSON.stringify({
      issue: "Short 1-sentence caller issue in English",
      ids: ["BK-1001"],
      actionsTaken: ["Checked booking BK-1001"],
      escalationReason: "null or short string",
      nextStep: "Concrete next operational step",
      summaryLocalized:
        "2 concise sentences summarizing the call in the caller's language (" +
        ctx.detectedLanguage +
        "; use English if language is en or auto)",
      summaryEnglish: "2 concise sentences summarizing the call in English",
    }),
  ]
    .filter(Boolean)
    .join("\n");

  const parsed = await generator(prompt);
  const resolvedIds =
    Array.isArray(parsed.ids) && parsed.ids.length > 0
      ? parsed.ids.map((v) => String(v))
      : ids;
  const resolvedActions =
    Array.isArray(parsed.actionsTaken) && parsed.actionsTaken.length > 0
      ? parsed.actionsTaken.map((v) => String(v))
      : actionsFromTools.length > 0
        ? actionsFromTools
        : ["Reviewed caller inquiry"];

  const englishFallback =
    parsed.summaryEnglish?.trim() ||
    `${parsed.issue?.trim() || "Handled customer service inquiry."} ${parsed.nextStep?.trim() || ""}`.trim();

  return {
    sessionId: ctx.sessionId,
    issue: parsed.issue?.trim() || "Customer support inquiry",
    ids: resolvedIds,
    actionsTaken: resolvedActions,
    escalationReason:
      typeof parsed.escalationReason === "string" &&
      parsed.escalationReason.trim().length > 0 &&
      parsed.escalationReason.trim().toLowerCase() !== "null"
        ? parsed.escalationReason.trim()
        : ctx.escalationReason,
    nextStep:
      parsed.nextStep?.trim() ||
      (ctx.escalated
        ? "Senior specialist follow-up scheduled without caller repetition."
        : "No further action required."),
    callerLanguage: ctx.detectedLanguage,
    summaryLocalized: parsed.summaryLocalized?.trim() || englishFallback,
    summaryEnglish: englishFallback,
    generatedAt: new Date().toISOString(),
  };
}

export async function translateToEnglish(
  text: string,
  sourceLanguage?: string,
  generator: TranslateGeneratorFn = defaultTranslateGenerator
): Promise<string> {
  const clean = text.trim();
  if (!clean) return "";

  const prompt = [
    "Translate this customer support message into natural, concise English.",
    sourceLanguage && sourceLanguage !== "auto"
      ? `Source language hint: ${sourceLanguage}.`
      : "",
    "Preserve booking/SKU/ticket IDs (e.g., BK-1001, SKU-103, TK-2023) verbatim.",
    "Return ONLY the English translation with no quotes or explanation.",
    "",
    clean,
  ]
    .filter(Boolean)
    .join("\n");

  return generator(prompt);
}

export function registerSessionSummaryAndTranslateRoutes(
  app: express.Express,
  deps: {
    summaryGenerator?: SummaryGeneratorFn;
    translateGenerator?: TranslateGeneratorFn;
  } = {}
) {
  app.post("/api/session/:sessionId/summary", async (req, res) => {
    const sessionId =
      req.params.sessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "default";
    const ctx = getOrCreateContext(sessionId);
    if (ctx.turns.length === 0) {
      res.status(400).json({
        error: "No conversation turns recorded for this session yet.",
        code: "INTERNAL",
        retryable: false,
      });
      return;
    }

    try {
      const summary = await generateCallSummary(ctx, deps.summaryGenerator);
      res.json(summary);
    } catch (err) {
      console.error("[/api/session/summary] Error generating call summary:", err);
      const mapped = mapTurnErrorToHttpResponse(err);
      res.status(mapped.status).json(mapped.body);
    }
  });

  app.post("/api/translate", async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const sourceLanguage =
      typeof req.body?.sourceLanguage === "string" ? req.body.sourceLanguage : undefined;
    if (!text) {
      res.status(400).json({ error: "text is required", code: "INTERNAL", retryable: false });
      return;
    }

    try {
      const translation = await translateToEnglish(
        text,
        sourceLanguage,
        deps.translateGenerator
      );
      res.json({ translation });
    } catch (err) {
      console.error("[/api/translate] Error translating caption:", err);
      const mapped = mapTurnErrorToHttpResponse(err);
      res.status(mapped.status).json(mapped.body);
    }
  });
}
