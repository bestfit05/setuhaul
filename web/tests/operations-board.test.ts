import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { buildBoard } from "@/features/operations/board";
import { sandboxBoardInputs } from "@/features/operations/board-sandbox";
import { applyDemoCommand, createDemoState, type DemoState } from "@/features/demo/state";
import { guidedInterpret } from "@/features/demo/interpret";

function say(state: DemoState, text: string) {
  return applyDemoCommand(
    state,
    { action: "send", text },
    { value: guidedInterpret(text, state.language, Boolean(state.analysis?.options.length)), mode: "guided", note: "" },
  );
}
const JAIPUR = "FAC-JAI-01";

describe("operations boards follow the simulator", () => {
  it("planner, shipments and yard read the same sandbox; a hold, then an approval, appear on the planner", () => {
    const state = createDemoState(crypto.randomUUID(), "delay");
    const before = buildBoard(sandboxBoardInputs(state, JAIPUR));
    expect(before.source).toBe("sandbox");
    expect(before.shipments.find((s) => s.id === "SHP1012")?.risk).toBe("NO_SLOT");
    expect(before.yard.unloading.map((t) => t.shipmentId)).toContain("SHP1002"); // already on D2 in the snapshot

    say(state, "I will reach at 11:10 and need to finish unloading by 13:30.");
    applyDemoCommand(state, { action: "select", optionId: state.analysis!.options[0].option_id });
    const held = buildBoard(sandboxBoardInputs(state, JAIPUR));
    expect(held.summary.held).toBe(1);
    expect(held.shipments.find((s) => s.id === "SHP1012")).toMatchObject({ risk: "PENDING", changed: true });

    applyDemoCommand(state, { action: "approve", requestId: state.request!.id });
    const booked = buildBoard(sandboxBoardInputs(state, JAIPUR));
    const block = booked.docks.flatMap((d) => d.blocks).find((b) => b.shipmentId === "SHP1012");
    expect(block).toMatchObject({ kind: "BOOKED", changed: true, driverName: "Arjun Das" });
    const shipment = booked.shipments.find((s) => s.id === "SHP1012")!;
    expect(shipment.appointment?.dock).toBe(state.booking!.dock);
    expect(shipment.risk).toBe("ON_TIME");
  });

  it("tomorrow's planner is empty until a truck is rebooked into it, then shows that booking", () => {
    const state = createDemoState(crypto.randomUUID(), "tomorrow");
    const tomorrow = "2026-08-05";
    const empty = buildBoard(sandboxBoardInputs(state, JAIPUR, tomorrow));
    expect(empty.isToday).toBe(false);
    expect(empty.docks.every((d) => d.slots.length > 0)).toBe(true); // calendar projected for the next day
    expect(empty.summary.booked).toBe(0);

    say(state, "I will reach at 20:30 tonight with the reefer load.");
    applyDemoCommand(state, { action: "offerNextDay", driverId: "DRV015" });
    expect(buildBoard(sandboxBoardInputs(state, JAIPUR, tomorrow)).summary.proposed).toBe(1);
    say(state, "yes");

    const next = buildBoard(sandboxBoardInputs(state, JAIPUR, tomorrow));
    expect(next.summary.booked).toBe(1);
    expect(next.docks.find((d) => d.code === "D5")?.blocks[0]).toMatchObject({ shipmentId: "SHP1015", kind: "BOOKED" });
    expect(next.shipments.map((s) => s.id)).toEqual(["SHP1015"]);
    // Today's board no longer shows the old 17:00 reefer appointment for that truck.
    const today = buildBoard(sandboxBoardInputs(state, JAIPUR));
    expect(today.docks.flatMap((d) => d.blocks).some((b) => b.shipmentId === "SHP1015")).toBe(false);
  });

  it("projects any later day from the docks' daily pattern", () => {
    const board = buildBoard(sandboxBoardInputs(createDemoState(crypto.randomUUID()), JAIPUR, "2026-08-10"));
    const d6 = board.docks.find((d) => d.code === "D6")!;
    expect(d6.slots[0].end.getTime() - d6.slots[0].start.getTime()).toBe(90 * 60_000);
    expect(board.hours).toEqual({ start: 8, end: 22 });
  });
});
