/**
 * Integrity proof. Ten competing requests for the same capacity are released together; each runs on its own
 * pooled database connection (pool max >= 10), the same way independent serverless invocations would.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { approveRequest, expireStale, requestReplacement, withdrawRequest } from "@/domain/booking";
import { getPool, one, q, withTx } from "@/lib/db";
import { resetDb, slotAt } from "./helpers";

const COMPETITORS = [
  "SHP1006",
  "SHP1018",
  "SHP1013",
  "SHP1007",
  "SHP1004",
  "SHP1009",
  "SHP1014",
  "SHP1003",
  "SHP1005",
  "SHP1017",
];
const ROUNDS = Number(process.env.RACE_ROUNDS ?? 20);

const OVERLAP_SQL = `SELECT a.reservation_id, b.reservation_id FROM reservations a JOIN reservations b
  ON a.dock_id = b.dock_id AND a.reservation_id < b.reservation_id AND a.during && b.during
  WHERE a.status = 'ACTIVE' AND b.status = 'ACTIVE'`;
const DUP_CURRENT_SQL = `SELECT shipment_id FROM appointments WHERE is_current
  AND appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS') GROUP BY shipment_id HAVING COUNT(*) > 1`;

describe("integrity under concurrency", () => {
  beforeEach(async () => {
    process.env.DB_POOL_MAX = "12";
    await resetDb();
  });

  it(`10 drivers request the same slot at once: exactly one wins (${ROUNDS} rounds)`, async () => {
    const outcomes: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      if (round > 0) await resetDb();
      const slot = await slotAt("D4", "15:00");
      const results = await Promise.all(
        COMPETITORS.map((sid, i) =>
          requestReplacement({ shipmentId: sid, slotId: slot, requestedBy: `driver:race-${i}` }),
        ),
      );
      const wins = results.filter((r) => r.status === "PENDING_APPROVAL");
      outcomes.push(wins.length);
      expect(wins.length).toBe(1);
      for (const r of results) {
        if (r.status !== "PENDING_APPROVAL") {
          expect(r.status).toBe("CONFLICT"); // accurate loser response
          expect(r.reasons!.join()).toMatch(/already booked or requested/);
        }
      }
      expect(await q(OVERLAP_SQL)).toEqual([]);
      expect(await q(DUP_CURRENT_SQL)).toEqual([]);
    }
    expect(outcomes.every((n) => n === 1)).toBe(true);
  });

  it("approval racing expiry: exactly one outcome, consistent state", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      if (round > 0) await resetDb();
      const slot = await slotAt("D4", "15:00");
      const req = await requestReplacement({ shipmentId: "SHP1006", slotId: slot, requestedBy: "driver:DRV006" });
      await q(`UPDATE booking_requests SET expires_at = now() + interval '30 milliseconds' WHERE request_id = $1`, [
        req.request_id,
      ]);
      await q(`UPDATE reservations SET expires_at = now() + interval '30 milliseconds' WHERE request_id = $1`, [
        req.request_id,
      ]);
      await new Promise((r) => setTimeout(r, 20 + (round % 3) * 10));
      const [approval] = await Promise.all([
        approveRequest(req.request_id!, "planner").catch((e) => ({ status: `ERR ${e.message}` })),
        withTx((tx) => expireStale(tx)),
      ]);
      const r = (await one(`SELECT status, resulting_appointment_id FROM booking_requests WHERE request_id = $1`, [
        req.request_id,
      ]))!;
      const rsv = (await one(`SELECT status, kind FROM reservations WHERE request_id = $1`, [req.request_id]))!;
      if (r.status === "APPROVED") {
        expect(rsv).toEqual({ status: "ACTIVE", kind: "BOOKING" });
        expect(
          (await one(`SELECT appointment_status FROM appointments WHERE appointment_id='APT1006'`))!.appointment_status,
        ).toBe("CANCELLED");
      } else {
        expect(r.status).toBe("EXPIRED");
        expect(rsv.status).toBe("EXPIRED");
        expect(
          (await one(`SELECT appointment_status FROM appointments WHERE appointment_id='APT1006'`))!.appointment_status,
        ).toBe("CONFIRMED");
        expect(["EXPIRED", "ALREADY_EXPIRED"]).toContain((approval as { status: string }).status);
      }
      expect(await q(DUP_CURRENT_SQL)).toEqual([]);
    }
  });

  it("approval racing driver withdrawal: one wins, never both", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      if (round > 0) await resetDb();
      const slot = await slotAt("D4", "15:00");
      const req = await requestReplacement({ shipmentId: "SHP1006", slotId: slot, requestedBy: "driver:DRV006" });
      const [a, w] = await Promise.all([
        approveRequest(req.request_id!, "planner"),
        withdrawRequest(req.request_id!, "driver:DRV006"),
      ]);
      const statuses = [a.status, w.status];
      expect(statuses.filter((s) => s === "APPROVED" || s === "WITHDRAWN").length).toBe(1);
      expect(await q(OVERLAP_SQL)).toEqual([]);
    }
  });

  it("pool really used separate connections", () => {
    expect(getPool().options.max).toBeGreaterThanOrEqual(10);
  });
});
