import { beforeEach, describe, expect, it } from "vitest";
import {
  acceptProposal,
  approveCancellation,
  approveRequest,
  findOptions,
  proposeAlternative,
  rejectRequest,
  requestCancellation,
  requestReplacement,
  withdrawRequest,
} from "@/domain/booking";
import { one, q } from "@/lib/db";
import { resetDb, slotAt } from "./helpers";

async function appt(id: string) {
  return one(`SELECT appointment_status, is_current FROM appointments WHERE appointment_id = $1`, [id]);
}

describe("booking lifecycle", () => {
  beforeEach(resetDb);

  it("request -> planner approval replaces APT1006 and keeps history", async () => {
    const opt = (await findOptions("SHP1006")).options[0];
    const req = await requestReplacement({ shipmentId: "SHP1006", slotId: opt.slot_id, requestedBy: "driver:DRV006" });
    expect(req.status).toBe("PENDING_APPROVAL");
    expect(await appt("APT1006")).toEqual({ appointment_status: "CONFIRMED", is_current: true }); // old kept while pending

    const res = await approveRequest(req.request_id!, "planner-test");
    expect(res.status).toBe("APPROVED");
    expect(await appt("APT1006")).toEqual({ appointment_status: "CANCELLED", is_current: false });
    const created = await one(
      `SELECT appointment_status, is_current, replaced_appointment_id FROM appointments WHERE appointment_id = $1`,
      [res.appointment_id],
    );
    expect(created).toEqual({ appointment_status: "CONFIRMED", is_current: true, replaced_appointment_id: "APT1006" });
    const rsv = await one(`SELECT kind, status FROM reservations WHERE appointment_id = $1`, [res.appointment_id]);
    expect(rsv).toEqual({ kind: "BOOKING", status: "ACTIVE" });
  });

  it("showing options never creates holds", async () => {
    await findOptions("SHP1017");
    await findOptions("SHP1017", { limit: 20 });
    expect((await one(`SELECT COUNT(*)::int n FROM reservations WHERE kind = 'REQUEST'`))!.n).toBe(0);
  });

  it("rejection needs a reason and leaves the old booking", async () => {
    const opt = (await findOptions("SHP1006")).options[0];
    const req = await requestReplacement({ shipmentId: "SHP1006", slotId: opt.slot_id, requestedBy: "driver:DRV006" });
    await expect(rejectRequest(req.request_id!, "planner", "  ")).rejects.toThrow();
    expect((await rejectRequest(req.request_id!, "planner", "No labour at 12:00")).status).toBe("REJECTED");
    expect(await appt("APT1006")).toEqual({ appointment_status: "CONFIRMED", is_current: true });
    expect((await one(`SELECT status FROM reservations WHERE request_id = $1`, [req.request_id]))!.status).toBe(
      "RELEASED",
    );
  });

  it("a requested interval is not offered to another truck, and a second request conflicts", async () => {
    const opt = (await findOptions("SHP1006")).options[0];
    await requestReplacement({ shipmentId: "SHP1006", slotId: opt.slot_id, requestedBy: "driver:DRV006" });
    const other = await findOptions("SHP1012", { limit: 50 });
    expect(other.options.some((o) => o.slot_id === opt.slot_id)).toBe(false);
    const clash = await requestReplacement({
      shipmentId: "SHP1012",
      slotId: opt.slot_id,
      requestedBy: "driver:DRV012",
    });
    expect(clash.status).toBe("CONFLICT");
    expect(clash.alternatives!.length).toBeGreaterThan(0);
  });

  it("expired request no longer blocks capacity even before any cleanup job, and approval after expiry fails", async () => {
    const opt = (await findOptions("SHP1006")).options[0];
    const req = await requestReplacement({ shipmentId: "SHP1006", slotId: opt.slot_id, requestedBy: "driver:DRV006" });
    await q(`UPDATE booking_requests SET expires_at = now() - interval '1 second' WHERE request_id = $1`, [
      req.request_id,
    ]);
    await q(`UPDATE reservations SET expires_at = now() - interval '1 second' WHERE request_id = $1`, [req.request_id]);
    expect((await findOptions("SHP1012", { limit: 50 })).options.some((o) => o.slot_id === opt.slot_id)).toBe(true);
    expect((await approveRequest(req.request_id!, "planner")).status).toBe("EXPIRED");
    expect(await appt("APT1006")).toEqual({ appointment_status: "CONFIRMED", is_current: true });
    const msg = await one(`SELECT body FROM outbound_messages WHERE caused_by = $1`, [req.request_id]);
    expect(msg).toBeNull(); // no conversation thread linked in this unit test, so nothing to notify
  });

  it("an outage logged after the request makes approval a CONFLICT, not a forced booking", async () => {
    const opt = (await findOptions("SHP1006")).options[0];
    const req = await requestReplacement({ shipmentId: "SHP1006", slotId: opt.slot_id, requestedBy: "driver:DRV006" });
    await q(
      `INSERT INTO dock_status_events VALUES ('DEVT-T1',$1,'BREAKDOWN','2026-08-04T11:30:00+05:30','2026-08-04T16:00:00+05:30','Door motor',now())`,
      [opt.dock_id],
    );
    const res = await approveRequest(req.request_id!, "planner");
    expect(res.status).toBe("CONFLICT");
    expect(res.reasons!.join()).toMatch(/breakdown/);
    expect(await appt("APT1006")).toEqual({ appointment_status: "CONFIRMED", is_current: true });
  });

  it("a newer selection supersedes the shipment's previous pending request", async () => {
    const [a, b] = (await findOptions("SHP1006")).options;
    const r1 = await requestReplacement({ shipmentId: "SHP1006", slotId: a.slot_id, requestedBy: "driver:DRV006" });
    const r2 = await requestReplacement({ shipmentId: "SHP1006", slotId: b.slot_id, requestedBy: "driver:DRV006" });
    expect((await one(`SELECT status FROM booking_requests WHERE request_id=$1`, [r1.request_id]))!.status).toBe(
      "WITHDRAWN",
    );
    expect(r2.status).toBe("PENDING_APPROVAL");
  });

  it("idempotency key returns the same request on retry", async () => {
    const opt = (await findOptions("SHP1006")).options[0];
    const r1 = await requestReplacement({
      shipmentId: "SHP1006",
      slotId: opt.slot_id,
      requestedBy: "driver:DRV006",
      idempotencyKey: "k1",
    });
    const r2 = await requestReplacement({
      shipmentId: "SHP1006",
      slotId: opt.slot_id,
      requestedBy: "driver:DRV006",
      idempotencyKey: "k1",
    });
    expect(r2).toMatchObject({ status: "DUPLICATE", request_id: r1.request_id });
  });

  it("planner alternative returns to driver; acceptance commits, withdrawal releases", async () => {
    const opts = (await findOptions("SHP1012", { limit: 5 })).options;
    const p = await proposeAlternative({ shipmentId: "SHP1012", slotId: opts[1].slot_id, actor: "planner" });
    expect(p.status).toBe("PROPOSED_TO_DRIVER");
    const res = await acceptProposal(p.request_id!, "driver:DRV012");
    expect(res.status).toBe("APPROVED");
    const p2 = await proposeAlternative({ shipmentId: "SHP1013", slotId: opts[2].slot_id, actor: "planner" });
    expect((await withdrawRequest(p2.request_id!, "driver:DRV013")).status).toBe("WITHDRAWN");
  });

  it("cancellation of a confirmed appointment requires planner approval", async () => {
    const c = await requestCancellation({
      shipmentId: "SHP1017",
      requestedBy: "driver:DRV001",
      reason: "Load cancelled by customer",
    });
    expect(c.status).toBe("PENDING_APPROVAL");
    expect(await appt("APT1017")).toEqual({ appointment_status: "CONFIRMED", is_current: true });
    await approveCancellation(c.request_id!, "planner");
    expect(await appt("APT1017")).toEqual({ appointment_status: "CANCELLED", is_current: false });
    expect((await one(`SELECT status FROM reservations WHERE appointment_id = 'APT1017'`))!.status).toBe("RELEASED");
  });

  it("75-min booking reserves the full 75-min interval on one dock", async () => {
    const opt = (await findOptions("SHP1009")).options[0];
    const req = await requestReplacement({ shipmentId: "SHP1009", slotId: opt.slot_id, requestedBy: "driver:DRV009" });
    const r = await one(
      `SELECT EXTRACT(EPOCH FROM upper(during) - lower(during))::int AS secs FROM reservations WHERE request_id = $1`,
      [req.request_id],
    );
    expect(r!.secs).toBe(75 * 60);
    const blockedNext = await findOptions("SHP1012", { limit: 50 });
    expect(blockedNext.options.some((o) => o.slot_id === opt.slot_ids[1])).toBe(false);
  });

  it("database refuses overlapping active intervals even if application checks are bypassed", async () => {
    const dock = (await one(`SELECT dock_id FROM docks WHERE dock_code='D4' AND facility_id='FAC-JAI-01'`))!.dock_id;
    await q(
      `INSERT INTO reservations(reservation_id, dock_id, during, kind, status, shipment_id) VALUES ('RX1',$1, tstzrange('2026-08-04 15:00+05:30','2026-08-04 15:45+05:30'),'BOOKING','ACTIVE','SHP1012')`,
      [dock],
    );
    await expect(
      q(
        `INSERT INTO reservations(reservation_id, dock_id, during, kind, status, shipment_id) VALUES ('RX2',$1, tstzrange('2026-08-04 15:30+05:30','2026-08-04 16:00+05:30'),'BOOKING','ACTIVE','SHP1013')`,
        [dock],
      ),
    ).rejects.toMatchObject({ code: "23P01" });
    const slot = await slotAt("D4", "15:00");
    expect(slot).toBeTruthy();
  });
});
