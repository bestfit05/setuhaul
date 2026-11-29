/**
 * Booking lifecycle. Every state change is one transaction that:
 *   1. takes per-dock advisory locks (serialises read-check-write across connections and instances),
 *   2. expires stale requests on those docks (so an expired hold never blocks, even if no job ran),
 *   3. re-validates feasibility against current state,
 *   4. writes request / reservation / appointment rows (the exclusion constraint is the final backstop),
 *   5. enqueues driver notifications in the same commit (outbox).
 *
 * Request states: PENDING_APPROVAL -> APPROVED | REJECTED | EXPIRED | WITHDRAWN | CONFLICT
 *                 PROPOSED_TO_DRIVER (planner alternative) -> APPROVED (driver accepts) | WITHDRAWN | EXPIRED | CONFLICT
 * The old confirmed appointment is untouched until a replacement commits.
 */
import type { PoolClient } from "pg";
import { lockDocks, newId, one, q, withTx, type Db } from "@/lib/db";
import { audit } from "./audit";
import { demoNow, hhmm } from "./clock";
import { loadFacilityState, recheckOption, RULE_TEXT, searchInState, type Option } from "./feasibility";
import { t } from "./i18n";
import { enqueueMessage, threadLanguage } from "./outbox";
import { getSetting } from "./settings";
import { ensureSlotCalendar } from "./slot-calendar";
import { addDays, dayBounds, dayKey } from "@/engine";
import { CLOSED_SHIPMENT, loadShipment, type ShipmentContext } from "./shipment";

/** A `booking_requests` row as returned by `SELECT *` (columns are defined in migration 002). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BookingRequestRow = Record<string, any>;

export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Work physically on a dock is fixed; rescheduling must never release its actual occupancy. */
function unloading(s: ShipmentContext) {
  return s.status === "IN_DOCK" || !!(s.checkin?.dock_in_ts && !s.checkin.unload_end_ts);
}

export interface Constraints {
  driverEarliest?: Date | null;
  latestFinish?: Date | null;
}

/** Latest driver constraints recorded for a shipment (from the structured exception record). */
export async function shipmentConstraints(shipmentId: string, db?: Db): Promise<Constraints> {
  const r = await one(
    `SELECT earliest_acceptable_ts, latest_acceptable_ts FROM driver_exceptions
                        WHERE shipment_id = $1 AND exception_status NOT IN ('DUPLICATE','CANCELLED')
                        ORDER BY reported_at DESC LIMIT 1`,
    [shipmentId],
    db,
  );
  return {
    driverEarliest: r?.earliest_acceptable_ts ? new Date(r.earliest_acceptable_ts) : null,
    latestFinish: r?.latest_acceptable_ts ? new Date(r.latest_acceptable_ts) : null,
  };
}

/**
 * Driver-facing search. Same-day policy: only today's operational day is offered automatically; moving a truck to
 * another day changes the driver's plans and the customer's delivery, so that is a person's decision (see
 * findNextDayOption, which feeds the escalation case and the planner's "propose" action).
 */
export async function findOptions(
  shipmentId: string,
  c: Constraints & { limit?: number; notAfter?: Date | null } = {},
  db?: Db,
) {
  const s = await loadShipment(shipmentId, db);
  if (!s) throw new DomainError("NOT_FOUND", `Unknown shipment ${shipmentId}`);
  if ((CLOSED_SHIPMENT as readonly string[]).includes(s.status)) {
    return {
      shipment_id: shipmentId,
      options: [] as Option[],
      closed: s.status,
      why_others_failed: [],
      earliest: null,
      evaluated_at_demo: (await demoNow(db)).toISOString(),
      compatible_docks: [],
    };
  }
  const now = await demoNow(db);
  const policy = await getSetting("booking_policy", db);
  const st = await loadFacilityState(s.facility_id, now, db);
  const notAfter = c.notAfter === undefined ? dayBounds(dayKey(now)).end : c.notAfter;
  const res = searchInState(st, s, now, policy.eta_buffer_min, {
    ...c,
    notAfter,
    limit: c.limit ?? policy.max_options,
  });
  return { shipment_id: shipmentId, closed: null, ...res };
}

