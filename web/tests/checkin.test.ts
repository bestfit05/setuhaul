import { beforeEach, describe, expect, it } from "vitest";
import { recordCheckin } from "@/domain/checkin";
import {
  approveRequest,
  findOptions,
  proposeAlternative,
  requestCancellation,
  requestReplacement,
} from "@/domain/booking";
import { setDemoClock } from "@/domain/clock";
import { newId, one, q } from "@/lib/db";
import { resetDb, slotAt } from "./helpers";

const at = "2026-08-04T11:00:00+05:30";
const dock = "DOCK-JAI-D4";
const input = { shipmentId: "SHP1004", event: "DOCK_IN", dockId: dock, actor: "planner:test" };

async function clearTarget(dockId = dock) {
  await q(
    `UPDATE reservations SET status = 'RELEASED' WHERE dock_id = $1 AND status = 'ACTIVE' AND shipment_id <> 'SHP1004'`,
    [dockId],
  );
}
async function state() {
  return {
    shipment: await one(`SELECT current_status FROM shipments WHERE shipment_id = 'SHP1004'`),
    checkin: await one(
      `SELECT dock_in_ts, actual_dock_id, queue_state FROM facility_checkins WHERE shipment_id = 'SHP1004'`,
    ),
    appointment: await one(`SELECT appointment_status, slot_id FROM appointments WHERE appointment_id = 'APT1004'`),
    reservations: await q(
      `SELECT reservation_id, dock_id, during::text, status FROM reservations WHERE shipment_id = 'SHP1004' ORDER BY reservation_id`,
    ),
  };
}

beforeEach(async () => {
  await resetDb();
  await setDemoClock(at, "frozen", "test");
  await clearTarget();
});

