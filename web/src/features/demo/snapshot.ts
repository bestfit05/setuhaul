/** Original classroom snapshot only. No live driver identity or operational table is copied into a demo. */
import fixture from "./seed.json";
import { hydrateFacilityState, type SerializedFacilityState } from "@/engine/serialization";
import type { FacilityState } from "@/engine/contracts";
import type { ShipmentContext } from "@/domain/shipment";

type WireShipment = Omit<ShipmentContext, "effective_eta" | "appointment" | "checkin"> & {
  effective_eta: string;
  appointment:
    null | (Omit<NonNullable<ShipmentContext["appointment"]>, "start" | "end"> & { start: string; end: string });
  checkin: null | {
    gate_in_ts: string | null;
    dock_in_ts: string | null;
    unload_start_ts: string | null;
    unload_end_ts: string | null;
    gate_out_ts: string | null;
    queue_state: string | null;
    actual_dock_id: string | null;
  };
};
interface DemoSeed {
  operationalTime: string;
  facilities: Record<string, SerializedFacilityState>;
  shipments: WireShipment[];
  drivers: Record<string, string>;
}
// One trusted build-time boundary: this fixture is generated from the checked-in classroom SQLite package.
const seed = fixture as unknown as DemoSeed;
export const DEMO_NOW = seed.operationalTime;
export const DEMO_BUFFERS = { HIGH: 30, MEDIUM: 45, LOW: 60 };
const date = (value: string | null) => (value ? new Date(value) : null);

export function demoShipments(): ShipmentContext[] {
  return seed.shipments.map((shipment) => ({
    ...shipment,
    effective_eta: new Date(shipment.effective_eta),
    appointment: shipment.appointment && {
      ...shipment.appointment,
      start: new Date(shipment.appointment.start),
      end: new Date(shipment.appointment.end),
    },
    checkin: shipment.checkin && {
      ...shipment.checkin,
      gate_in_ts: date(shipment.checkin.gate_in_ts),
      dock_in_ts: date(shipment.checkin.dock_in_ts),
      unload_start_ts: date(shipment.checkin.unload_start_ts),
      unload_end_ts: date(shipment.checkin.unload_end_ts),
      gate_out_ts: date(shipment.checkin.gate_out_ts),
    },
  }));
}
export function demoFacility(facilityId: string): FacilityState {
  const snapshot = seed.facilities[facilityId];
  if (!snapshot) throw new Error("Unknown demo facility");
  return hydrateFacilityState(snapshot);
}
export function demoDriverName(driverId: string): string {
  return seed.drivers[driverId] ?? driverId;
}