/** Earliest safe slot on the next operational day, for a coordinator to propose when today has nothing. */
export async function findNextDayOption(shipmentId: string, c: Constraints = {}, db?: Db): Promise<Option | null> {
  const s = await loadShipment(shipmentId, db);
  if (!s || (CLOSED_SHIPMENT as readonly string[]).includes(s.status)) return null;
  const now = await demoNow(db);
  const tomorrow = addDays(dayKey(now), 1);
  await ensureSlotCalendar(s.facility_id, [tomorrow], db);
  const policy = await getSetting("booking_policy", db);
  const { start, end } = dayBounds(tomorrow);
  const st = await loadFacilityState(s.facility_id, now, db, { from: start, to: end });
  const driverEarliest = c.driverEarliest && c.driverEarliest > start ? c.driverEarliest : start;
  const res = searchInState(st, s, now, policy.eta_buffer_min, { ...c, driverEarliest, notAfter: end, limit: 1 });
  return res.options[0] ?? null;
}

async function slotDock(db: Db, slotId: string) {
  const r = await one<{ dock_id: string }>("SELECT dock_id FROM appointment_slots WHERE slot_id = $1", [slotId], db);
  if (!r) throw new DomainError("NOT_FOUND", `Unknown slot ${slotId}`);
  return r.dock_id;
}

/** Expire overdue requests (REAL clock). Releases their reservations and tells the driver once. */
export async function expireStale(db: Db, opts: { dockIds?: string[]; shipmentId?: string } = {}) {
  const rows = await q<{
    request_id: string;
    thread_id: string | null;
    shipment_id: string;
    dock_code: string | null;
    service_start: Date | null;
  }>(
    `UPDATE booking_requests br SET status = 'EXPIRED', decided_at = now(), decision_reason = 'Expired before decision', version = version + 1
      FROM (SELECT request_id FROM booking_requests
             WHERE status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER') AND expires_at <= now()
               AND ($1::text[] IS NULL OR dock_id = ANY($1)) AND ($2::text IS NULL OR shipment_id = $2)
             FOR UPDATE SKIP LOCKED) due
     WHERE br.request_id = due.request_id
     RETURNING br.request_id, br.thread_id, br.shipment_id, br.service_start,
               (SELECT dock_code FROM docks WHERE dock_id = br.dock_id) AS dock_code`,
    [opts.dockIds ?? null, opts.shipmentId ?? null],
    db,
  );
  for (const r of rows) {
    await q(
      `UPDATE reservations SET status = 'EXPIRED', released_at = now() WHERE request_id = $1 AND status = 'ACTIVE'`,
      [r.request_id],
      db,
    );
    if (r.thread_id) {
      const lang = await threadLanguage(db, r.thread_id);
      await enqueueMessage(db, {
        threadId: r.thread_id,
        body: t("expired", lang, { dock: r.dock_code ?? "", start: hhmm(r.service_start) }),
        causedBy: r.request_id,
      });
    }
    await audit(db, {
      actor: "system",
      action: "REQUEST_EXPIRED",
      entityType: "booking_request",
      entityId: r.request_id,
    });
  }
  return rows.length;
}

function isOverlapViolation(e: unknown) {
  const code = (e as { code?: string }).code;
  return code === "23P01" || code === "23505";
}

export interface RequestResult {
  status: "PENDING_APPROVAL" | "PROPOSED_TO_DRIVER" | "CONFLICT" | "NOT_FEASIBLE" | "DUPLICATE";
  request_id?: string;
  dock?: string;
  start?: string;
  end?: string;
  expires_at?: string;
  reasons?: string[];
  alternatives?: Option[];
}

