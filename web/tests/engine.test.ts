import { describe, expect, it } from "vitest";
import {
  evaluateCandidate,
  hydrateFacilityState,
  rankOptions,
  searchInState,
  serializeFacilityState,
  type FacilityState,
  type SerializedFacilityState,
} from "@/engine";
import type { ShipmentContext } from "@/domain/shipment";

const time = (hhmm: string) => new Date(`2026-08-04T${hhmm}:00+05:30`);
const buffers = { HIGH: 30, MEDIUM: 45, LOW: 60 };

function fixture(): { state: FacilityState; shipment: ShipmentContext } {
  return {
    state: {
      facility: { facility_id: "FAC-JAI-01", open_time: "06:00:00", close_time: "22:00:00" },
      rules: { LAST_NEW_START_TIME: "21:00", HEAVY_DOCK_REQUIRED_KG: "25000" },
      docks: new Map([
        [
          "D1",
          {
            dock_id: "D1",
            facility_id: "FAC-JAI-01",
            dock_code: "D1",
            dock_type: "STANDARD",
            supports_refrigerated: false,
            max_vehicle_weight_kg: 20000,
            dock_status: "ACTIVE",
          },
        ],
      ]),
      slotsByDock: new Map([
        [
          "D1",
          [
            { slot_id: "SLOT-12", start: time("12:00"), end: time("13:00"), status: "OPEN" },
            { slot_id: "SLOT-13", start: time("13:00"), end: time("14:00"), status: "OPEN" },
          ],
        ],
      ]),
      outages: new Map(),
      reservations: new Map(),
      occupancy: new Map(),
    },
    shipment: {
      shipment_id: "SHP-DEMO",
      order_reference: "ORD-DEMO",
      driver_id: "DRV-DEMO",
      facility_id: "FAC-JAI-01",
      facility_name: "Jaipur",
      facility_city: "Jaipur",
      priority: "NORMAL",
      required_dock_type: "STANDARD",
      temperature_control: false,
      weight_kg: 10000,
      unload_min: 45,
      status: "IN_TRANSIT",
      product: "demo load",
      customer: "demo customer",
      effective_eta: time("10:00"),
      eta_source: "DRIVER",
      eta_confidence: "HIGH",
      appointment: null,
      checkin: null,
    },
  };
}

describe("pure slot-allotment engine", () => {
  it("rejects another facility even when the dock and interval otherwise fit", () => {
    const { state, shipment } = fixture();
    shipment.facility_id = "FAC-GGN-01";
    const result = evaluateCandidate(state, shipment, "D1", 0, time("10:30"), null, new Set());
    expect(result.option).toBeNull();
    expect(result.failed).toContain("F1");
  });

  it("rejects an open slot before facility opening even when arrival and capacity permit it", () => {
    const { state, shipment } = fixture();
    state.slotsByDock.set("D1", [
      { slot_id: "MISCONFIGURED", start: time("05:00"), end: time("06:00"), status: "OPEN" },
    ]);
    const result = evaluateCandidate(state, shipment, "D1", 0, time("04:00"), null, new Set());
    expect(result.option).toBeNull();
    expect(result.failed).toEqual(["F9"]);
  });

  it("allows the exact opening boundary and rejects a gap in required unload coverage", () => {
    const { state, shipment } = fixture();
    state.slotsByDock.set("D1", [{ slot_id: "OPENING", start: time("06:00"), end: time("07:00"), status: "OPEN" }]);
    expect(evaluateCandidate(state, shipment, "D1", 0, time("05:30"), null, new Set()).option).not.toBeNull();
    shipment.unload_min = 75;
    state.slotsByDock.get("D1")!.push({ slot_id: "GAP", start: time("07:15"), end: time("08:15"), status: "OPEN" });
    expect(evaluateCandidate(state, shipment, "D1", 0, time("05:30"), null, new Set()).failed).toContain("F8");
  });

  it("exempts only the request being rechecked, never another shipment's reservation", () => {
    const { state, shipment } = fixture();
    state.reservations.set("D1", [
      {
        start: time("12:00"),
        end: time("12:45"),
        shipment_id: shipment.shipment_id,
        kind: "REQUEST",
        request_id: "OWN",
      },
    ]);
    expect(evaluateCandidate(state, shipment, "D1", 0, time("10:30"), null, new Set(), "OWN").option).not.toBeNull();
    state.reservations
      .get("D1")!
      .push({ start: time("12:00"), end: time("13:00"), shipment_id: "OTHER", kind: "REQUEST", request_id: "OTHER" });
    expect(evaluateCandidate(state, shipment, "D1", 0, time("10:30"), null, new Set(), "OWN").failed).toContain("F10");
  });

  it("produces stable ranked options without changing the snapshot or caller-owned list", () => {
    const { state, shipment } = fixture();
    const result = searchInState(state, shipment, time("09:40"), buffers, { limit: 10 });
    expect(result.options.map((option) => option.slot_id)).toEqual(["SLOT-12", "SLOT-13"]);
    const reversed = [...result.options].reverse();
    expect(rankOptions(reversed)).toEqual(result.options);
    expect(reversed[0].slot_id).toBe("SLOT-13");
    expect(searchInState(state, shipment, time("09:40"), buffers, { limit: 10 })).toEqual(result);
    expect(state.reservations.size).toBe(0);
    expect(state.slotsByDock.get("D1")).toHaveLength(2);
  });

  it("round-trips a JSONB snapshot with real dates/maps and preserves independent demo state", () => {
    const { state, shipment } = fixture();
    state.outages.set("D1", [{ start: time("13:00"), end: time("14:00"), type: "MAINTENANCE" }]);
    state.reservations.set("D1", [
      { start: time("14:00"), end: time("15:00"), shipment_id: "OTHER", kind: "BOOKING", request_id: null },
    ]);
    state.occupancy.set("D1", [{ start: time("09:00"), end: time("10:00"), shipment_id: "TRUCK" }]);
    const json: SerializedFacilityState = JSON.parse(JSON.stringify(serializeFacilityState(state)));
    const hydrated = hydrateFacilityState(json);
    expect(hydrated.slotsByDock).toBeInstanceOf(Map);
    expect(hydrated.slotsByDock.get("D1")![0].start).toBeInstanceOf(Date);
    expect(searchInState(hydrated, shipment, time("09:40"), buffers)).toEqual(
      searchInState(state, shipment, time("09:40"), buffers),
    );
    hydrated.docks.get("D1")!.dock_status = "CLOSED";
    hydrated.reservations
      .get("D1")!
      .push({ start: time("12:00"), end: time("13:00"), shipment_id: "DEMO", kind: "REQUEST", request_id: "DEMO" });
    expect(state.docks.get("D1")!.dock_status).toBe("ACTIVE");
    expect(state.reservations.get("D1")).toHaveLength(1);
  });
});