describe("transactional actual dock-in", () => {
  it("records actual dock/time, ignores a stale future ETA, and replaces the planned reservation atomically", async () => {
    await q(`UPDATE shipments SET latest_eta_ts = '2026-08-04T20:00:00+05:30' WHERE shipment_id = 'SHP1004'`);
    const before = await state();
    await recordCheckin(input);
    const after = await state();
    expect(after.shipment?.current_status).toBe("IN_DOCK");
    expect(after.appointment?.appointment_status).toBe("IN_PROGRESS");
    expect(after.appointment?.slot_id).toBe(before.appointment?.slot_id); // scheduled history stays intact
    expect(after.checkin?.actual_dock_id).toBe(dock);
    expect(new Date(after.checkin!.dock_in_ts).toISOString()).toBe(new Date(at).toISOString());
    const r =
      await q(`SELECT dock_id, lower(during) AS start, upper(during) AS finish, legacy_interval FROM reservations
      WHERE shipment_id = 'SHP1004' AND kind = 'BOOKING' AND status = 'ACTIVE'`);
    expect(r).toHaveLength(1);
    expect(r[0].dock_id).toBe(dock);
    expect(r[0].legacy_interval).toBe(false);
    expect(new Date(r[0].start).toISOString()).toBe(new Date(at).toISOString());
    expect(+new Date(r[0].finish) - +new Date(r[0].start)).toBe(60 * 60_000);
    const snapshots = await state();
    expect((await recordCheckin(input)).recorded).toBe(false);
    expect(await state()).toEqual(snapshots);
  });

  it.each([
    ["DOCK-GGN-D1", "WRONG_FACILITY"],
    ["DOCK-JAI-D5", "INCOMPATIBLE_DOCK"],
    ["DOCK-JAI-D3", "DOCK_OUTAGE"],
    ["DOCK-JAI-D2", "DOCK_OCCUPIED"],
  ])("rejects unsafe assignment to %s and preserves all state", async (dockId, code) => {
    await clearTarget(dockId);
    const before = await state();
    await expect(recordCheckin({ ...input, dockId })).rejects.toMatchObject({ code });
    expect(await state()).toEqual(before);
  });

  it("enforces heavy-load type and then the dock weight limit", async () => {
    await q(`UPDATE shipments SET load_weight_kg = 36000 WHERE shipment_id = 'SHP1004'`);
    await expect(recordCheckin(input)).rejects.toMatchObject({ code: "INCOMPATIBLE_DOCK" });
    await expect(recordCheckin({ ...input, dockId: "DOCK-JAI-D6" })).rejects.toMatchObject({ code: "OVERWEIGHT" });
  });

  it("rejects a full unload that crosses a future reservation", async () => {
    await q(
      `INSERT INTO reservations(reservation_id,dock_id,during,kind,status,shipment_id)
      VALUES ($1,$2,tstzrange('2026-08-04T11:30:00+05:30','2026-08-04T12:30:00+05:30','[)'),'BOOKING','ACTIVE','SHP1006')`,
      [newId("RSV"), dock],
    );
    const before = await state();
    await expect(recordCheckin(input)).rejects.toMatchObject({ code: "DOCK_RESERVED" });
    expect(await state()).toEqual(before);
  });

  it("requires an actual gate-in and warehouse confirmation", async () => {
    await q(`UPDATE facility_checkins SET gate_in_ts = NULL WHERE shipment_id = 'SHP1004'`);
    await expect(recordCheckin(input)).rejects.toMatchObject({ code: "GATE_IN_REQUIRED" });
    await q(`UPDATE facility_checkins SET gate_in_ts = $1 WHERE shipment_id = 'SHP1004'`, [at]);
    await q(`UPDATE appointments SET appointment_status = 'PENDING_CONFIRMATION' WHERE appointment_id = 'APT1004'`);
    await expect(recordCheckin(input)).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  });

  it("rejects a closed slot and an unload past closing", async () => {
    await q(
      `UPDATE appointment_slots SET slot_status = 'BLOCKED' WHERE dock_id = $1 AND slot_start_ts = $2::timestamptz`,
      [dock, at],
    );
    await expect(recordCheckin(input)).rejects.toMatchObject({ code: "DOCK_NOT_OPEN" });
    await setDemoClock("2026-08-04T21:30:00+05:30", "frozen", "test");
    await expect(recordCheckin(input)).rejects.toMatchObject({ code: "OUTSIDE_HOURS" });
  });

  it("serializes two trucks competing for the same actual dock", async () => {
    await q(`UPDATE shipments SET expected_unload_min = 45 WHERE shipment_id = 'SHP1003'`);
    const results = await Promise.allSettled([
      recordCheckin(input),
      recordCheckin({ ...input, shipmentId: "SHP1003" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(
      await q(`SELECT * FROM facility_checkins WHERE actual_dock_id = $1 AND unload_end_ts IS NULL`, [dock]),
    ).toHaveLength(1);
  });

  it("completion releases actual capacity once and cannot manufacture an unstarted unload", async () => {
    await expect(recordCheckin({ ...input, event: "UNLOAD_DONE" })).rejects.toMatchObject({ code: "DOCK_IN_REQUIRED" });
    await recordCheckin(input);
    await recordCheckin({ ...input, event: "UNLOAD_DONE" });
    expect((await recordCheckin({ ...input, event: "UNLOAD_DONE" })).recorded).toBe(false);
    expect(
      await one(`SELECT 1 FROM reservations WHERE shipment_id = 'SHP1004' AND status = 'ACTIVE' AND kind = 'BOOKING'`),
    ).toBeNull();
    expect((await state()).appointment?.appointment_status).toBe("COMPLETED");
  });
});

describe("in-progress work is fixed", () => {
  it("blocks driver reschedule, planner proposal and cancellation without changing actual occupancy", async () => {
    await recordCheckin(input);
    const before = await state();
    const slotId = await slotAt("D1", "14:00");
    expect((await requestReplacement({ shipmentId: input.shipmentId, slotId, requestedBy: "test" })).status).toBe(
      "NOT_FEASIBLE",
    );
    expect((await proposeAlternative({ shipmentId: input.shipmentId, slotId, actor: "test" })).status).toBe(
      "NOT_FEASIBLE",
    );
    expect(
      (await requestCancellation({ shipmentId: input.shipmentId, requestedBy: "test", reason: "changed plan" })).status,
    ).toBe("NOT_FEASIBLE");
    expect(await state()).toEqual(before);
  });

  it("approval rechecks physical unloading even when shipment status is stale", async () => {
    const options = await findOptions(input.shipmentId);
    const request = await requestReplacement({
      shipmentId: input.shipmentId,
      slotId: options.options[0].slot_id,
      requestedBy: "test",
    });
    expect(request.status).toBe("PENDING_APPROVAL");
    // Models a dock-start event arriving after a prior request: approval cannot move physical work.
    await q(
      `UPDATE facility_checkins SET dock_in_ts = $1, unload_start_ts = $1, actual_dock_id = $2 WHERE shipment_id = 'SHP1004'`,
      [at, dock],
    );
    const before = await state();
    const actualBookings = await q(
      `SELECT reservation_id, dock_id, during::text FROM reservations WHERE shipment_id = 'SHP1004' AND kind = 'BOOKING' AND status = 'ACTIVE' ORDER BY reservation_id`,
    );
    const approved = await approveRequest(request.request_id!, "test");
    expect(approved.status).toBe("CONFLICT");
    expect(approved.reasons?.join(" ")).toMatch(/in-progress/);
    const after = await state();
    expect(after.shipment).toEqual(before.shipment);
    expect(after.appointment).toEqual(before.appointment);
    expect(
      await q(
        `SELECT reservation_id, dock_id, during::text FROM reservations WHERE shipment_id = 'SHP1004' AND kind = 'BOOKING' AND status = 'ACTIVE' ORDER BY reservation_id`,
      ),
    ).toEqual(actualBookings);
  });
});