/** Driver selected an option: atomically hold it as a request awaiting planner approval. */
export async function requestReplacement(input: {
  shipmentId: string;
  slotId: string;
  threadId?: string | null;
  requestedBy: string;
  idempotencyKey?: string;
  correlationId?: string | null;
  constraints?: Constraints;
}): Promise<RequestResult> {
  if (input.idempotencyKey) {
    const prior = await one(`SELECT request_id, status FROM booking_requests WHERE idempotency_key = $1`, [
      input.idempotencyKey,
    ]);
    if (prior) return { status: "DUPLICATE", request_id: prior.request_id };
  }
  const c = input.constraints ?? (await shipmentConstraints(input.shipmentId));
  try {
    return await withTx(async (tx) => {
      const dockId = await slotDock(tx, input.slotId);
      const currentDock = (
        await one(
          `SELECT sl.dock_id FROM appointments a JOIN appointment_slots sl USING(slot_id)
        WHERE a.shipment_id = $1 AND a.is_current AND a.appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')`,
          [input.shipmentId],
          tx,
        )
      )?.dock_id;
      await lockDocks(tx, [dockId, currentDock].filter(Boolean) as string[]);
      await expireStale(tx, { dockIds: [dockId] });
      const s = await loadShipment(input.shipmentId, tx);
      if (!s) throw new DomainError("NOT_FOUND", "Unknown shipment");
      if ((CLOSED_SHIPMENT as readonly string[]).includes(s.status)) {
        return { status: "NOT_FEASIBLE" as const, reasons: [`Shipment is ${s.status}`] };
      }
      if (unloading(s))
        return {
          status: "NOT_FEASIBLE" as const,
          reasons: ["Unloading has started; in-progress work cannot be rescheduled"],
        };
      // A new selection supersedes this shipment's previous open request.
      const prev = await q<{ request_id: string }>(
        `UPDATE booking_requests SET status = 'WITHDRAWN', decided_at = now(), decision_reason = 'Superseded by a newer selection', version = version + 1
          WHERE shipment_id = $1 AND status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER') RETURNING request_id`,
        [s.shipment_id],
        tx,
      );
      for (const p of prev) {
        await q(
          `UPDATE reservations SET status = 'RELEASED', released_at = now() WHERE request_id = $1 AND status = 'ACTIVE'`,
          [p.request_id],
          tx,
        );
      }
      const now = await demoNow(tx);
      const policy = await getSetting("booking_policy", tx);
      const st = await loadFacilityState(s.facility_id, now, tx);
      const ev = recheckOption(st, s, input.slotId, now, policy.eta_buffer_min, c);
      if (!ev.option) {
        const alts = searchInState(st, s, now, policy.eta_buffer_min, { ...c, limit: policy.max_options }).options;
        return {
          status: ev.failed.includes("F10") ? ("CONFLICT" as const) : ("NOT_FEASIBLE" as const),
          reasons: ev.failed.map((f) => RULE_TEXT[f]),
          alternatives: alts,
        };
      }
      const o = ev.option;
      const requestId = newId("REQ");
      const exp = await one<{ expires_at: Date }>(
        `SELECT now() + make_interval(mins => $1) AS expires_at`,
        [policy.request_ttl_min],
        tx,
      );
      await q(
        `INSERT INTO booking_requests(request_id, request_type, shipment_id, thread_id, status, slot_id, dock_id, service_start, service_end,
                                      replaces_appointment_id, requested_by, expires_at, evaluated_at_demo, idempotency_key)
         VALUES ($1,'RESCHEDULE',$2,$3,'PENDING_APPROVAL',$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          requestId,
          s.shipment_id,
          input.threadId ?? null,
          o.slot_id,
          o.dock_id,
          o.start,
          o.end,
          s.appointment?.appointment_id ?? null,
          input.requestedBy,
          exp!.expires_at,
          now,
          input.idempotencyKey ?? null,
        ],
        tx,
      );
      await q(
        `INSERT INTO reservations(reservation_id, dock_id, during, kind, status, shipment_id, request_id, expires_at)
         VALUES ($1,$2,tstzrange($3,$4,'[)'),'REQUEST','ACTIVE',$5,$6,$7)`,
        [newId("RSV"), o.dock_id, o.start, o.end, s.shipment_id, requestId, exp!.expires_at],
        tx,
      );
      if (input.threadId) {
        await q(
          `UPDATE driver_exceptions SET exception_status = 'WAITING_CONFIRMATION'
                  WHERE thread_id = $1 AND exception_status NOT IN ('DUPLICATE','ESCALATED','RESOLVED','CANCELLED')`,
          [input.threadId],
          tx,
        );
        await q(
          `UPDATE chat_threads SET thread_status = 'WAITING_FOR_WAREHOUSE', shipment_id = $2 WHERE thread_id = $1`,
          [input.threadId, s.shipment_id],
          tx,
        );
      }
      await audit(tx, {
        actor: input.requestedBy,
        action: "REQUEST_CREATED",
        entityType: "booking_request",
        entityId: requestId,
        after: { slot: o.slot_id, dock: o.dock_code, start: o.start, end: o.end },
        correlationId: input.correlationId,
      });
      return {
        status: "PENDING_APPROVAL" as const,
        request_id: requestId,
        dock: o.dock_code,
        start: hhmm(o.start),
        end: hhmm(o.end),
        expires_at: new Date(exp!.expires_at).toISOString(),
      };
    });
  } catch (e) {
    if (isOverlapViolation(e)) {
      const alts = (await findOptions(input.shipmentId, c)).options;
      return { status: "CONFLICT", reasons: [RULE_TEXT.F10], alternatives: alts };
    }
    throw e;
  }
}

async function lockRequest(tx: PoolClient, requestId: string) {
  const req = await one(
    `SELECT br.*, d.dock_code FROM booking_requests br LEFT JOIN docks d ON d.dock_id = br.dock_id
                          WHERE request_id = $1 FOR UPDATE OF br`,
    [requestId],
    tx,
  );
  if (!req) throw new DomainError("NOT_FOUND", "Unknown request");
  return req;
}

async function releaseRequest(tx: Db, requestId: string, status: "RELEASED" | "EXPIRED") {
  await q(
    `UPDATE reservations SET status = $2, released_at = now() WHERE request_id = $1 AND status = 'ACTIVE'`,
    [requestId, status],
    tx,
  );
}

async function notifyDriver(
  tx: Db,
  req: { thread_id: string | null; request_id: string },
  key: Parameters<typeof t>[0],
  vars: Record<string, string>,
) {
  if (!req.thread_id) return;
  const lang = await threadLanguage(tx, req.thread_id);
  await enqueueMessage(tx, { threadId: req.thread_id, body: t(key, lang, vars), causedBy: req.request_id });
}

export interface DecisionResult {
  status: string;
  request_id: string;
  appointment_id?: string;
  reasons?: string[];
}

/** Commit a validated request into a confirmed appointment. Caller holds the request row and dock locks. */
async function commit(
  tx: PoolClient,
  req: BookingRequestRow,
  actor: string,
  source: "DRIVER_CHAT" | "PLANNER",
): Promise<DecisionResult> {
  const s = (await loadShipment(req.shipment_id, tx))!;
  if (unloading(s))
    throw new DomainError("IN_PROGRESS", "Unloading has started; in-progress work cannot be rescheduled or cancelled");
  if (req.request_type === "CANCEL") {
    if (!s.appointment) throw new DomainError("NO_APPOINTMENT", "Nothing to cancel");
    await q(
      `UPDATE appointments SET appointment_status = 'CANCELLED', is_current = FALSE, cancelled_at = now(),
              cancellation_reason = $2, updated_at = now() WHERE appointment_id = $1`,
      [s.appointment.appointment_id, req.reason ?? "Cancelled on driver request"],
      tx,
    );
    await q(
      `UPDATE reservations SET status = 'RELEASED', released_at = now() WHERE appointment_id = $1 AND status = 'ACTIVE'`,
      [s.appointment.appointment_id],
      tx,
    );
    await q(
      `UPDATE booking_requests SET status = 'APPROVED', decided_by = $2, decided_at = now(), version = version + 1 WHERE request_id = $1`,
      [req.request_id, actor],
      tx,
    );
    await notifyDriver(tx, req as never, "cancelled", {
      appointment: s.appointment.appointment_id,
      order: s.order_reference,
    });
    await audit(tx, {
      actor,
      action: "APPOINTMENT_CANCELLED",
      entityType: "appointment",
      entityId: s.appointment.appointment_id,
      before: { status: s.appointment.status },
      after: { status: "CANCELLED" },
    });
    return { status: "APPROVED", request_id: req.request_id };
  }
  const old = s.appointment;
  if (old) {
    await q(
      `UPDATE appointments SET appointment_status = 'CANCELLED', is_current = FALSE, cancelled_at = now(),
              cancellation_reason = 'Replaced by approved reschedule ' || $2, updated_at = now() WHERE appointment_id = $1`,
      [old.appointment_id, req.request_id],
      tx,
    );
    await q(
      `UPDATE reservations SET status = 'RELEASED', released_at = now() WHERE appointment_id = $1 AND status = 'ACTIVE'`,
      [old.appointment_id],
      tx,
    );
  }
  const apptId = newId("APT");
  const ref = newId("WH");
  await q(
    `INSERT INTO appointments(appointment_id, shipment_id, slot_id, appointment_status, booking_source, is_current, booked_at,
                              confirmed_at, replaced_appointment_id, warehouse_confirmation_ref, updated_at)
     VALUES ($1,$2,$3,'CONFIRMED',$4,TRUE, now(), now(), $5, $6, now())`,
    [apptId, s.shipment_id, req.slot_id, source, old?.appointment_id ?? null, ref],
    tx,
  );
  await q(
    `UPDATE reservations SET kind = 'BOOKING', appointment_id = $2, expires_at = NULL WHERE request_id = $1 AND status = 'ACTIVE'`,
    [req.request_id, apptId],
    tx,
  );
  await q(
    `UPDATE booking_requests SET status = 'APPROVED', decided_by = COALESCE(decided_by, $2), decided_at = now(),
            resulting_appointment_id = $3, version = version + 1 WHERE request_id = $1`,
    [req.request_id, actor, apptId],
    tx,
  );
  if (req.thread_id) {
    await q(
      `UPDATE driver_exceptions SET exception_status = 'RESOLVED' WHERE thread_id = $1 AND exception_status NOT IN ('DUPLICATE','CANCELLED')`,
      [req.thread_id],
      tx,
    );
    await q(
      `UPDATE chat_threads SET thread_status = 'RESOLVED' WHERE thread_id = $1 AND thread_status <> 'ESCALATED'`,
      [req.thread_id],
      tx,
    );
  }
  await notifyDriver(tx, req as never, "approved", {
    dock: req.dock_code,
    start: hhmm(req.service_start),
    end: hhmm(req.service_end),
    order: s.order_reference,
    appointment: apptId,
  });
  await audit(tx, {
    actor,
    action: "REQUEST_APPROVED",
    entityType: "booking_request",
    entityId: req.request_id,
    before: { appointment: old?.appointment_id ?? null },
    after: { appointment: apptId, dock: req.dock_code, start: req.service_start },
  });
  return { status: "APPROVED", request_id: req.request_id, appointment_id: apptId };
}

/** Re-validate a held request; returns failure reasons or null when still feasible. */
async function revalidate(tx: PoolClient, req: BookingRequestRow) {
  const s = (await loadShipment(req.shipment_id, tx))!;
  if (unloading(s)) return ["Unloading has started; in-progress work cannot be rescheduled"];
  if (req.request_type === "CANCEL") return null;
  if ((CLOSED_SHIPMENT as readonly string[]).includes(s.status)) return [`Shipment is ${s.status}`];
  const now = await demoNow(tx);
  const policy = await getSetting("booking_policy", tx);
  const st = await loadFacilityState(s.facility_id, now, tx);
  const c = await shipmentConstraints(s.shipment_id, tx);
  const ev = recheckOption(st, s, req.slot_id, now, policy.eta_buffer_min, { ...c, ownRequestId: req.request_id });
  if (!ev.option) return ev.failed.map((f) => RULE_TEXT[f]);
  if (
    new Date(ev.option.start).getTime() !== new Date(req.service_start).getTime() ||
    new Date(ev.option.end).getTime() !== new Date(req.service_end).getTime()
  )
    return ["service interval changed"];
  return null;
}

async function decide(
  requestId: string,
  actor: string,
  expected: string[],
  fn: (tx: PoolClient, req: BookingRequestRow) => Promise<DecisionResult>,
) {
  return withTx(async (tx) => {
    const peek = await one(
      `SELECT dock_id, replaces_appointment_id FROM booking_requests WHERE request_id = $1`,
      [requestId],
      tx,
    );
    if (!peek) throw new DomainError("NOT_FOUND", "Unknown request");
    const oldDock = peek.replaces_appointment_id
      ? (
          await one(
            `SELECT sl.dock_id FROM appointments a JOIN appointment_slots sl USING(slot_id) WHERE a.appointment_id = $1`,
            [peek.replaces_appointment_id],
            tx,
          )
        )?.dock_id
      : null;
    await lockDocks(tx, [peek.dock_id, oldDock].filter(Boolean) as string[]);
    const req = await lockRequest(tx, requestId);
    if (!expected.includes(req.status)) return { status: `ALREADY_${req.status}`, request_id: requestId };
    if (new Date(req.expires_at) <= new Date((await one<{ n: Date }>("SELECT now() AS n", [], tx))!.n)) {
      await q(
        `UPDATE booking_requests SET status = 'EXPIRED', decided_at = now(), decision_reason = 'Expired before decision', version = version + 1 WHERE request_id = $1`,
        [requestId],
        tx,
      );
      await releaseRequest(tx, requestId, "EXPIRED");
      await notifyDriver(tx, req as never, "expired", { dock: req.dock_code ?? "", start: hhmm(req.service_start) });
      await audit(tx, { actor, action: "DECISION_AFTER_EXPIRY", entityType: "booking_request", entityId: requestId });
      return { status: "EXPIRED", request_id: requestId };
    }
    return fn(tx, req);
  });
}

/** Planner approves a driver request. Re-validates; a conflict yields an explanation, never a forced booking. */
export function approveRequest(requestId: string, actor: string) {
  return decide(requestId, actor, ["PENDING_APPROVAL"], async (tx, req) => {
    const fail = await revalidate(tx, req);
    if (fail) {
      await q(
        `UPDATE booking_requests SET status = 'CONFLICT', decided_by = $2, decided_at = now(), decision_reason = $3, version = version + 1 WHERE request_id = $1`,
        [requestId, actor, fail.join("; ")],
        tx,
      );
      await releaseRequest(tx, requestId, "RELEASED");
      await notifyDriver(tx, req as never, "conflict", {
        dock: req.dock_code ?? "",
        start: hhmm(req.service_start),
        reason: fail[0],
      });
      await audit(tx, {
        actor,
        action: "APPROVAL_CONFLICT",
        entityType: "booking_request",
        entityId: requestId,
        reason: fail.join("; "),
      });
      return { status: "CONFLICT", request_id: requestId, reasons: fail };
    }
    return commit(tx, req, actor, "DRIVER_CHAT");
  });
}

export async function rejectRequest(requestId: string, actor: string, reason: string) {
  if (!reason?.trim()) throw new DomainError("REASON_REQUIRED", "A rejection needs a reason");
  return decide(requestId, actor, ["PENDING_APPROVAL"], async (tx, req) => {
    await q(
      `UPDATE booking_requests SET status = 'REJECTED', decided_by = $2, decided_at = now(), decision_reason = $3, version = version + 1 WHERE request_id = $1`,
      [requestId, actor, reason],
      tx,
    );
    await releaseRequest(tx, requestId, "RELEASED");
    await notifyDriver(tx, req as never, "rejected", {
      dock: req.dock_code ?? "",
      start: hhmm(req.service_start),
      reason,
    });
    await audit(tx, { actor, action: "REQUEST_REJECTED", entityType: "booking_request", entityId: requestId, reason });
    return { status: "REJECTED", request_id: requestId };
  });
}

/** Driver withdraws their own pending request, or declines a planner proposal. */
export function withdrawRequest(requestId: string, actor: string) {
  return decide(requestId, actor, ["PENDING_APPROVAL", "PROPOSED_TO_DRIVER"], async (tx) => {
    await q(
      `UPDATE booking_requests SET status = 'WITHDRAWN', decided_at = now(), decision_reason = 'Withdrawn by driver', version = version + 1 WHERE request_id = $1`,
      [requestId],
      tx,
    );
    await releaseRequest(tx, requestId, "RELEASED");
    await audit(tx, { actor, action: "REQUEST_WITHDRAWN", entityType: "booking_request", entityId: requestId });
    return { status: "WITHDRAWN", request_id: requestId };
  });
}

/** Driver accepts a planner-proposed alternative: revalidate and commit (planner approval already given). */
export function acceptProposal(requestId: string, actor: string) {
  return decide(requestId, actor, ["PROPOSED_TO_DRIVER"], async (tx, req) => {
    const fail = await revalidate(tx, req);
    if (fail) {
      await q(
        `UPDATE booking_requests SET status = 'CONFLICT', decided_at = now(), decision_reason = $2, version = version + 1 WHERE request_id = $1`,
        [requestId, fail.join("; ")],
        tx,
      );
      await releaseRequest(tx, requestId, "RELEASED");
      return { status: "CONFLICT", request_id: requestId, reasons: fail };
    }
    return commit(tx, req, actor, "PLANNER");
  });
}

/** Planner proposes a different feasible slot. It returns to the driver for consent; acceptance is never assumed. */
export async function proposeAlternative(input: {
  shipmentId: string;
  slotId: string;
  actor: string;
  replacesRequestId?: string | null;
  note?: string;
}) {
  try {
    return await withTx(async (tx) => {
      const dockId = await slotDock(tx, input.slotId);
      const currentDock = (
        await one(
          `SELECT sl.dock_id FROM appointments a JOIN appointment_slots sl USING(slot_id)
        WHERE a.shipment_id = $1 AND a.is_current AND a.appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')`,
          [input.shipmentId],
          tx,
        )
      )?.dock_id;
      await lockDocks(tx, [dockId, currentDock].filter(Boolean) as string[]);
      await expireStale(tx, { dockIds: [dockId] });
      const s = (await loadShipment(input.shipmentId, tx))!;
      if (unloading(s))
        return { status: "NOT_FEASIBLE", reasons: ["Unloading has started; in-progress work cannot be rescheduled"] };
      const open = await q<{ request_id: string; thread_id: string | null }>(
        `SELECT request_id, thread_id FROM booking_requests WHERE shipment_id = $1 AND status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER') FOR UPDATE`,
        [input.shipmentId],
        tx,
      );
      let threadId: string | null = open[0]?.thread_id ?? null;
      for (const r of open) {
        await q(
          `UPDATE booking_requests SET status = 'REJECTED', decided_by = $2, decided_at = now(),
                  decision_reason = 'Planner proposed an alternative', version = version + 1 WHERE request_id = $1`,
          [r.request_id, input.actor],
          tx,
        );
        await releaseRequest(tx, r.request_id, "RELEASED");
      }
      if (!threadId) {
        threadId =
          (
            await one<{ thread_id: string }>(
              `SELECT cs.thread_id FROM conversation_state cs JOIN chat_threads t USING(thread_id)
            WHERE t.shipment_id = $1 ORDER BY cs.updated_at DESC LIMIT 1`,
              [input.shipmentId],
              tx,
            )
          )?.thread_id ?? null;
      }
      const now = await demoNow(tx);
      const policy = await getSetting("booking_policy", tx);
      const st = await loadFacilityState(s.facility_id, now, tx);
      const ev = recheckOption(
        st,
        s,
        input.slotId,
        now,
        policy.eta_buffer_min,
        await shipmentConstraints(s.shipment_id, tx),
      );
      if (!ev.option) return { status: "NOT_FEASIBLE", reasons: ev.failed.map((f) => RULE_TEXT[f]) };
      const o = ev.option;
      const requestId = newId("REQ");
      const exp = (await one<{ e: Date }>(
        `SELECT now() + make_interval(mins => $1) AS e`,
        [policy.proposal_ttl_min],
        tx,
      ))!.e;
      await q(
        `INSERT INTO booking_requests(request_id, request_type, shipment_id, thread_id, status, slot_id, dock_id, service_start, service_end,
                                      replaces_appointment_id, requested_by, decided_by, reason, expires_at, evaluated_at_demo)
         VALUES ($1,'RESCHEDULE',$2,$3,'PROPOSED_TO_DRIVER',$4,$5,$6,$7,$8,$9,$9,$10,$11,$12)`,
        [
          requestId,
          s.shipment_id,
          threadId,
          o.slot_id,
          o.dock_id,
          o.start,
          o.end,
          s.appointment?.appointment_id ?? null,
          `planner:${input.actor}`,
          input.note ?? null,
          exp,
          now,
        ],
        tx,
      );
      await q(
        `INSERT INTO reservations(reservation_id, dock_id, during, kind, status, shipment_id, request_id, expires_at)
               VALUES ($1,$2,tstzrange($3,$4,'[)'),'REQUEST','ACTIVE',$5,$6,$7)`,
        [newId("RSV"), o.dock_id, o.start, o.end, s.shipment_id, requestId, exp],
        tx,
      );
      if (threadId) {
        const lang = await threadLanguage(tx, threadId);
        await enqueueMessage(tx, {
          threadId,
          causedBy: requestId,
          body: t("proposal", lang, {
            dock: o.dock_code,
            start: hhmm(o.start),
            end: hhmm(o.end),
            order: s.order_reference,
            until: hhmm(exp),
          }),
        });
        await q(
          `UPDATE conversation_state SET fallback_step = 'AWAIT_PROPOSAL_REPLY', updated_at = now() WHERE thread_id = $1`,
          [threadId],
          tx,
        );
      }
      await audit(tx, {
        actor: `planner:${input.actor}`,
        action: "ALTERNATIVE_PROPOSED",
        entityType: "booking_request",
        entityId: requestId,
        after: { dock: o.dock_code, start: o.start },
      });
      return {
        status: "PROPOSED_TO_DRIVER",
        request_id: requestId,
        dock: o.dock_code,
        start: hhmm(o.start),
        end: hhmm(o.end),
        notified: !!threadId,
      };
    });
  } catch (e) {
    if (isOverlapViolation(e)) return { status: "CONFLICT", reasons: [RULE_TEXT.F10] };
    throw e;
  }
}

