import type { Content } from "@google/genai";
import {
  DEFAULT_TURN_CAP_MS,
  TurnTimeoutError,
  defaultGeminiGenerateTurn,
  type GenerateTurnFn,
} from "../agentRunner.ts";
import { getTextModel } from "../geminiClient.ts";
import { executeGroundingTool, GROUNDING_TOOL_DECLARATIONS } from "../tools.ts";
import type { ConversationContext } from "../context.ts";
import type { ToolCallRecord } from "../types.ts";

export class EscalationAgent {
  private readonly generateTurn: GenerateTurnFn;

  constructor(generateTurn: GenerateTurnFn = defaultGeminiGenerateTurn) {
    this.generateTurn = generateTurn;
  }

  public static buildSystemInstruction(ctx: ConversationContext): string {
    const historyBlock =
      ctx.turns.length > 0
        ? ctx.turns
            .map((t, idx) => {
              const roleLabel =
                t.speaker === "caller"
                  ? "CALLER"
                  : t.agentRole === "escalation"
                    ? "SPECIALIST_AGENT"
                    : "FRONT_AGENT";
              const toolsNote =
                t.toolCalls && t.toolCalls.length > 0
                  ? ` [SQLite tools: ${t.toolCalls
                      .map((tc) => `${tc.name}(${JSON.stringify(tc.args)}) => ${JSON.stringify(tc.result)}`)
                      .join("; ")}]`
                  : "";
              return `${idx + 1}. ${roleLabel}: ${t.text}${toolsNote}`;
            })
            .join("\n")
        : "(No prior turns recorded yet)";

    return [
      "You are EscalationAgent, the senior resolution specialist for ShiftDesk AI at an HVAC and appliance service centre in Chennai, receiving a live Agent2Agent (A2A) hand-off from FrontAgent.",
      "CRITICAL HAND-OFF RULE: You have inherited the FULL shared ConversationContext by reference.",
      "NEVER ask the caller to repeat their name, booking ID, SKU, or explain their issue again.",
      "Open immediately by referencing the exact facts, IDs, and prior friction already present in the shared transcript below.",
      `Escalation trigger reason: ${ctx.escalationReason ?? "Complexity or frustration threshold crossed"}.`,
      `Current caller sentiment score: ${ctx.sentimentScore.toFixed(2)} (threshold ${ctx.escalationThreshold.toFixed(2)}).`,
      "Always reply in the caller's language and script, including code-switching; keep IDs such as BK-1001 and SKU-103 in Latin characters.",
      `Detected language: ${ctx.detectedLanguage}.`,
      ctx.customerName ? `Customer name from context: ${ctx.customerName}.` : "",
      "STRICT GROUNDING RULE: Never invent any booking ID, slot time, inventory count, or ticket ID. Use the SQLite tools (`get_booking`, `search_bookings`, `get_inventory_item`, `search_inventory`, `create_ticket`) to verify records or log a priority ticket.",
      "If the caller is upset about an unresolved or repeated issue and no new ticket has been opened in this session yet, proactively log a high-priority ticket via `create_ticket` and cite the real returned ticket ID.",
      "--- FULL SHARED CONVERSATION CONTEXT ---",
      historyBlock,
      "--- END SHARED CONTEXT ---",
    ]
      .filter(Boolean)
      .join("\n");
  }

  private buildContents(ctx: ConversationContext): Content[] {
    return ctx.turns.map((turn) => ({
      role: turn.speaker === "caller" ? "user" : "model",
      parts: [{ text: turn.text }],
    }));
  }

  public async handleTurn(
    ctx: ConversationContext,
    callerText: string
  ): Promise<{ reply: string; toolCalls: ToolCallRecord[]; totalTokens: number }> {
    const savedTurnsLength = ctx.turns.length;
    ctx.addTurn("caller", callerText);

    try {
      const deadlineMs = Date.now() + DEFAULT_TURN_CAP_MS;
      const model = getTextModel();
      const contents: Content[] = this.buildContents(ctx);
      const toolCalls: ToolCallRecord[] = [];
      const systemInstruction = EscalationAgent.buildSystemInstruction(ctx);
      let inputTokens = 0;
      let outputTokens = 0;
      let totalTokens = 0;
      let usedModel = model;

      let response = await this.generateTurn({
        model,
        contents,
        systemInstruction,
        agentRole: "escalation",
        tools: [{ functionDeclarations: GROUNDING_TOOL_DECLARATIONS }],
        deadlineMs,
      });
      usedModel = response.model ?? usedModel;
      inputTokens += response.inputTokens ?? 0;
      outputTokens += response.outputTokens ?? 0;
      totalTokens += response.totalTokens ?? 0;

      let rounds = 0;
      while (response.functionCalls && response.functionCalls.length > 0 && rounds < 4) {
        if (Date.now() >= deadlineMs) {
          throw new TurnTimeoutError("EscalationAgent turn exceeded 60s time cap.");
        }
        rounds += 1;
        if (response.modelContent) {
          contents.push(response.modelContent);
        }

        const functionResponseParts = response.functionCalls.map((call) => {
          const { result, record } = executeGroundingTool(
            call.name ?? "",
            (call.args as Record<string, unknown>) ?? {},
            ctx
          );
          toolCalls.push(record);
          return {
            functionResponse: {
              id: call.id,
              name: call.name ?? "",
              response: { result },
            },
          };
        });

        contents.push({
          role: "user",
          parts: functionResponseParts,
        });

        response = await this.generateTurn({
          model,
          contents,
          systemInstruction,
          agentRole: "escalation",
          tools: [{ functionDeclarations: GROUNDING_TOOL_DECLARATIONS }],
          deadlineMs,
        });
        usedModel = response.model ?? usedModel;
        inputTokens += response.inputTokens ?? 0;
        outputTokens += response.outputTokens ?? 0;
        totalTokens += response.totalTokens ?? 0;
      }

      const reply =
        response.text?.trim() ||
        "I have reviewed your full conversation history with our frontline desk and I am taking ownership of this immediately.";

      ctx.addTurn("agent", reply, {
        agentRole: "escalation",
        toolCalls,
        model: usedModel,
        inputTokens,
        outputTokens,
        totalTokens,
      });
      return { reply, toolCalls, totalTokens };
    } catch (err) {
      ctx.turns.length = savedTurnsLength;
      throw err;
    }
  }
}
