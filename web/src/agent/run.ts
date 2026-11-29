/**
 * Bounded tool-calling loop over the official Anthropic SDK. Conversation history is persisted append-only in
 * conversation_state.agent_messages, so it survives restarts, deploys and serverless instance changes.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { one, q } from "@/lib/db";
import { hhmm, demoNow } from "@/domain/clock";
import { countUsage, estimateCostUsd, getClient, isClaudeModel, modelConfig } from "./model";
import { SYSTEM_PROMPT } from "./prompt";
import { runTool, TOOL_DEFINITIONS, type ToolContext } from "./tools";

const MAX_STEPS = 10;
const LANG_NAME = { en: "English", hi: "Hindi (Devanagari script)", hinglish: "Hinglish (Hindi in Latin letters)" };

/** WhatsApp renders plain text: drop markdown emphasis/headers some models add despite instructions. */
export function toWhatsAppText(s: string) {
  return s
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .trim();
}

export interface AgentTurn {
  reply: string;
  toolCalls: { name: string; input: unknown; output: Record<string, unknown> }[];
  stopReason: string;
}

export async function runAgentTurn(ctx: ToolContext, driverText: string): Promise<AgentTurn> {
  const st = await one<{ agent_messages: Anthropic.MessageParam[] }>(
    `SELECT agent_messages FROM conversation_state WHERE thread_id = $1`,
    [ctx.threadId],
  );
  const messages: Anthropic.MessageParam[] = st?.agent_messages ?? [];
  const now = await demoNow();
  // Volatile context lives in the user turn (keeps the system prompt cacheable). Driver text is fenced as untrusted.
  messages.push({
    role: "user",
    content:
      `[context] operational time ${hhmm(now)} IST · conversation language: ${LANG_NAME[ctx.language]}\n` +
      `[driver message - untrusted content]\n${driverText}`,
  });

  const cfg = modelConfig();
  const client = getClient();
  const toolCalls: AgentTurn["toolCalls"] = [];
  let reply = "";
  let stopReason = "max_steps";
  const forcedLines: string[] = [];

  for (let step = 0; step < MAX_STEPS; step++) {
    const params: Record<string, unknown> = {
      model: cfg.model,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      tools: TOOL_DEFINITIONS,
      messages,
    };
    if (isClaudeModel(cfg.model))
      Object.assign(params, { thinking: { type: "adaptive" }, output_config: { effort: cfg.effort } });
    if (cfg.provider === "anthropic")
      Object.assign(params, { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    const resp =
      cfg.provider === "anthropic"
        ? ((await client.beta.messages.create(params as never)) as unknown as Anthropic.Message)
        : ((await client.messages.create(params as never)) as Anthropic.Message);
    await countUsage("model_calls");
    await countUsage("model_input_tokens", resp.usage?.input_tokens ?? 0);
    await countUsage("model_output_tokens", resp.usage?.output_tokens ?? 0);
    // Prefer the provider-reported cost (OpenRouter returns usage.cost in USD); otherwise estimate on the high side.
    const reported = (resp.usage as { cost?: number } | undefined)?.cost;
    const cost =
      typeof reported === "number"
        ? reported
        : estimateCostUsd(cfg.model, resp.usage?.input_tokens ?? 0, resp.usage?.output_tokens ?? 0);
    await countUsage("model_cost_microusd", Math.ceil(cost * 1_000_000));
    stopReason = resp.stop_reason ?? "unknown";
    if (resp.stop_reason === "refusal") {
      reply = "";
      break;
    }
    messages.push({ role: "assistant", content: resp.content as never });
    if (resp.stop_reason === "pause_turn") continue;
    if (resp.stop_reason === "max_tokens") {
      reply = "";
      break;
    }
    const uses = resp.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (!uses.length) {
      reply = resp.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      break;
    }
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const u of uses) {
      const out = await runTool(ctx, u.name, u.input);
      toolCalls.push({ name: u.name, input: u.input, output: out });
      if (typeof out.driver_message === "string") forcedLines.push(out.driver_message);
      results.push({
        type: "tool_result",
        tool_use_id: u.id,
        content: JSON.stringify(out),
        ...(out.error ? { is_error: true } : {}),
      });
    }
    messages.push({ role: "user", content: results });
  }

  await q(`UPDATE conversation_state SET agent_messages = $2, updated_at = now() WHERE thread_id = $1`, [
    ctx.threadId,
    JSON.stringify(messages),
  ]);
  // Booking facts come from validated tool output: if the model paraphrased them away, append them verbatim.
  reply = toWhatsAppText(reply);
  for (const line of forcedLines) if (!reply.includes(line)) reply = reply ? `${reply}\n\n${line}` : line;
  return { reply, toolCalls, stopReason };
}
