import { describe, expect, it, vi } from "vitest";
import { inspectDemoSlots } from "@/features/engine-inspector/model";
import * as snapshot from "@/features/demo/snapshot";

const facilities = ["FAC-JAI-01", "FAC-GGN-01"];

describe("engine inspector requests", () => {
  it("recomputes dock readiness from an edited ETA while preserving the original fixture", () => {
    const changed = inspectDemoSlots({ shipment: "SHP1006", eta: "12:00" }, facilities);
    expect(changed.error).toBeNull();
    expect(changed.result?.earliest).toBe(new Date("2026-08-04T12:30:00+05:30").toISOString());
    expect(
      changed.result?.options.every((option) => new Date(option.start) >= new Date(changed.result!.earliest)),
    ).toBe(true);
    const original = inspectDemoSlots({ shipment: "SHP1006" }, facilities);
    expect(original.shipment?.effective_eta.toISOString()).toBe(new Date("2026-08-04T11:20:00+05:30").toISOString());
  });

  it("shows a real no-slot outcome for the reefer maintenance scenario", () => {
    const result = inspectDemoSlots({ shipment: "SHP1015" }, facilities);
    expect(result.error).toBeNull();
    expect(result.result?.options).toEqual([]);
    expect(result.result?.why_others_failed.join(" ")).toMatch(/maintenance|not open/);
  });

  it("rejects malformed times and shipment IDs outside the allowed fixture scope", () => {
    expect(inspectDemoSlots({ shipment: "SHP1006", eta: "25:00" }, facilities).error).toMatch(/valid 24-hour/);
    const scoped = inspectDemoSlots({ shipment: "SHP1006" }, ["FAC-GGN-01"]);
    expect(scoped.error).toMatch(/facility scope/);
    expect(scoped.result).toBeNull();
    expect(scoped.shipments.every((shipment) => shipment.facility_id === "FAC-GGN-01")).toBe(true);
  });

  it("keeps the domain closed-shipment status gate ahead of candidate search", () => {
    const result = inspectDemoSlots({ shipment: "SHP1019" }, facilities);
    expect(result.closedStatus).toBe("CANCELLED");
    expect(result.result).toBeNull();
  });

  it("does not offer replacement slots for the fixture's active unload", () => {
    const result = inspectDemoSlots({ shipment: "SHP1002", eta: "14:00" }, facilities);
    expect(result.shipment?.checkin?.unload_start_ts).toBeInstanceOf(Date);
    expect(result.shipment?.checkin?.unload_end_ts).toBeNull();
    expect(result.inProgress).toBe(true);
    expect(result.closedStatus).toBeNull();
    expect(result.result).toBeNull();
  });

  it.each(["dock_in_ts", "unload_start_ts"] as const)(
    "keeps physical work fixed when only %s records its start",
    (timestamp) => {
      const shipments = snapshot.demoShipments();
      const read = vi.spyOn(snapshot, "demoShipments").mockImplementation(() =>
        shipments.map((shipment) =>
          shipment.shipment_id === "SHP1002"
            ? {
                ...shipment,
                status: "WAITING",
                checkin: {
                  ...shipment.checkin!,
                  dock_in_ts: timestamp === "dock_in_ts" ? shipment.checkin!.dock_in_ts : null,
                  unload_start_ts: timestamp === "unload_start_ts" ? shipment.checkin!.unload_start_ts : null,
                },
              }
            : shipment,
        ),
      );
      try {
        const result = inspectDemoSlots({ shipment: "SHP1002" }, facilities);
        expect(result.inProgress).toBe(true);
        expect(result.result).toBeNull();
      } finally {
        read.mockRestore();
      }
    },
  );
});
