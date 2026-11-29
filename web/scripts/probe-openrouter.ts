/**
 * Probe OpenRouter models through the Anthropic Messages-compatible endpoint with one tiny tool-calling request.
 *   npx tsx --env-file=.env.local scripts/probe-openrouter.ts google/gemma-4-31b-it:free anthropic/claude-haiku-5.5
 */
import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({
  apiKey: null,
  authToken: process.env.OPENROUTER_API_KEY,
  baseURL: "https://openrouter.ai/api",
  timeout: 60_000,
  maxRetries: 0,
});
const tools = [
  {
    name: "findFeasibleSlotOptions",
    description: "Find dock slots for a shipment.",
    input_schema: {
      type: "object" as const,
      properties: { shipment_id: { type: "string" }, earliest_time: { type: ["string", "null"] } },
      required: ["shipment_id", "earliest_time"],
      additionalProperties: false,
    },
  },
];

async function probe(model: string) {
  const t0 = Date.now();
  try {
    const params: Record<string, unknown> = {
      model,
      max_tokens: 300,
      tools,
      system: "You are a dispatcher assistant. Use tools when needed. Driver's shipment is SHP1006.",
      messages: [{ role: "user", content: "मैं 11:20 तक पहुँचूँगा, 12 बजे के बाद कोई स्लॉट?" }],
    };
    if (model.startsWith("anthropic/"))
      Object.assign(params, { thinking: { type: "adaptive" }, output_config: { effort: "low" } });
    const r = (await client.messages.create(params as never)) as Anthropic.Message & { usage: { cost?: number } };
    const tool = r.content.find((b) => b.type === "tool_use") as Anthropic.ToolUseBlock | undefined;
    console.log(
      `${model}: stop=${r.stop_reason} tool=${tool ? `${tool.name}(${JSON.stringify(tool.input)})` : "none"} cost=${r.usage?.cost ?? "n/a"} in=${r.usage?.input_tokens} out=${r.usage?.output_tokens} ${Date.now() - t0}ms`,
    );
  } catch (e) {
    console.log(`${model}: ERROR ${(e as Error).message.slice(0, 200)}`);
  }
}

(async () => {
  for (const m of process.argv.slice(2)) await probe(m);
})();
