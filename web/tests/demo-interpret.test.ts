import { beforeEach, describe, expect, it, vi } from "vitest";
const stub = vi.hoisted(() => ({
  create: vi.fn(),
  count: vi.fn(),
  claim: vi.fn(),
  config: { provider: "openrouter", model: "example:free" },
  gate: vi.fn(),
}));
vi.mock("@/agent/model", () => ({
  getClient: () => ({ messages: { create: stub.create } }),
  modelConfig: () => stub.config,
  modelGate: stub.gate,
  countUsage: stub.count,
}));
vi.mock("@/lib/db", () => ({ one: stub.claim }));
import { interpretDriver } from "@/features/demo/interpret";
const facts = {
  intent: "REPORT_DELAY",
  eta: "11:10",
  earliest: null,
  latestFinish: null,
  confidence: "HIGH",
  choice: null,
  clarification: null,
  language: "en",
  reason: "Delayed arrival",
};

beforeEach(() => {
  vi.clearAllMocks();
  stub.config.model = "example:free";
  stub.gate.mockResolvedValue({ allowed: true });
  stub.claim.mockResolvedValue({ value: 1 });
  stub.create.mockResolvedValue({
    content: [{ type: "tool_use", input: facts }],
    usage: { input_tokens: 100, output_tokens: 80 },
  });
});
describe("public demo model boundary", () => {
  it("validates model facts and preserves a stated finish constraint", async () => {
    const result = await interpretDriver("I arrive at 11:10 and must finish by 13:30.", "en", false, 0);
    expect(result.mode).toBe("model");
    expect(result.value.latestFinish).toBe("13:30");
    expect(stub.count).toHaveBeenCalledWith("model_calls");
  });
  it("keeps ambiguous deadline clarification even if the model guesses an answer", async () => {
    stub.create.mockResolvedValue({
      content: [{ type: "tool_use", input: { ...facts, intent: "SELECT_OPTION", choice: "B", latestFinish: "17:00" } }],
      usage: { input_tokens: 100, output_tokens: 80 },
    });
    const result = await interpretDriver("The second option, but I need to leave by 5.", "en", true, 0);
    expect(result.value.latestFinish).toBeNull();
    expect(result.value.clarification).toMatch(/morning or evening/);
  });
  it("labels a timeout as guided and emits no provider error text", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    stub.create.mockRejectedValue(
      Object.assign(new Error("private provider detail"), { name: "APIConnectionTimeoutError" }),
    );
    const result = await interpretDriver("I arrive at 11:10.", "en", false, 0);
    expect(result.mode).toBe("guided");
    expect(result.note).toMatch(/timed out/);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private provider detail");
    log.mockRestore();
  });
  it("does not call a paid model or a depleted free allowance", async () => {
    stub.config.model = "example:paid";
    expect((await interpretDriver("I arrive at 11:10.", "en", false, 0)).mode).toBe("guided");
    expect(stub.create).not.toHaveBeenCalled();
    stub.config.model = "example:free";
    stub.claim.mockResolvedValue(null);
    expect((await interpretDriver("I arrive at 11:10.", "en", false, 0)).mode).toBe("guided");
    expect(stub.create).not.toHaveBeenCalled();
  });
});
