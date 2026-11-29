/**
 * Slot calendar persistence. Future days are materialised from `dock_slot_templates` on demand and by the daily
 * job, idempotently (deterministic slot ids + a unique index on dock and start). A day that already has slots for
 * a dock — such as the supplied 4 Aug snapshot — is never altered.
 */
import { q, type Db } from "@/lib/db";
import { dayBounds, projectDaySlots, type SlotTemplate } from "@/engine";

/** How far ahead the planner can be opened and the daily job keeps slots ready. */
export const CALENDAR_HORIZON_DAYS = 14;

/**
 * Each dock's daily pattern. A dock without a stored template (e.g. a database migrated before its seed data was
 * imported) gets one derived from the slots it already has, so a fresh install still has a working calendar.
 */
export async function loadSlotTemplates(facilityId: string, db?: Db): Promise<SlotTemplate[]> {
  return q<SlotTemplate>(
    `SELECT t.dock_id, t.first_start::text AS first_start, t.last_end::text AS last_end, t.slot_minutes
       FROM dock_slot_templates t JOIN docks d ON d.dock_id = t.dock_id
      WHERE d.facility_id = $1 AND t.active
     UNION ALL
     SELECT s.dock_id,
            min((s.slot_start_ts AT TIME ZONE 'Asia/Kolkata')::time)::text,
            max((s.slot_end_ts AT TIME ZONE 'Asia/Kolkata')::time)::text,
            round(min(extract(epoch FROM s.slot_end_ts - s.slot_start_ts)) / 60)::int
       FROM appointment_slots s
      WHERE s.facility_id = $1 AND NOT EXISTS (SELECT 1 FROM dock_slot_templates t WHERE t.dock_id = s.dock_id)
        AND s.slot_start_ts < (SELECT min(slot_start_ts) + interval '1 day' FROM appointment_slots WHERE dock_id = s.dock_id)
      GROUP BY s.dock_id
     ORDER BY 1`,
    [facilityId],
    db,
  );
}

/** Make sure every active dock of the facility has slots on each given day. Returns how many slots were added. */
export async function ensureSlotCalendar(facilityId: string, days: readonly string[], db?: Db): Promise<number> {
  const templates = await loadSlotTemplates(facilityId, db);
  let added = 0;
  for (const day of days) {
    const { start, end } = dayBounds(day);
    const existing = new Set(
      (
        await q<{ dock_id: string }>(
          `SELECT DISTINCT dock_id FROM appointment_slots
            WHERE facility_id = $1 AND slot_start_ts >= $2 AND slot_start_ts < $3`,
          [facilityId, start, end],
          db,
        )
      ).map((row) => row.dock_id),
    );
    const rows = templates
      .filter((t) => !existing.has(t.dock_id))
      .flatMap((t) => projectDaySlots(t, day).map((slot) => ({ ...slot, dock_id: t.dock_id })));
    if (!rows.length) continue;
    const inserted = await q(
      `INSERT INTO appointment_slots (slot_id, facility_id, dock_id, slot_start_ts, slot_end_ts, slot_status, created_at)
       SELECT id, $1, dock, s, e, 'OPEN', now()
         FROM unnest($2::text[], $3::text[], $4::timestamptz[], $5::timestamptz[]) AS t(id, dock, s, e)
       ON CONFLICT DO NOTHING
       RETURNING slot_id`,
      [
        facilityId,
        rows.map((r) => r.slot_id),
        rows.map((r) => r.dock_id),
        rows.map((r) => r.start),
        rows.map((r) => r.end),
      ],
      db,
    );
    added += inserted.length;
  }
  return added;
}
