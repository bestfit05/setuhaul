/** Live board inputs: the operational database, as changed by real conversations and planner decisions. */
import "server-only";
import { q } from "@/lib/db";
import { demoNow } from "@/domain/clock";
import { getSetting } from "@/domain/settings";
import { loadShipment, type ShipmentContext } from "@/domain/shipment";
import { CALENDAR_HORIZON_DAYS, ensureSlotCalendar, loadSlotTemplates } from "@/domain/slot-calendar";
import { addDays, dayBounds, dayKey, loadFacilityState, projectDaySlots } from "@/engine";
import type { BoardInputs } from "./board";

export async function liveBoardInputs(opts: {
  facilityId: string;
  facilities: { id: string; name: string }[];
  day?: string;
  /** Read-only visitors never write; their future days are projected in memory instead of materialised. */
  canWrite: boolean;
}): Promise<BoardInputs> {
  const now = await demoNow();
  const today = dayKey(now);
  const day = opts.day ?? today;
  if (opts.canWrite && day >= today && day <= addDays(today, CALENDAR_HORIZON_DAYS))
    await ensureSlotCalendar(opts.facilityId, [day]);

  const { start, end } = dayBounds(day);
  const state = await loadFacilityState(opts.facilityId, now, undefined, { from: start, to: end });
  if ([...state.docks.keys()].some((dockId) => !(state.slotsByDock.get(dockId) ?? []).length)) {
    for (const template of await loadSlotTemplates(opts.facilityId)) {
      if (!(state.slotsByDock.get(template.dock_id) ?? []).length)
        state.slotsByDock.set(template.dock_id, projectDaySlots(template, day));
    }
  }

  const ids = await q<{ shipment_id: string }>(
    `SELECT shipment_id FROM shipments WHERE destination_facility_id = $1 ORDER BY latest_eta_ts`,
    [opts.facilityId],
  );
  const shipments = (await Promise.all(ids.map((row) => loadShipment(row.shipment_id)))).filter(
    (s): s is ShipmentContext => !!s,
  );
  const drivers = await q<{ driver_id: string; driver_name: string }>(`SELECT driver_id, driver_name FROM drivers`);
  const open = await q<{ request_id: string; status: string }>(
    `SELECT request_id, status FROM booking_requests WHERE status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER')`,
  );
  // "Changed" = rebooked through an approved request, or an ETA reported through the assistant (ids "ETA-…";
  // the supplied seed rows are "ETA001…").
  const changed = await q<{ shipment_id: string }>(
    `SELECT shipment_id FROM booking_requests WHERE status = 'APPROVED'
     UNION SELECT shipment_id FROM eta_updates WHERE eta_update_id LIKE 'ETA-%'`,
  );
  const policy = await getSetting("booking_policy");

  return {
    source: "live",
    facility: opts.facilities.find((f) => f.id === opts.facilityId)!,
    facilities: opts.facilities,
    day,
    today,
    now,
    state,
    shipments,
    driverNames: Object.fromEntries(drivers.map((d) => [d.driver_id, d.driver_name])),
    requests: Object.fromEntries(open.map((r) => [r.request_id, r.status])),
    buffers: policy.eta_buffer_min,
    changed: new Set(changed.map((r) => r.shipment_id)),
  };
}
