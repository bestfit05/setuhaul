/** PostgreSQL-to-engine mapping. This is the engine's only runtime database dependency. */
import { q, type Db } from "@/lib/db";
import type { DockResource, FacilityState } from "./contracts";
import { addMinutes } from "./time-policy";
import { addDays, dayBounds, dayKey } from "./calendar";

/** Slots loaded by default: the operational day of `now` plus the next two days. */
const DEFAULT_WINDOW_DAYS = 3;

interface FacilityRow {
  facility_id: string;
  open_time: string;
  close_time: string;
}
interface RuleRow {
  rule_type: string;
  rule_value: string;
}
interface SlotRow {
  slot_id: string;
  dock_id: string;
  slot_start_ts: Date;
  slot_end_ts: Date;
  slot_status: string;
}
interface EventRow {
  dock_id: string;
  event_type: string;
  event_start_ts: Date;
  event_end_ts: Date | null;
}
interface ReservationRow {
  dock_id: string;
  s: Date;
  e: Date;
  shipment_id: string;
  kind: string;
  request_id: string | null;
}
interface OccupancyRow {
  actual_dock_id: string;
  shipment_id: string;
  started: Date;
  expected_unload_min: number;
}

export async function loadFacilityState(
  facilityId: string,
  now: Date,
  db?: Db,
  window?: { from: Date; to: Date },
): Promise<FacilityState> {
  const today = dayKey(now);
  const from = window?.from ?? dayBounds(today).start;
  const to = window?.to ?? dayBounds(addDays(today, DEFAULT_WINDOW_DAYS - 1)).end;
  const [facility] = await q<FacilityRow>(
    `SELECT facility_id, open_time::text, close_time::text FROM facilities WHERE facility_id = $1`,
    [facilityId],
    db,
  );
  if (!facility) throw new Error(`Unknown facility ${facilityId}`);
  const rules = Object.fromEntries(
    (
      await q<RuleRow>(
        `SELECT rule_type, rule_value FROM facility_rules WHERE facility_id = $1 AND active_flag`,
        [facilityId],
        db,
      )
    ).map((rule) => [rule.rule_type, rule.rule_value]),
  );
  const docks = new Map(
    (
      await q<DockResource>(
        `SELECT dock_id, facility_id, dock_code, dock_type, supports_refrigerated, max_vehicle_weight_kg, dock_status FROM docks WHERE facility_id = $1`,
        [facilityId],
        db,
      )
    ).map((dock) => [dock.dock_id, dock]),
  );

  const slotsByDock: FacilityState["slotsByDock"] = new Map();
  for (const slot of await q<SlotRow>(
    `SELECT slot_id, dock_id, slot_start_ts, slot_end_ts, slot_status FROM appointment_slots
      WHERE facility_id = $1 AND slot_start_ts >= $2 AND slot_start_ts < $3 ORDER BY dock_id, slot_start_ts`,
    [facilityId, from, to],
    db,
  )) {
    const slots = slotsByDock.get(slot.dock_id) ?? [];
    slots.push({
      slot_id: slot.slot_id,
      start: new Date(slot.slot_start_ts),
      end: new Date(slot.slot_end_ts),
      status: slot.slot_status,
    });
    slotsByDock.set(slot.dock_id, slots);
  }

  const outages: FacilityState["outages"] = new Map();
  const events = await q<EventRow>(
    `SELECT e.dock_id, e.event_type, e.event_start_ts, e.event_end_ts FROM dock_status_events e JOIN docks d ON d.dock_id = e.dock_id WHERE d.facility_id = $1 ORDER BY event_start_ts`,
    [facilityId],
    db,
  );
  for (const event of events) {
    if (!["BREAKDOWN", "MAINTENANCE", "MANUAL_BLOCK"].includes(event.event_type)) continue;
    const start = new Date(event.event_start_ts);
    let end = event.event_end_ts ? new Date(event.event_end_ts) : new Date(8.64e15);
    const reopened = events.find(
      (candidate) =>
        candidate.dock_id === event.dock_id &&
        candidate.event_type === "REOPENED" &&
        new Date(candidate.event_start_ts) > start &&
        new Date(candidate.event_start_ts) < end,
    );
    if (reopened) end = new Date(reopened.event_start_ts);
    const dockOutages = outages.get(event.dock_id) ?? [];
    dockOutages.push({ start, end, type: event.event_type });
    outages.set(event.dock_id, dockOutages);
  }

  // Request expiry uses real database time; expired requests never block capacity before cleanup.
  const reservations: FacilityState["reservations"] = new Map();
  for (const reservation of await q<ReservationRow>(
    `SELECT r.dock_id, lower(r.during) AS s, upper(r.during) AS e, r.shipment_id, r.kind, r.request_id FROM reservations r JOIN docks d ON d.dock_id = r.dock_id WHERE d.facility_id = $1 AND r.status = 'ACTIVE' AND (r.expires_at IS NULL OR r.expires_at > now())`,
    [facilityId],
    db,
  )) {
    const claims = reservations.get(reservation.dock_id) ?? [];
    claims.push({
      start: new Date(reservation.s),
      end: new Date(reservation.e),
      shipment_id: reservation.shipment_id,
      kind: reservation.kind,
      request_id: reservation.request_id,
    });
    reservations.set(reservation.dock_id, claims);
  }

  const occupancy: FacilityState["occupancy"] = new Map();
  for (const checkin of await q<OccupancyRow>(
    `SELECT c.actual_dock_id, c.shipment_id, COALESCE(c.unload_start_ts, c.dock_in_ts) AS started, s.expected_unload_min FROM facility_checkins c JOIN shipments s ON s.shipment_id = c.shipment_id WHERE c.facility_id = $1 AND c.actual_dock_id IS NOT NULL AND c.dock_in_ts IS NOT NULL AND c.unload_end_ts IS NULL`,
    [facilityId],
    db,
  )) {
    const start = new Date(checkin.started);
    const planned = addMinutes(start, checkin.expected_unload_min);
    const end = planned > now ? planned : addMinutes(now, 15);
    const actual = occupancy.get(checkin.actual_dock_id) ?? [];
    actual.push({ start, end, shipment_id: checkin.shipment_id });
    occupancy.set(checkin.actual_dock_id, actual);
  }
  return { facility, rules, docks, slotsByDock, outages, reservations, occupancy };
}
