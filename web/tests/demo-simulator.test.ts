import { afterAll, describe, expect, it } from "vitest";
import { applyDemoCommand, createDemoState, demoView, DemoError } from "@/features/demo/state";
import { guidedInterpret } from "@/features/demo/interpret";
import { DEMO_SCENARIOS } from "@/features/demo/scenarios";
import { createDemo, mutateDemo, readDemo } from "@/features/demo/repository";
import { DemoEnvelopeSchema } from "@/features/demo/commands";
import { getPool, one } from "@/lib/db";

function start(scenarioId = "delay") {
  return createDemoState(crypto.randomUUID(), scenarioId);
}
function send(state: ReturnType<typeof start>, text?: string) {
  const value = text ?? DEMO_SCENARIOS.find((s) => s.id === state.scenarioId)!.sample;
  return applyDemoCommand(
    state,
    { action: "send", text: value },
    {
      value: guidedInterpret(value, state.language, Boolean(state.analysis?.options.length)),
      mode: "guided",
      note: "Test interpreter; no model request.",
    },
  );
}
function hold(state: ReturnType<typeof start>) {
  send(state);
  expect(state.analysis?.options.length).toBeGreaterThan(0);
  return applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
}

describe("interactive demo uses the real deterministic engine", () => {
  it("shows options without capacity writes, then retains the original appointment until approval", () => {
    const state = start("ask-only");
    const original = structuredClone(state.booking);
    send(state);
    expect(state.analysis?.options.length).toBeGreaterThan(0);
    expect(state.claims).toEqual([]);
    expect(state.request).toBeNull();
    applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
    expect(state.request?.status).toBe("PENDING_APPROVAL");
    expect(state.booking).toEqual(original);
    applyDemoCommand(state, { action: "approve", requestId: state.request!.id });
    expect(state.request?.status).toBe("APPROVED");
    expect(state.booking?.id).not.toBe(original?.id);
    expect(state.trace.at(-1)?.stage).toBe("DATABASE");
  });
  it("revalidates a stale option after another truck takes capacity", () => {
    const state = send(start("competition"));
    const old = state.analysis!.options[0];
    applyDemoCommand(state, { action: "compete" });
    applyDemoCommand(state, { action: "select", optionId: old.option_id });
    expect(state.request).toBeNull();
    expect(state.analysis?.rejections.some((r) => r.code === "F10")).toBe(true);
    expect(state.analysis?.options.map((o) => o.option_id)).not.toContain(old.option_id);
  });
  it("refuses approval when a dock breaks down after a hold", () => {
    const state = hold(start("outage"));
    const original = structuredClone(state.booking);
    applyDemoCommand(state, { action: "outage" });
    applyDemoCommand(state, { action: "approve", requestId: state.request!.id });
    expect(state.request?.status).toBe("CONFLICT");
    expect(state.request?.decision).toMatch(/breakdown/i);
    expect(state.booking).toEqual(original);
    expect(state.claims).toEqual([]);
  });
  it("releases only the expiring hold and preserves the original booking", () => {
    const state = hold(start());
    const original = structuredClone(state.booking);
    applyDemoCommand(state, { action: "expire" });
    expect(state.request?.status).toBe("EXPIRED");
    expect(state.claims).toEqual([]);
    expect(state.booking).toEqual(original);
    expect(() => applyDemoCommand(state, { action: "approve", requestId: state.request!.id })).toThrow(DemoError);
  });
  it("rechecks a finish deadline added while choosing the second option", () => {
    const state = send(start());
    send(state, "The second option please, but I need to finish by 11:30.");
    expect(state.latestFinish).toBe("11:30");
    expect(state.request).toBeNull();
    expect(state.analysis?.options).toEqual([]);
    expect(state.escalation?.reason).toBe("NO_FEASIBLE_SLOT");
  });
  it("does not turn an uncertain repair duration into a gate ETA", () => {
    const state = send(start("uncertain"));
    expect(state.eta).toBeNull();
    expect(state.confidence).toBe("LOW");
    expect(state.analysis).toBeNull();
    expect(state.escalation?.reason).toBe("UNCERTAIN_ETA");
    expect(state.messages.at(-1)?.text).toMatch(/gate/i);
  });
  it("requires the driver to resolve multiple assignments", () => {
    const state = send(start("ambiguous"));
    expect(demoView(state).shipmentsToChoose.length).toBe(2);
    expect(state.analysis).toBeNull();
    expect(() => applyDemoCommand(state, { action: "shipment", shipmentId: "SHP1012" })).toThrow(/not assigned/);
  });
  it("preserves Hindi timing constraints and replies in Hindi", () => {
    const state = send(start("hindi"));
    expect(state.eta).toBe("11:10");
    expect(state.latestFinish).toBe("13:30");
    expect(state.analysis?.options.length).toBeGreaterThan(0);
    expect(state.messages.at(-1)?.text).toMatch(/[ऀ-ॿ]/);
  });
  it("keeps a request bound to the resolved shipment", () => {
    const state = start("ambiguous");
    applyDemoCommand(state, { action: "shipment", shipmentId: "SHP1020" });
    send(state, "I will arrive at 11:20.");
    applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
    expect(() => applyDemoCommand(state, { action: "shipment", shipmentId: "SHP1004" })).toThrow(/already bound/);
    applyDemoCommand(state, { action: "approve", requestId: state.request!.id });
    expect(state.shipmentId).toBe("SHP1020");
    expect(state.claims[0].shipmentId).toBe("SHP1020");
  });
  it("blocks old options until an ambiguous deadline has been clarified", () => {
    const state = send(start());
    const optionId = state.analysis!.options[0].option_id;
    send(state, "The second option please, but I need to leave by 5.");
    expect(() => applyDemoCommand(state, { action: "select", optionId })).toThrow(/clarify/);
    send(state, "I need to finish by 17:00.");
    expect(state.eta).toBe("11:10");
    expect(state.latestFinish).toBe("17:00");
    expect(state.interpretation?.clarification).toBeNull();
    applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
    expect(state.request?.status).toBe("PENDING_APPROVAL");
  });
  it("cannot approve a hold while its updated deadline is unresolved", () => {
    const state = hold(start());
    send(state, "What other slots are available? I need to leave by 5.");
    expect(state.interpretation?.clarification).toMatch(/morning or evening/);
    expect(() => applyDemoCommand(state, { action: "approve", requestId: state.request!.id })).toThrow(/Clarify/);
    expect(state.request?.status).toBe("PENDING_APPROVAL");
  });
  it("rejects a stale planner decision aimed at another request", () => {
    const state = hold(start());
    expect(() => applyDemoCommand(state, { action: "approve", requestId: "REQ-STALE" })).toThrow(/request changed/);
    expect(state.request?.status).toBe("PENDING_APPROVAL");
  });
  it("produces no replacement capacity for a cancelled shipment", () => {
    const state = send(start("cancelled"));
    expect(state.analysis).toBeNull();
    expect(state.claims).toEqual([]);
    expect(state.messages.at(-1)?.text).toMatch(/cancelled/);
  });
  it("creates a no-slot handoff with constraints and actual rejected rules", () => {
    const state = send(start("no-slot"));
    expect(state.analysis?.options).toEqual([]);
    expect(state.escalation?.reason).toBe("NO_FEASIBLE_SLOT");
    expect(state.escalation?.constraints).toContain("Gate ETA 18:10 IST (HIGH)");
    expect(state.escalation?.rejectedReasons.length).toBeGreaterThan(0);
  });
  it("pauses automatic responses during coordinator takeover", () => {
    const state = send(start("human"));
    expect(state.escalation?.reason).toBe("HUMAN_REVIEW");
    applyDemoCommand(state, { action: "takeover" });
    const before = state.messages.length;
    send(state, "I will reach at 12:00.");
    expect(state.messages.length).toBe(before + 1);
    applyDemoCommand(state, { action: "operatorReply", text: "I am checking this." });
    expect(state.messages.at(-1)?.role).toBe("PLANNER");
  });
  it("rejects invalid command shapes and ambiguous finish times", () => {
    expect(
      DemoEnvelopeSchema.safeParse({ id: crypto.randomUUID(), action: "reset", scenarioId: "unknown" }).success,
    ).toBe(false);
    expect(
      DemoEnvelopeSchema.safeParse({ id: crypto.randomUUID(), action: "send", text: "x".repeat(1001) }).success,
    ).toBe(false);
    expect(guidedInterpret("second option, need to leave by 5", "en", true).clarification).toMatch(
      /morning or evening/,
    );
  });
});