/** Driver asks to cancel their confirmed appointment: a planner must approve. */
export async function requestCancellation(input: {
  shipmentId: string;
  threadId?: string | null;
  requestedBy: string;
  reason: string;
}) {
  return withTx(async (tx) => {
    const scheduledDock = (
      await one(
        `SELECT sl.dock_id FROM appointments a JOIN appointment_slots sl USING(slot_id)
      WHERE a.shipment_id = $1 AND a.is_current AND a.appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')`,
        [input.shipmentId],
        tx,
      )
    )?.dock_id;
    await lockDocks(tx, scheduledDock ? [scheduledDock] : []);
    const s = await loadShipment(input.shipmentId, tx);
    if (!s?.appointment) return { status: "NO_APPOINTMENT" };
    if (unloading(s))
      return { status: "NOT_FEASIBLE", reasons: ["Unloading has started; in-progress work cannot be cancelled"] };
    const open = await one(
      `SELECT request_id FROM booking_requests WHERE shipment_id = $1 AND status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER')`,
      [s.shipment_id],
      tx,
    );
    if (open) return { status: "OPEN_REQUEST_EXISTS", request_id: open.request_id };
    const policy = await getSetting("booking_policy", tx);
    const requestId = newId("REQ");
    await q(
      `INSERT INTO booking_requests(request_id, request_type, shipment_id, thread_id, status, slot_id, dock_id,
                                          replaces_appointment_id, requested_by, reason, expires_at, evaluated_at_demo)
             VALUES ($1,'CANCEL',$2,$3,'PENDING_APPROVAL',$4,$5,$6,$7,$8, now() + make_interval(mins => $9), $10)`,
      [
        requestId,
        s.shipment_id,
        input.threadId ?? null,
        s.appointment.slot_id,
        s.appointment.dock_id,
        s.appointment.appointment_id,
        input.requestedBy,
        input.reason,
        policy.request_ttl_min * 4,
        await demoNow(tx),
      ],
      tx,
    );
    await audit(tx, {
      actor: input.requestedBy,
      action: "CANCEL_REQUESTED",
      entityType: "booking_request",
      entityId: requestId,
      reason: input.reason,
    });
    return { status: "PENDING_APPROVAL", request_id: requestId, appointment_id: s.appointment.appointment_id };
  });
}

