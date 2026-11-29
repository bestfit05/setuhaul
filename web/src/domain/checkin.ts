/**
 * Actual yard movements. Dock-in validates physical capacity at the observed arrival time,
 * then records the check-in, appointment and actual service reservation in one transaction.
 * Scheduled appointments remain the historical plan; actual_dock_id records where work occurs.
 */
import { lockDocks, newId, one, q, withTx, type Db } from "@/lib/db";
import { audit } from "./audit";
import { DomainError, expireStale } from "./booking";
import { addMin, demoNow, resolveTime } from "./clock";
import { loadFacilityState, requiredDockTypes } from "./feasibility";
import { CLOSED_SHIPMENT, loadShipment, type ShipmentContext } from "./shipment";

export type CheckinEvent = "GATE_IN" | "DOCK_IN" | "UNLOAD_DONE";
export interface CheckinInput {
  shipmentId: string;
  event: string;
  dockId?: string | null;
  actor: string;
}

const overlaps = (a0: Date, a1: Date, b0: Date, b1: Date) => a0 < b1 && b0 < a1;

/** Actual unloading may start within an open slot; unlike a future booking it needs no ETA buffer. */
async function validateActualDock(tx: Db, s: ShipmentContext, dockId: string, now: Date) {
  const st = await loadFacilityState(s.facility_id, now, tx);
  const dock = st.docks.get(dockId);
  if (!dock) throw new DomainError("WRONG_FACILITY", "Choose a dock at the shipment's destination facility");
  if (
    !requiredDockTypes(s, Number(st.rules.HEAVY_DOCK_REQUIRED_KG ?? 25000)).has(dock.dock_type) ||
    (s.temperature_control && !dock.supports_refrigerated)
  ) {
    throw new DomainError("INCOMPATIBLE_DOCK", "This dock cannot accept the shipment's load type");
  }
  if (s.weight_kg > dock.max_vehicle_weight_kg)
    throw new DomainError("OVERWEIGHT", "The load exceeds this dock's weight limit");
  const end = addMin(now, s.unload_min);
  if (
    now < resolveTime(st.facility.open_time.slice(0, 5), now) ||
    now > resolveTime(st.rules.LAST_NEW_START_TIME ?? st.facility.close_time.slice(0, 5), now) ||
    end > resolveTime(st.facility.close_time.slice(0, 5), now)
  ) {
    throw new DomainError("OUTSIDE_HOURS", "The full unload must fit inside facility operating hours");
  }
  if (dock.dock_status !== "ACTIVE") throw new DomainError("DOCK_NOT_OPEN", "This dock is not active");
  if ((st.outages.get(dockId) ?? []).some((o) => overlaps(now, end, o.start, o.end))) {
    throw new DomainError("DOCK_OUTAGE", "A breakdown, maintenance or block overlaps this unload");
  }
  // Cover the actual interval, including a mid-slot arrival, with consecutive OPEN slots.
  let coveredUntil = now;
  for (const slot of st.slotsByDock.get(dockId) ?? []) {
    if (slot.end <= coveredUntil || slot.start >= end) continue;
    if (slot.start > coveredUntil || slot.status !== "OPEN") break;
    coveredUntil = slot.end;
    if (coveredUntil >= end) break;
  }
  if (coveredUntil < end) throw new DomainError("DOCK_NOT_OPEN", "Open dock time does not cover the full unload");
  if (
    (st.reservations.get(dockId) ?? []).some(
      (r) => r.shipment_id !== s.shipment_id && overlaps(now, end, r.start, r.end),
    )
  ) {
    throw new DomainError("DOCK_RESERVED", "Another shipment has reserved this dock during the unload");
  }
  // Physical use has no assumed end: an overrun remains occupied until staff records completion.
  const occupied = await one(
    `SELECT shipment_id FROM facility_checkins
    WHERE actual_dock_id = $1 AND shipment_id <> $2 AND dock_in_ts IS NOT NULL AND unload_end_ts IS NULL LIMIT 1`,
    [dockId, s.shipment_id],
    tx,
  );
  if (occupied) throw new DomainError("DOCK_OCCUPIED", "Another truck is still physically unloading at this dock");
  return end;
}

