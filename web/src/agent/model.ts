/**
 * Model configuration (server-side only) and the zero-cost / usage-cap gate.
 *
 * Providers (AGENT_PROVIDER):
 *   anthropic  - official Anthropic API with ANTHROPIC_API_KEY (billed per token).
 *   gateway    - Vercel AI Gateway through its Anthropic-compatible endpoint, AI_GATEWAY_API_KEY
 *                (or VERCEL_OIDC_TOKEN on Vercel). Base URL configurable with AGENT_GATEWAY_BASE_URL.
 *   openrouter - OpenRouter's Anthropic Messages-compatible endpoint (https://openrouter.ai/api), OPENROUTER_API_KEY
 *                sent as a Bearer token. Default model is a free (":free") model; cost comes from usage.cost.
 * Model calls are blocked (and the guided fallback answers instead) when no credential is configured, when
 * zero-cost mode is on and the owner has not acknowledged model cost, or when the daily cap is reached.
 */
import Anthropic from "@anthropic-ai/sdk";
import { one, q } from "@/lib/db";
import { getSetting } from "@/domain/settings";

/** Free on OpenRouter; verified on 28 Nov 2026 to return correct tool calls through the Messages endpoint. */
export const OPENROUTER_DEFAULT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";

/** Claude models accept adaptive thinking and effort; other models get a plain request. */
export function isClaudeModel(model: string) {
  return /(^|\/)claude-/.test(model);
}

export function modelConfig() {
  const provider = (process.env.AGENT_PROVIDER || "anthropic") as "anthropic" | "gateway" | "openrouter";
  const gatewayKey = process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN;
  const hasCredential =
    provider === "anthropic"
      ? !!process.env.ANTHROPIC_API_KEY
      : provider === "openrouter"
        ? !!process.env.OPENROUTER_API_KEY
        : !!gatewayKey;
  const model =
    process.env.AGENT_MODEL ||
    (
      {
        gateway: "anthropic/claude-opus-5.5",
        openrouter: OPENROUTER_DEFAULT_MODEL,
        anthropic: "claude-opus-5-5",
      } as const
    )[provider];
  return { provider, model, hasCredential, effort: (process.env.AGENT_EFFORT ?? "low") as "low" | "medium" | "high" };
}

let client: Anthropic | null = null;
export function getClient(): Anthropic {
  if (client) return client;
  const c = modelConfig();
  client =
    c.provider === "gateway"
      ? new Anthropic({
          apiKey: process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN,
          baseURL: process.env.AGENT_GATEWAY_BASE_URL ?? "https://ai-gateway.vercel.sh",
          timeout: 25_000,
          maxRetries: 1,
        })
      : c.provider === "openrouter"
        ? new Anthropic({
            apiKey: null,
            authToken: process.env.OPENROUTER_API_KEY,
            baseURL: "https://openrouter.ai/api",
            defaultHeaders: { "X-Title": "SetuHaul" },
            timeout: 45_000,
            maxRetries: 1,
          })
        : new Anthropic({ timeout: 25_000, maxRetries: 1 });
  return client;
}

/** Test hook: inject a fake client. */
export function setClientForTests(fake: unknown) {
  client = fake as Anthropic;
}

export type Gate =
  | { allowed: true }
  | { allowed: false; reason: "NO_CREDENTIAL" | "ZERO_COST_MODE" | "DAILY_CAP" | "MONTHLY_BUDGET" | "DISABLED" };

/** USD per million tokens (input, output), from the AI Gateway catalog, 28 Nov 2026. Unknown models use Opus rates. */
const PRICE_PER_MTOK: Record<string, [number, number]> = {
  "claude-opus-5.5": [4, 20],
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5.5": [2, 10],
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-haiku-5.5": [0.1, 0.5],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-haiku-4.5": [1, 5],
};
export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number) {
  if (model.endsWith(":free")) return 0;
  const [i, o] = PRICE_PER_MTOK[model.replace("anthropic/", "")] ?? [4, 20];
  return (inputTokens * i + outputTokens * o) / 1_000_000; // cache reads are billed lower, so this over-estimates (safe side)
}
/** One agent turn can make several calls; keep this much headroom so a single turn can't cross the budget. */
const TURN_HEADROOM_USD = 0.3;

export async function monthSpendUsd() {
  const r = await one<{ v: string }>(`SELECT COALESCE(SUM(value),0) v FROM usage_counters
                                       WHERE counter_key = 'model_cost_microusd' AND period >= date_trunc('month', CURRENT_DATE)`);
  return Number(r?.v ?? 0) / 1_000_000;
}

export async function modelGate(): Promise<Gate> {
  if (process.env.AGENT_DISABLED === "true") return { allowed: false, reason: "DISABLED" };
  const c = modelConfig();
  if (!c.hasCredential && !client) return { allowed: false, reason: "NO_CREDENTIAL" };
  const cost = await getSetting("cost_controls");
  if (cost.zero_cost_mode && process.env.MODEL_COST_ACKNOWLEDGED !== "true")
    return { allowed: false, reason: "ZERO_COST_MODE" };
  const used = await one<{ value: string }>(
    `SELECT value FROM usage_counters WHERE counter_key = 'model_calls' AND period = CURRENT_DATE`,
  );
  if (Number(used?.value ?? 0) >= cost.daily_model_calls) return { allowed: false, reason: "DAILY_CAP" };
  // Hard monthly budget (default $4.50, under Vercel's $5 free credit). Stops before a turn could cross it.
  if ((await monthSpendUsd()) + TURN_HEADROOM_USD >= cost.monthly_model_budget_usd)
    return { allowed: false, reason: "MONTHLY_BUDGET" };
  return { allowed: true };
}

export async function countUsage(key: string, n = 1) {
  await q(
    `INSERT INTO usage_counters(counter_key, period, value) VALUES ($1, CURRENT_DATE, $2)
           ON CONFLICT (counter_key, period) DO UPDATE SET value = usage_counters.value + EXCLUDED.value`,
    [key, n],
  );
}