export function approveCancellation(requestId: string, actor: string) {
  return decide(requestId, actor, ["PENDING_APPROVAL"], (tx, req) => commit(tx, req, actor, "PLANNER"));
}

export async function requestStatus(shipmentId: string, db?: Db) {
  const s = await loadShipment(shipmentId, db);
  if (!s) throw new DomainError("NOT_FOUND", "Unknown shipment");
  const open = await one(
    `SELECT br.request_id, br.request_type, br.status, d.dock_code, br.service_start, br.service_end, br.expires_at
                            FROM booking_requests br LEFT JOIN docks d ON d.dock_id = br.dock_id
                           WHERE br.shipment_id = $1 ORDER BY br.created_at DESC LIMIT 1`,
    [shipmentId],
    db,
  );
  return {
    current_appointment: s.appointment
      ? {
          appointment_id: s.appointment.appointment_id,
          status: s.appointment.status,
          dock: s.appointment.dock_code,
          window: `${hhmm(s.appointment.start)}-${hhmm(s.appointment.end)}`,
        }
      : null,
    latest_request: open
      ? {
          request_id: open.request_id,
          type: open.request_type,
          status: open.status,
          dock: open.dock_code,
          window: open.service_start ? `${hhmm(open.service_start)}-${hhmm(open.service_end)}` : null,
          expires_at: open.expires_at,
        }
      : null,
  };
}