describe("PostgreSQL sandbox ownership and concurrent commands", () => {
  const ids: string[] = [];
  afterAll(async () => {
    await getPool().query("DELETE FROM demo_sessions WHERE session_id=ANY($1::uuid[])", [ids]);
  });
  it("persists state, deduplicates retries, rejects stale writes and isolates two visitors", async () => {
    const before = await one<{ count: string }>("SELECT count(*) FROM appointments");
    const a = await createDemo("delay"),
      b = await createDemo("delay");
    ids.push(a.state.sessionId, b.state.sessionId);
    const commandId = crypto.randomUUID();
    const updated = await mutateDemo(a.state.sessionId, 0, commandId, (state) => send(state));
    const duplicate = await mutateDemo(a.state.sessionId, 0, commandId, () => {
      throw new Error("must not run twice");
    });
    expect(duplicate.messages).toEqual(updated.messages);
    await expect(mutateDemo(a.state.sessionId, 0, crypto.randomUUID(), (state) => state)).rejects.toMatchObject({
      status: 409,
    });
    const selected = await mutateDemo(a.state.sessionId, 1, crypto.randomUUID(), (state) =>
      applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id }),
    );
    await mutateDemo(a.state.sessionId, 2, crypto.randomUUID(), (state) =>
      applyDemoCommand(state, { action: "approve", requestId: state.request!.id }),
    );
    expect(selected.request?.status).toBe("PENDING_APPROVAL");
    expect((await readDemo(a.state.sessionId))?.state.request?.status).toBe("APPROVED");
    expect((await readDemo(b.state.sessionId))?.state.messages).toEqual([]);
    expect((await one<{ count: string }>("SELECT count(*) FROM appointments"))?.count).toBe(before?.count);
  });
});
