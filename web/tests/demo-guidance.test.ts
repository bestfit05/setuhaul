import { describe, expect, it } from "vitest";
import { journeySteps, nextStep, suggestions } from "@/features/demo/guidance";
import type { DemoView } from "@/features/demo/types";

const SAMPLE = "I will reach at 11:10.";
const option = (id: string, dock: string) => ({
  option_id: id,
  slot_id: id,
  slot_ids: [id],
  dock_id: dock,
  dock_code: dock,
  dock_type: "STANDARD",
  start: "2026-08-04T06:30:00.000Z",
  end: "2026-08-04T07:15:00.000Z",
  label: dock,
  why: "fits",
});

function view(overrides: Partial<DemoView> = {}): DemoView {
  return {
    sessionId: "s",
    scenarioId: "delay",
    driverName: "Arjun Das",
    language: "en",
    mode: "AGENT",
    answerMode: "guided",
    aiNote: "",
    shipment: null,
    shipmentsToChoose: [],
    messages: [],
    interpretation: null,
    analysis: null,
    request: null,
    booking: null,
    escalation: null,
    trace: [],
    turnCount: 0,
    driverId: "DRV012",
    drivers: [],
    queue: [],
    cases: [],
    today: "2026-08-04",
    sample: SAMPLE,
    ...overrides,
  };
}

const driverMessage = { id: "m1", role: "DRIVER" as const, text: SAMPLE, at: "2026-08-04T04:10:00.000Z" };
const analysis = (n: number) => ({
  options: [option("o1", "D2"), option("o2", "D4")].slice(0, n),
  earliest: "",
  compatibleDocks: ["D2", "D4"],
  rejections: [],
  evaluatedAt: "",
});

describe("demo guidance", () => {
  it("starts with the driver and offers the scenario's own message first", () => {
    const fresh = view();
    expect(nextStep(fresh, SAMPLE)).toMatchObject({
      actor: "driver",
      action: { command: { action: "send", text: SAMPLE } },
    });
    expect(suggestions(fresh, SAMPLE)[0].label).toBe(SAMPLE);
    expect(journeySteps(fresh).map((s) => s.state)).toEqual([
      "current",
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
  });

  it("turns feasible options into one-tap choices", () => {
    const withOptions = view({ messages: [driverMessage], analysis: analysis(2) });
    expect(nextStep(withOptions, SAMPLE).action?.command).toEqual({ action: "select", optionId: "o1" });
    expect(suggestions(withOptions, SAMPLE).map((s) => s.label)).toEqual(["Option A · D2", "Option B · D4"]);
  });

  it("hands over to the planner while a hold is pending, then marks the journey complete", () => {
    const request = {
      id: "REQ-1",
      status: "PENDING_APPROVAL" as const,
      option: option("o1", "D2"),
      expiresAt: "",
      decision: null,
    };
    const pending = view({ messages: [driverMessage], analysis: analysis(2), request });
    expect(nextStep(pending, SAMPLE)).toMatchObject({
      actor: "planner",
      action: { command: { action: "approve", requestId: "REQ-1" } },
    });

    const approved = view({
      messages: [driverMessage],
      analysis: analysis(2),
      request: { ...request, status: "APPROVED" },
    });
    expect(nextStep(approved, SAMPLE).actor).toBe("done");
    expect(journeySteps(approved).every((s) => s.state === "done")).toBe(true);
  });

  it("points to the coordinator when no slot is safe, and localises suggestions", () => {
    const escalation = { id: "ESC-1", reason: "No feasible slot", summary: "", constraints: [], rejectedReasons: [] };
    const blocked = view({ messages: [driverMessage], escalation });
    expect(nextStep(blocked, SAMPLE)).toMatchObject({
      actor: "coordinator",
      action: { command: { action: "takeover" } },
    });
    expect(suggestions(view({ language: "hi" }), "नमस्ते")[1].label).toMatch(/[ऀ-ॿ]/);
  });
});
