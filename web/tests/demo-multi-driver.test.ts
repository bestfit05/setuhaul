import { describe, expect, it } from "vitest";
import { applyDemoCommand, createDemoState, demoView, upgradeDemoState, type DemoState } from "@/features/demo/state";
import { guidedInterpret } from "@/features/demo/interpret";

/** Send a driver message through the same guided interpreter the API uses when no model is configured. */
function say(state: DemoState, text: string) {
  return applyDemoCommand(
    state,
    { action: "send", text },
    {
      value: guidedInterpret(text, state.language, Boolean(state.analysis?.options.length)),
      mode: "guided",
      note: "test",
    },
  );
}

describe("multi-driver sandbox: one shared warehouse", () => {
  it("two drivers arriving at the same time compete for the same slot; the first hold wins", () => {
    const state = createDemoState(crypto.randomUUID(), "rush");
    expect(state.driverId).toBe("DRV012");
    expect(Object.keys(state.parked)).toEqual(["DRV014"]);

    // Arjun reports and sees options.
    say(state, "I will reach at 11:10. Please find me a slot.");
    const arjunFirst = state.analysis!.options[0];

    // Pradeep reports the same arrival and sees the same best slot.
    applyDemoCommand(state, { action: "driver", driverId: "DRV014" });
    expect(state.driverId).toBe("DRV014");
    say(state, "Traffic jam on the highway, reaching at 11:10. Need a new slot.");
    expect(state.analysis!.options[0].slot_id).toBe(arjunFirst.slot_id);
    applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
    expect(state.request?.status).toBe("PENDING_APPROVAL");

    // Back to Arjun: his context is intact, but the slot Pradeep holds is now refused and refreshed.
    applyDemoCommand(state, { action: "driver", driverId: "DRV012" });
    expect(state.messages.some((m) => m.text.includes("11:10"))).toBe(true);
    applyDemoCommand(state, { action: "select", optionId: arjunFirst.option_id });
    expect(state.request).toBeNull();
    expect(state.analysis!.options.map((o) => o.slot_id)).not.toContain(arjunFirst.slot_id);
    expect(state.analysis!.rejections.some((r) => r.code === "F10")).toBe(true);

    // He takes a fresh option; the planner queue now shows both drivers.
    applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
    const view = demoView(state);
    expect(view.queue.map((q) => q.driverId).sort()).toEqual(["DRV012", "DRV014"]);
    expect(view.drivers.find((d) => d.driverId === "DRV014")?.state).toBe("HELD");
  });

  it("the planner approves a driver who isn't being played, without switching the visitor's driver", () => {
    const state = createDemoState(crypto.randomUUID(), "rush");
    applyDemoCommand(state, { action: "driver", driverId: "DRV014" });
    say(state, "Traffic jam on the highway, reaching at 11:10. Need a new slot.");
    applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
    const pradeepRequest = state.request!.id;
    applyDemoCommand(state, { action: "driver", driverId: "DRV012" });

    applyDemoCommand(state, { action: "approve", requestId: pradeepRequest });
    expect(state.driverId).toBe("DRV012");
    expect(state.parked.DRV014.request?.status).toBe("APPROVED");
    expect(state.claims.some((c) => c.shipmentId === "SHP1014" && c.kind === "BOOKING")).toBe(true);
    expect(state.replacedShipments).toContain("SHP1014");
  });

  it("no slot today → the case carries tomorrow's slot → planner offers → driver says YES → booked tomorrow", () => {
    const state = createDemoState(crypto.randomUUID(), "tomorrow");
    say(state, "I will reach at 20:30 tonight with the reefer load.");
    expect(state.escalation?.reason).toBe("NO_FEASIBLE_SLOT");
    const nextDay = state.escalation!.nextDay!;
    expect(nextDay.dock_code).toBe("D5");
    expect(nextDay.start.startsWith("2026-08-05")).toBe(true);
    expect(demoView(state).cases[0].nextDay?.slot_id).toBe(nextDay.slot_id);

    applyDemoCommand(state, { action: "offerNextDay", driverId: "DRV015" });
    expect(state.request?.status).toBe("PROPOSED_TO_DRIVER");
    expect(state.messages.at(-1)?.text).toMatch(/tomorrow/);

    say(state, "yes");
    expect(state.request?.status).toBe("APPROVED");
    expect(state.booking?.start.startsWith("2026-08-05")).toBe(true);
    expect(state.claims.find((c) => c.shipmentId === "SHP1015")?.kind).toBe("BOOKING");
  });

  it("a parked driver's hold still expires on time and frees capacity", () => {
    const state = createDemoState(crypto.randomUUID(), "rush");
    say(state, "I will reach at 11:10. Please find me a slot.");
    applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
    state.request!.expiresAt = new Date(Date.now() - 1000).toISOString();
    applyDemoCommand(state, { action: "driver", driverId: "DRV014" });
    demoView(state);
    expect(state.parked.DRV012.request?.status).toBe("EXPIRED");
    expect(state.claims).toEqual([]);
  });

  it("upgrades sessions saved before drivers could be switched", () => {
    const old = createDemoState(crypto.randomUUID(), "delay") as Partial<DemoState>;
    delete old.parked;
    delete old.samples;
    const upgraded = upgradeDemoState(old as DemoState);
    expect(upgraded.parked).toEqual({});
    expect(() => applyDemoCommand(upgraded, { action: "driver", driverId: "DRV014" })).not.toThrow();
  });
});
