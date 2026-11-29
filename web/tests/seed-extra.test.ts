import { beforeAll, describe, expect, it } from "vitest";
import { getPool, q } from "@/lib/db";
import { findOptions } from "@/domain/booking";
import { seedExtra } from "../scripts/seed-extra";
import { resetDb } from "./helpers";

describe("extra demo data (5–6 Aug)", () => {
  beforeAll(async () => {
    await resetDb();
  });

  it("adds 26 feasible bookings, keeps the snapshot intact, and is idempotent", async () => {
    const before = await q<{ n: number }>(`SELECT count(*)::int AS n FROM shipments WHERE shipment_id LIKE 'SHP1%'`);
    expect(await seedExtra(getPool())).toBe(26);
    expect(await seedExtra(getPool())).toBe(0);

    const after = await q<{ n: number }>(`SELECT count(*)::int AS n FROM shipments WHERE shipment_id LIKE 'SHP1%'`);
    expect(after[0].n).toBe(before[0].n);

    // Every extra booking: right dock type, within the dock's weight limit, unload inside the slot.
    const bad = await q(
      `SELECT s.shipment_id FROM shipments s
         JOIN appointments a ON a.shipment_id = s.shipment_id
         JOIN appointment_slots sl ON sl.slot_id = a.slot_id
         JOIN docks d ON d.dock_id = sl.dock_id
         JOIN vehicles v ON v.vehicle_id = s.vehicle_id
        WHERE s.shipment_id >= 'SHP2501'
          AND (s.load_weight_kg > d.max_vehicle_weight_kg OR s.load_weight_kg > v.capacity_kg
            OR (s.required_dock_type <> 'STANDARD' AND s.required_dock_type <> d.dock_type)
            OR s.temperature_control_required <> d.supports_refrigerated
            OR s.expected_unload_min * 60 > extract(epoch FROM sl.slot_end_ts - sl.slot_start_ts)
            OR sl.facility_id <> s.destination_facility_id)`,
    );
    expect(bad).toEqual([]);

    // One load per driver per day, and every planned arrival leaves the gate buffer before the slot.
    const doubled = await q(
      `SELECT s.driver_id, sl.slot_start_ts::date FROM shipments s JOIN appointments a USING (shipment_id)
         JOIN appointment_slots sl ON sl.slot_id = a.slot_id WHERE s.shipment_id >= 'SHP2501'
        GROUP BY 1, 2 HAVING count(*) > 1`,
    );
    expect(doubled).toEqual([]);
    const tight = await q(
      `SELECT s.shipment_id FROM shipments s JOIN appointments a USING (shipment_id)
         JOIN appointment_slots sl ON sl.slot_id = a.slot_id
        WHERE s.shipment_id >= 'SHP2501' AND s.latest_eta_ts + interval '45 minutes' > sl.slot_start_ts`,
    );
    expect(tight).toEqual([]);

    const overlaps = await q(
      `SELECT 1 FROM reservations a JOIN reservations b ON a.dock_id = b.dock_id AND a.reservation_id < b.reservation_id
        AND a.during && b.during WHERE a.status = 'ACTIVE' AND b.status = 'ACTIVE'`,
    );
    expect(overlaps).toEqual([]);
  });

  it("still lets the engine find same-day options on the snapshot day", async () => {
    expect((await findOptions("SHP1012")).options.length).toBeGreaterThan(0);
  });
});
