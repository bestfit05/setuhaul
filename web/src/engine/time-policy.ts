/** Engine time policy is pure: callers supply operational time and ETA buffers explicitly. */
import type { ShipmentContext } from "@/domain/shipment";

const IST_OFFSET_MS = 330 * 60_000;

export const addMinutes = (date: Date, minutes: number): Date => new Date(date.getTime() + minutes * 60_000);
export const overlaps = (a0: Date, a1: Date, b0: Date, b1: Date): boolean => a0 < b1 && b0 < a1;
export const formatIstTime = (date: Date): string =>
  new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);

export function wallClockOnOperationalDay(day: Date, time: string): Date {
  const date = new Date(day.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  return new Date(`${date}T${time.slice(0, 5)}:00+05:30`);
}

/** Availability is based on gate arrival or a confidence-buffered ETA, never live GPS. */
export function earliestStart(
  shipment: ShipmentContext,
  now: Date,
  buffers: Record<string, number>,
  driverEarliest?: Date | null,
): Date {
  const atFacility = !!(shipment.checkin?.gate_in_ts && !shipment.checkin.gate_out_ts);
  const eta = atFacility ? now : addMinutes(shipment.effective_eta, buffers[shipment.eta_confidence] ?? 45);
  let earliest = eta > now ? eta : now;
  if (driverEarliest && driverEarliest > earliest) earliest = driverEarliest;
  return earliest;
}

/** ANY loads avoid consuming the scarce reefer resource. */
export function requiredDockTypes(shipment: ShipmentContext, heavyKg: number): Set<string> {
  if (shipment.temperature_control || shipment.required_dock_type === "REEFER") return new Set(["REEFER"]);
  if (shipment.required_dock_type === "HEAVY" || shipment.weight_kg > heavyKg) return new Set(["HEAVY"]);
  if (shipment.required_dock_type === "STANDARD") return new Set(["STANDARD"]);
  return new Set(["STANDARD", "HEAVY"]);
}
