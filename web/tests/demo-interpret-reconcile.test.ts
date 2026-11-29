import { describe, expect, it } from "vitest";
import { guidedInterpret, reconcileInterpretation } from "@/features/demo/interpret";
import type { Interpretation } from "@/features/demo/types";

const modelSays = (overrides: Partial<Interpretation>): Interpretation => ({
  intent: "STATUS",
  eta: null,
  earliest: null,
  latestFinish: null,
  confidence: "HIGH",
  choice: null,
  clarification: null,
  language: "en",
  reason: "model",
  ...overrides,
});

describe("reconciling the free model with the conservative parser", () => {
  it("keeps an explicit arrival when the model misreads it as a status question (seen in production)", () => {
    const text = "I will reach at 11:10 and need to finish unloading by 13:30.";
    const guided = guidedInterpret(text, "en", false);
    const result = reconcileInterpretation(modelSays({ intent: "STATUS", latestFinish: "13:30" }), guided);
    expect(result).toMatchObject({ intent: "REPORT_DELAY", eta: "11:10", latestFinish: "13:30", clarification: null });
  });

  it("trusts an explicit option letter and an emergency over the model", () => {
    expect(reconcileInterpretation(modelSays({ intent: "STATUS" }), guidedInterpret("B", "en", true))).toMatchObject({
      intent: "SELECT_OPTION",
      choice: "B",
    });
    expect(
      reconcileInterpretation(
        modelSays({ intent: "REPORT_DELAY" }),
        guidedInterpret("There was an accident", "en", false),
      ).intent,
    ).toBe("HUMAN");
  });

  it("drops a needless AM/PM question when the arrival time is explicit (seen in production)", () => {
    const guided = guidedInterpret("I will reach at 11:10. Please find me a slot.", "en", false);
    const result = reconcileInterpretation(
      modelSays({ intent: "REPORT_DELAY", eta: "11:10", confidence: "MEDIUM", clarification: "Is 11:10 AM or PM?" }),
      guided,
    );
    expect(result).toMatchObject({ intent: "REPORT_DELAY", eta: "11:10", clarification: null });
  });

  it("leaves the model alone when the message is fuzzy", () => {
    const fuzzy = guidedInterpret("Repair may take two hours", "en", false);
    const model = modelSays({ intent: "REPORT_DELAY", clarification: "When will you reach the gate?" });
    expect(reconcileInterpretation(model, fuzzy)).toEqual(model);
  });
});
