import { describe, expect, it } from "vitest";
import { buildEnginePlannerView } from "@/features/engine-inspector/view";
import { inspectDemoSlots } from "@/features/engine-inspector/model";

const facilities = ["FAC-JAI-01", "FAC-GGN-01"];
const iso = (time: string) => new Date(`2026-08-04T${time}:00+05:30`).toISOString();

describe("slot planner read model", () => {
  it("returns a JSON-safe, whitelisted shipment rather than the domain identity record", () => {
    const view = buildEnginePlannerView({ shipment: "SHP1006" }, facilities);
    expect(view.shipment).toMatchObject({
      id: "SHP1006",
      driver: "Manoj Sharma",
      city: "Jaipur",
      eta: "11:20",
      unloadMinutes: 45,
      bufferMinutes: 30,
    });
    expect(view.shipment).not.toHaveProperty("driver_id");
    expect(view.shipment).not.toHaveProperty("checkin");
    expect(view.shipment).not.toHaveProperty("customer");
    expect(view.shipment).not.toHaveProperty("product");
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
    expect(view.shipment?.appointment?.start).toMatch(/^2026-08-04T/);
  });

  it("preserves the real engine's six suggestions and recomputes edited timing", () => {
    const query = { shipment: "SHP1006", eta: "12:00", latestFinish: "15:00" };
    const view = buildEnginePlannerView(query, facilities);
    expect(view.options).toEqual(inspectDemoSlots(query, facilities).result?.options);
    expect(view.earliest).toBe(iso("12:30"));
    expect(view.options.length).toBeGreaterThan(0);
    expect(view.options.every((option) => new Date(option.end) <= new Date(iso("15:00")))).toBe(true);
    expect(buildEnginePlannerView({ shipment: "SHP1006" }, facilities).shipment?.eta).toBe("11:20");
  });

  it("anchors the entire facility timeline to the operational day in IST", () => {
    const view = buildEnginePlannerView({ shipment: "SHP1006" }, facilities);
    expect(view.operationalTime).toBe(iso("09:40"));
    expect(view.timeline?.opening).toBe(iso("06:00"));
    expect(view.timeline?.closing).toBe(iso("22:00"));
    expect(view.timeline?.docks.map((dock) => dock.code)).toEqual(["D1", "D2", "D3", "D4", "D5", "D6"]);
    expect(view.timeline?.docks.every((dock) => dock.id.startsWith("DOCK-JAI-"))).toBe(true);
  });

  it("shows actual bookings, breakdowns, blocked windows and the projected physical unload", () => {
    const view = buildEnginePlannerView({ shipment: "SHP1006" }, facilities);
    const docks = view.timeline!.docks;
    expect(docks.find((dock) => dock.code === "D1")?.events).toContainEqual(
      expect.objectContaining({ kind: "booked", start: iso("12:00"), end: iso("13:00"), label: "Booked · SHP1017" }),
    );
    expect(docks.find((dock) => dock.code === "D3")?.events).toContainEqual(
      expect.objectContaining({ kind: "outage", start: iso("09:15"), end: iso("13:00"), label: "Breakdown" }),
    );
    expect(docks.find((dock) => dock.code === "D3")?.events.filter((event) => event.kind === "closed")).toHaveLength(3);
    expect(docks.find((dock) => dock.code === "D2")?.events).toContainEqual(
      expect.objectContaining({
        kind: "occupied",
        start: iso("08:08"),
        end: iso("09:55"),
        label: "Unloading · SHP1002 (estimated end)",
      }),
    );
    const ids = docks.flatMap((dock) => dock.events.map((event) => event.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(docks.flatMap((dock) => dock.events).every((event) => new Date(event.start) < new Date(event.end))).toBe(
      true,
    );
  });

  it("does not confuse a compatible active reefer dock with available capacity", () => {
    const view = buildEnginePlannerView({ shipment: "SHP1015" }, facilities);
    expect(view.options).toEqual([]);
    expect(view.timeline?.docks.find((dock) => dock.code === "D5")).toMatchObject({ compatible: true, active: true });
    expect(view.timeline?.docks.find((dock) => dock.code === "D5")?.events).toContainEqual(
      expect.objectContaining({ kind: "outage", start: iso("18:00"), end: iso("22:00"), label: "Maintenance" }),
    );
    expect(view.rejections.some((rule) => rule.code === "F5" && rule.count > 0)).toBe(true);
  });

  it("reflects heavy-load compatibility and protects fixed in-progress work", () => {
    const heavy = buildEnginePlannerView({ shipment: "SHP1016" }, facilities);
    expect(heavy.timeline?.docks.filter((dock) => dock.compatible).map((dock) => dock.code)).toEqual(["D6"]);
    const unloading = buildEnginePlannerView({ shipment: "SHP1002" }, facilities);
    expect(unloading.inProgress).toBe(true);
    expect(unloading.options).toEqual([]);
    expect(
      unloading.timeline?.docks.find((dock) => dock.code === "D2")?.events.some((event) => event.kind === "occupied"),
    ).toBe(true);
  });

  it("retains invalid timing for recovery without publishing stale options", () => {
    const view = buildEnginePlannerView({ shipment: "SHP1006", eta: "25:00", latestFinish: "17:20" }, facilities);
    expect(view.error).toMatch(/valid 24-hour/);
    expect(view.etaInput).toBe("25:00");
    expect(view.latestFinishInput).toBe("17:20");
    expect(view.options).toEqual([]);
    expect(view.earliest).toBeNull();
    expect(buildEnginePlannerView({ eta: ["11:00", "12:00"] }, facilities).error).toMatch(/Provide one/);
    const oversized = buildEnginePlannerView({ eta: "1".repeat(1000) }, facilities);
    expect(oversized.error).toMatch(/too long/);
    expect(oversized.etaInput.length).toBeLessThanOrEqual(16);
  });

  it("never includes another facility's assignments or resource events", () => {
    const scoped = buildEnginePlannerView({ shipment: "SHP1021" }, ["FAC-GGN-01"]);
    expect(scoped.shipments.map((shipment) => shipment.id)).toEqual(["SHP1021"]);
    expect(scoped.timeline?.docks.every((dock) => dock.id.startsWith("DOCK-GGN-"))).toBe(true);
    const denied = buildEnginePlannerView({ shipment: "SHP1006" }, ["FAC-GGN-01"]);
    expect(denied.error).toMatch(/facility scope/);
    expect(denied.timeline).toBeNull();
    expect(denied.options).toEqual([]);
    expect(buildEnginePlannerView({}, []).shipment).toBeNull();
  });
});
