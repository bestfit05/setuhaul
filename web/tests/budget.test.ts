import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { estimateCostUsd, modelGate, setClientForTests } from "@/agent/model";
import { handleInbound } from "@/channels/conversation";
import { q } from "@/lib/db";
import { resetDb } from "./helpers";

describe("model cost guard (stays under the $5 free credit)", () => {
  beforeEach(async () => {
    await resetDb();
    await q(`DELETE FROM usage_counters`);
    process.env.MODEL_COST_ACKNOWLEDGED = "true";
    setClientForTests({
      messages: {
        create: async () => {
          throw new Error("must not be called");
        },
      },
      beta: {
        messages: {
          create: async () => {
            throw new Error("must not be called");
          },
        },
      },
    });
  });
  afterEach(() => {
    setClientForTests(null);
    delete process.env.MODEL_COST_ACKNOWLEDGED;
  });

  it("prices Opus 5.5 at $4/$20 per million tokens", () => {
    expect(estimateCostUsd("anthropic/claude-opus-5.5", 1_000_000, 0)).toBe(4);
    expect(estimateCostUsd("claude-opus-5-5", 0, 1_000_000)).toBe(20);
  });

  it("allows calls well under budget", async () => {
    await q(`INSERT INTO usage_counters VALUES ('model_cost_microusd', CURRENT_DATE, 1000000)`); // $1.00
    expect(await modelGate()).toEqual({ allowed: true });
  });

  it("blocks before a turn could cross the $4.50 budget, and the driver still gets the guided flow", async () => {
    await q(`INSERT INTO usage_counters VALUES ('model_cost_microusd', CURRENT_DATE, 4250000)`); // $4.25 + $0.30 headroom >= $4.50
    expect(await modelGate()).toEqual({ allowed: false, reason: "MONTHLY_BUDGET" });
    const r = await handleInbound({
      channel: "SIMULATOR",
      externalSender: "sim-DRV013",
      text: "late, reaching 11:00",
      providerMessageId: `b-${Date.now()}`,
      providerTs: new Date(),
      correlationId: "budget",
    });
    expect(r.engine).toBe("fallback");
    expect(r.fallbackReason).toBe("MONTHLY_BUDGET");
  });

  it("daily call cap also blocks", async () => {
    await q(`INSERT INTO usage_counters VALUES ('model_calls', CURRENT_DATE, 150)`);
    expect(await modelGate()).toEqual({ allowed: false, reason: "DAILY_CAP" });
  });
});
