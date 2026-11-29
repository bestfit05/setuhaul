import { one, q, type Db } from "@/lib/db";
import { hhmm } from "./clock";

export const ACTIVE_APPT = ["PENDING_CONFIRMATION", "CONFIRMED", "IN_PROGRESS"] as const;
export const CLOSED_SHIPMENT = ["COMPLETED", "CANCELLED"] as const;
export const PRIORITY_RANK: Record<string, number> = { CRITICAL: 4, HIGH: 3, NORMAL: 2, LOW: 1 };

export interface ShipmentContext {
  shipment_id: string;
  order_reference: string;
  driver_id: string;
  facility_id: string;
  facility_name: string;
  facility_city: string;
  priority: string;
  required_dock_type: string;
  temperature_control: boolean;
  weight_kg: number;
  unload_min: number;
  status: string;
  product: string;
  customer: string;
  effective_eta: Date;
  eta_source: string;
  eta_confidence: "HIGH" | "MEDIUM" | "LOW";
  appointment: null | {
    appointment_id: string;
    status: string;
    slot_id: string;
    dock_id: string;
    dock_code: string;
    start: Date;
    end: Date;
  };
  checkin: null | {
    gate_in_ts: Date | null;
    dock_in_ts: Date | null;
    unload_start_ts: Date | null;
    unload_end_ts: Date | null;
    gate_out_ts: Date | null;
    queue_state: string | null;
    actual_dock_id: string | null;
  };
}

export function atFacility(s: ShipmentContext) {
  return !!(s.checkin?.gate_in_ts && !s.checkin.gate_out_ts);
}

export async function loadShipment(shipmentId: string, db?: Db): Promise<ShipmentContext | null> {
  const s = await one(
    `SELECT s.*, f.facility_name, f.city AS facility_city, f.default_unload_min,
            e.effective_eta_ts, e.eta_source, e.eta_confidence
       FROM shipments s
       JOIN facilities f ON f.facility_id = s.destination_facility_id
       JOIN v_latest_eta e ON e.shipment_id = s.shipment_id
      WHERE s.shipment_id = $1`,
    [shipmentId],
    db,
  );
  if (!s) return null;
  const a = await one(
    `SELECT a.appointment_id, a.appointment_status, a.slot_id, sl.dock_id, d.dock_code, sl.slot_start_ts, sl.slot_end_ts
       FROM appointments a JOIN appointment_slots sl ON sl.slot_id = a.slot_id JOIN docks d ON d.dock_id = sl.dock_id
      WHERE a.shipment_id = $1 AND a.is_current AND a.appointment_status = ANY($2)`,
    [shipmentId, ACTIVE_APPT],
    db,
  );
  const c = await one("SELECT * FROM facility_checkins WHERE shipment_id = $1", [shipmentId], db);
  return {
    shipment_id: s.shipment_id,
    order_reference: s.order_reference,
    driver_id: s.driver_id,
    facility_id: s.destination_facility_id,
    facility_name: s.facility_name,
    facility_city: s.facility_city,
    priority: s.priority_code,
    required_dock_type: s.required_dock_type,
    temperature_control: s.temperature_control_required,
    weight_kg: s.load_weight_kg,
    unload_min: s.expected_unload_min ?? s.default_unload_min,
    status: s.current_status,
    product: s.product_category,
    customer: s.customer_name,
    effective_eta: new Date(s.effective_eta_ts),
    eta_source: s.eta_source,
    eta_confidence: s.eta_confidence,
    appointment: a && {
      appointment_id: a.appointment_id,
      status: a.appointment_status,
      slot_id: a.slot_id,
      dock_id: a.dock_id,
      dock_code: a.dock_code,
      start: new Date(a.slot_start_ts),
      end: new Date(a.slot_end_ts),
    },
    checkin: c && {
      gate_in_ts: c.gate_in_ts,
      dock_in_ts: c.dock_in_ts,
      unload_start_ts: c.unload_start_ts,
      unload_end_ts: c.unload_end_ts,
      gate_out_ts: c.gate_out_ts,
      queue_state: c.queue_state,
      actual_dock_id: c.actual_dock_id,
    },
  };
}

/** Public, driver-safe view used in tool results and the UI. */
export function shipmentView(s: ShipmentContext) {
  return {
    shipment_id: s.shipment_id,
    order_reference: s.order_reference,
    destination: s.facility_name,
    status: s.status,
    priority: s.priority,
    required_dock_type: s.required_dock_type,
    temperature_control: s.temperature_control,
    load_weight_kg: s.weight_kg,
    expected_unload_min: s.unload_min,
    product: s.product,
    latest_eta: hhmm(s.effective_eta),
    eta_source: s.eta_source,
    eta_confidence: s.eta_confidence,
    current_appointment: s.appointment
      ? {
          appointment_id: s.appointment.appointment_id,
          status: s.appointment.status,
          dock: s.appointment.dock_code,
          window: `${hhmm(s.appointment.start)}-${hhmm(s.appointment.end)}`,
        }
      : null,
    at_facility: atFacility(s),
    yard_state: s.checkin?.queue_state ?? null,
  };
}

export async function activeShipmentsForDriver(driverId: string, db?: Db) {
  return q<{ shipment_id: string }>(
    `SELECT shipment_id FROM shipments WHERE driver_id = $1 AND current_status <> ALL($2) ORDER BY latest_eta_ts`,
    [driverId, CLOSED_SHIPMENT],
    db,
  );
}