export async function recordCheckin(input: CheckinInput) {
  if (!["GATE_IN", "DOCK_IN", "UNLOAD_DONE"].includes(input.event)) throw new DomainError("BAD_EVENT", "Unknown event");
  try {
    return await withTx(async (tx) => {
      const peek = await one(
        `SELECT destination_facility_id FROM shipments WHERE shipment_id = $1`,
        [input.shipmentId],
        tx,
      );
      if (!peek) throw new DomainError("NOT_FOUND", "Unknown shipment");
      const existingDocks = await q<{ dock_id: string }>(
        `SELECT dock_id FROM reservations WHERE shipment_id = $1 AND status = 'ACTIVE'
        UNION SELECT sl.dock_id FROM appointments a JOIN appointment_slots sl USING(slot_id) WHERE a.shipment_id = $1 AND a.is_current
        UNION SELECT actual_dock_id FROM facility_checkins WHERE shipment_id = $1 AND actual_dock_id IS NOT NULL`,
        [input.shipmentId],
        tx,
      );
      // Match booking's dock-before-row lock order; sorted locks also protect moving an actual reservation.
      await lockDocks(tx, [...existingDocks.map((d) => d.dock_id), ...(input.dockId ? [input.dockId] : [])]);
      await one(`SELECT shipment_id FROM shipments WHERE shipment_id = $1 FOR UPDATE`, [input.shipmentId], tx);
      const s = (await loadShipment(input.shipmentId, tx))!;
      const now = await demoNow(tx);
      const before = await one(
        `SELECT * FROM facility_checkins WHERE shipment_id = $1 FOR UPDATE`,
        [s.shipment_id],
        tx,
      );
      if (before && before.facility_id !== s.facility_id)
        throw new DomainError("WRONG_FACILITY", "The arrival belongs to another facility");
      const done = !!s.checkin?.unload_end_ts;
      if (input.event === "UNLOAD_DONE" && done)
        return { recorded: false, event: input.event, shipmentId: s.shipment_id };
      if ((CLOSED_SHIPMENT as readonly string[]).includes(s.status))
        throw new DomainError("SHIPMENT_CLOSED", `Shipment is ${s.status}`);

      if (input.event === "GATE_IN") {
        if (s.checkin?.gate_in_ts) return { recorded: false, event: input.event, shipmentId: s.shipment_id };
        const arrival =
          s.appointment && now < s.appointment.start
            ? "EARLY"
            : s.appointment && +now === +s.appointment.start
              ? "ON_TIME"
              : "LATE";
        await q(
          `INSERT INTO facility_checkins(checkin_id,shipment_id,facility_id,gate_in_ts,yard_queue_enter_ts,arrival_state,queue_state,updated_at)
          VALUES ($1,$2,$3,$4,$4,$5,$6,$4)
          ON CONFLICT (shipment_id) DO UPDATE SET gate_in_ts = EXCLUDED.gate_in_ts, yard_queue_enter_ts = EXCLUDED.gate_in_ts,
            arrival_state = EXCLUDED.arrival_state, queue_state = EXCLUDED.queue_state, updated_at = EXCLUDED.updated_at`,
          [
            newId("CHK"),
            s.shipment_id,
            s.facility_id,
            now,
            arrival,
            arrival === "EARLY" ? "WAITING_EARLY" : "WAITING_LATE",
          ],
          tx,
        );
        await q(
          `UPDATE shipments SET current_status = 'WAITING', updated_at = $2 WHERE shipment_id = $1`,
          [s.shipment_id, now],
          tx,
        );
      } else if (input.event === "DOCK_IN") {
        if (!input.dockId) throw new DomainError("DOCK_REQUIRED", "Choose the dock");
        if (!s.checkin?.gate_in_ts || s.checkin.gate_out_ts)
          throw new DomainError("GATE_IN_REQUIRED", "Record gate-in before assigning a dock");
        if (s.checkin.dock_in_ts && !done) {
          if (s.checkin.actual_dock_id === input.dockId)
            return { recorded: false, event: input.event, shipmentId: s.shipment_id };
          throw new DomainError("ALREADY_IN_DOCK", "Complete the current unload before moving this truck");
        }
        if (!s.appointment || s.appointment.status !== "CONFIRMED")
          throw new DomainError(
            "CONFIRMATION_REQUIRED",
            "A confirmed warehouse appointment is required before dock-in",
          );
        await expireStale(tx, { shipmentId: s.shipment_id });
        if (
          await one(
            `SELECT request_id FROM booking_requests WHERE shipment_id = $1 AND status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER') LIMIT 1`,
            [s.shipment_id],
            tx,
          )
        ) {
          throw new DomainError("PENDING_DECISION", "Resolve the pending booking request before dock-in");
        }
        // Expired holds on the chosen dock must not survive to the database exclusion check.
        await expireStale(tx, { dockIds: [input.dockId] });
        const end = await validateActualDock(tx, s, input.dockId, now);
        await q(
          `UPDATE reservations SET status = 'RELEASED', released_at = now()
          WHERE shipment_id = $1 AND kind = 'BOOKING' AND status = 'ACTIVE'`,
          [s.shipment_id],
          tx,
        );
        await q(
          `INSERT INTO reservations(reservation_id,dock_id,during,kind,status,shipment_id,appointment_id,legacy_interval)
          VALUES ($1,$2,tstzrange($3,$4,'[)'),'BOOKING','ACTIVE',$5,$6,FALSE)`,
          [newId("RSV"), input.dockId, now, end, s.shipment_id, s.appointment.appointment_id],
          tx,
        );
        await q(
          `UPDATE facility_checkins SET dock_in_ts = $2, unload_start_ts = $2, actual_dock_id = $3, queue_state = 'IN_DOCK', updated_at = $2 WHERE shipment_id = $1`,
          [s.shipment_id, now, input.dockId],
          tx,
        );
        await q(
          `UPDATE shipments SET current_status = 'IN_DOCK', updated_at = $2 WHERE shipment_id = $1`,
          [s.shipment_id, now],
          tx,
        );
        await q(
          `UPDATE appointments SET appointment_status = 'IN_PROGRESS', updated_at = now() WHERE appointment_id = $1`,
          [s.appointment.appointment_id],
          tx,
        );
      } else {
        if (!s.checkin?.dock_in_ts || !s.checkin.actual_dock_id)
          throw new DomainError("DOCK_IN_REQUIRED", "Record dock-in before completing unloading");
        await q(
          `UPDATE facility_checkins SET unload_end_ts = $2, gate_out_ts = $2, queue_state = 'COMPLETED', updated_at = $2 WHERE shipment_id = $1`,
          [s.shipment_id, now],
          tx,
        );
        await q(
          `UPDATE shipments SET current_status = 'COMPLETED', updated_at = $2 WHERE shipment_id = $1`,
          [s.shipment_id, now],
          tx,
        );
        await q(
          `UPDATE appointments SET appointment_status = 'COMPLETED', updated_at = now() WHERE shipment_id = $1 AND is_current AND appointment_status = 'IN_PROGRESS'`,
          [s.shipment_id],
          tx,
        );
        await q(
          `UPDATE reservations SET status = 'RELEASED', released_at = now() WHERE shipment_id = $1 AND status = 'ACTIVE' AND kind = 'BOOKING'`,
          [s.shipment_id],
          tx,
        );
      }
      await audit(tx, {
        actor: input.actor,
        action: `CHECKIN_${input.event}`,
        entityType: "shipment",
        entityId: s.shipment_id,
        before,
        after: { event: input.event, dockId: input.dockId ?? s.checkin?.actual_dock_id ?? null, at: now },
      });
      return { recorded: true, event: input.event, shipmentId: s.shipment_id };
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23P01")
      throw new DomainError(
        "DOCK_RESERVED",
        "This dock was reserved by another shipment; refresh and choose another dock",
      );
    throw e;
  }
}
