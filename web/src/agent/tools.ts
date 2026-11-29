/**
 * Domain tools available to the conversation agent (and reused by the deterministic fallback).
 * Authority is enforced here in code: every tool is bound to the enrolled driver of the conversation.
 * Each tool validates input with zod, returns structured JSON, and never runs arbitrary queries.
 */
import { z } from "zod";
import { newId, one, q, withTx } from "@/lib/db";
import { audit } from "@/domain/audit";
import {
  acceptProposal,
  findNextDayOption,
  findOptions,
  requestCancellation,
  requestReplacement,
  requestStatus,
  withdrawRequest,
  DomainError,
} from "@/domain/booking";
import { addMin, demoNow, hhmm, resolveTime } from "@/domain/clock";
import { dayKey } from "@/engine";
import { createEscalation, REASONS } from "@/domain/escalation";
import { t, type Lang } from "@/domain/i18n";
import { activeShipmentsForDriver, loadShipment, shipmentView } from "@/domain/shipment";

export interface ToolContext {
  driverId: string;
  threadId: string;
  language: Lang;
  sourceMessageIds: string[];
  sourceTs: Date; // provider timestamp of the message being processed (ordering guard)
  correlationId: string;
  provenance: string; // 'model:<id>' | 'fallback:guided-v1'
  callSignatures?: Map<string, number>; // per-turn repeat guard
}

const ShipmentId = z.string().regex(/^SHP\d{4}$/);
const HHMM = z
  .string()
  .regex(/^\d{1,2}:\d{2}$/)
  .nullable();
const OPTION_STALE_MIN = 10; // real minutes after which shown options must be refreshed before requesting

const schemas = {
  getDriverOperationalContext: z.object({}).strict(),
  getShipmentContext: z.object({ shipment_id: ShipmentId }).strict(),
  setLanguagePreference: z.object({ language: z.enum(["en", "hi", "hinglish"]) }).strict(),
  recordValidatedEtaUpdate: z
    .object({
      shipment_id: ShipmentId,
      eta: z.string().regex(/^\d{1,2}:\d{2}$/),
      eta_range_end: HHMM,
      confidence: z.enum(["HIGH", "MEDIUM", "LOW"]),
      duration_kind: z.enum(["ARRIVAL_DELAY", "REPAIR_TIME", "UNKNOWN"]),
      reason_code: z.enum([
        "TRAFFIC",
        "BREAKDOWN",
        "WEATHER",
        "LATE_DEPARTURE",
        "LOADING_DELAY",
        "ROUTE_ISSUE",
        "OTHER",
      ]),
      earliest_start: HHMM,
      latest_finish: HHMM,
      note: z.string().max(300),
    })
    .strict(),
  findFeasibleSlotOptions: z
    .object({ shipment_id: ShipmentId, earliest_time: HHMM, latest_finish_time: HHMM })
    .strict(),
  requestReplacementHold: z
    .object({
      shipment_id: ShipmentId,
      option_label: z.enum(["A", "B", "C"]),
      consent_quote: z.string().min(1).max(200),
    })
    .strict(),
  getBookingRequestStatus: z.object({ shipment_id: ShipmentId }).strict(),
  withdrawPendingRequest: z.object({ shipment_id: ShipmentId }).strict(),
  respondToPlannerProposal: z.object({ shipment_id: ShipmentId, accept: z.boolean() }).strict(),
  requestCancellation: z.object({ shipment_id: ShipmentId, reason: z.string().min(3).max(300) }).strict(),
  createPlannerEscalation: z
    .object({
      shipment_id: ShipmentId.nullable(),
      reason_code: z.enum(Object.keys(REASONS) as [string, ...string[]]),
      summary: z.string().min(5).max(600),
    })
    .strict(),
};
export type ToolName = keyof typeof schemas;

/** Options last shown to the driver, persisted on the conversation so a later choice can be verified. */
interface ShownOptions {
  shipment_id: string;
  options: { label: string; slot_id: string; dock: string; start: string; end: string; why: string }[];
}

const NULLABLE_TIME = { type: ["string", "null"], description: "HH:MM 24h IST, or null" };
const SHIP = { type: "string", description: "Shipment id from getDriverOperationalContext, e.g. SHP1006" };

/** JSON-schema tool definitions sent to the model (strict, no extra properties). */
export const TOOL_DEFINITIONS = [
  def(
    "getDriverOperationalContext",
    "Verified driver and all active shipments with destination, current appointment, latest ETA and yard state. Call first.",
    {},
  ),
  def(
    "getShipmentContext",
    "Full backend facts for one of the driver's shipments (priority, load, dock type, unload time, appointment, ETA, check-in).",
    { shipment_id: SHIP },
  ),
  def("setLanguagePreference", "Store the driver's chosen conversation language.", {
    language: { type: "string", enum: ["en", "hi", "hinglish"] },
  }),
  def(
    "recordValidatedEtaUpdate",
    "Record the interpreted arrival information once usable: ETA at the gate, uncertainty, whether a stated duration was repair time or arrival delay, and driver timing limits.",
    {
      shipment_id: SHIP,
      eta: { type: "string", description: "Arrival at gate HH:MM 24h IST (later bound if a range)" },
      eta_range_end: NULLABLE_TIME,
      confidence: { type: "string", enum: ["HIGH", "MEDIUM", "LOW"] },
      duration_kind: { type: "string", enum: ["ARRIVAL_DELAY", "REPAIR_TIME", "UNKNOWN"] },
      reason_code: {
        type: "string",
        enum: ["TRAFFIC", "BREAKDOWN", "WEATHER", "LATE_DEPARTURE", "LOADING_DELAY", "ROUTE_ISSUE", "OTHER"],
      },
      earliest_start: NULLABLE_TIME,
      latest_finish: { ...NULLABLE_TIME, description: "Latest time unloading must finish, HH:MM, or null" },
      note: { type: "string", description: "One-line plain summary in English" },
    },
  ),
  def(
    "findFeasibleSlotOptions",
    "Feasible slots right now (rules, capacity, outages, hours, unload time). Does NOT reserve. Options are labelled A/B/C and remembered for this conversation.",
    {
      shipment_id: SHIP,
      earliest_time: NULLABLE_TIME,
      latest_finish_time: NULLABLE_TIME,
    },
  ),
  def(
    "requestReplacementHold",
    "Driver explicitly chose an option shown in this conversation: atomically hold it and send it for planner approval. Returns pending approval, or stale/taken with refreshed options.",
    {
      shipment_id: SHIP,
      option_label: { type: "string", enum: ["A", "B", "C"] },
      consent_quote: { type: "string", description: "The driver's words agreeing" },
    },
  ),
  def(
    "getBookingRequestStatus",
    "Current appointment and the latest request (pending, approved, rejected, expired...).",
    { shipment_id: SHIP },
  ),
  def("withdrawPendingRequest", "Driver no longer wants their pending request; releases it.", { shipment_id: SHIP }),
  def("respondToPlannerProposal", "Driver accepts or declines a slot the warehouse proposed.", {
    shipment_id: SHIP,
    accept: { type: "boolean" },
  }),
  def("requestCancellation", "Driver asks to cancel their confirmed appointment; a planner must approve.", {
    shipment_id: SHIP,
    reason: { type: "string" },
  }),
  def("createPlannerEscalation", "Hand the case to a human coordinator with the full record.", {
    shipment_id: { type: ["string", "null"] },
    reason_code: { type: "string", enum: Object.keys(REASONS) },
    summary: { type: "string" },
  }),
];

function def(name: ToolName, description: string, properties: Record<string, unknown>) {
  return {
    name,
    description,
    strict: true,
    input_schema: {
      type: "object" as const,
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  };
}

async function ownShipment(ctx: ToolContext, shipmentId: string) {
  const s = await loadShipment(shipmentId);
  if (!s || s.driver_id !== ctx.driverId)
    throw new DomainError("FORBIDDEN", `${shipmentId} is not one of this driver's shipments`);
  return s;
}

export async function runTool(ctx: ToolContext, name: string, rawInput: unknown): Promise<Record<string, unknown>> {
  const schema = schemas[name as ToolName];
  if (!schema) return { error: "UNKNOWN_TOOL" };
  const parsed = schema.safeParse(rawInput ?? {});
  if (!parsed.success)
    return { error: "INVALID_INPUT", detail: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const sig = `${name}:${JSON.stringify(parsed.data)}`;
  const seen = (ctx.callSignatures ??= new Map<string, number>());
  seen.set(sig, (seen.get(sig) ?? 0) + 1);
  seen.set(`count:${name}`, (seen.get(`count:${name}`) ?? 0) + 1);
  if (seen.get(sig)! > 1 && name !== "getBookingRequestStatus") {
    return {
      status: "ALREADY_DONE",
      detail: `You already called ${name} with these inputs in this turn. Use the earlier result and move on.`,
    };
  }
  // Some models re-record the same ETA with small variations; two recordings per turn is the most a real message needs.
  if (name === "recordValidatedEtaUpdate" && seen.get(`count:${name}`)! > 2) {
    return {
      status: "ALREADY_DONE",
      detail:
        "The ETA is already recorded for this message. Next: call findFeasibleSlotOptions or reply to the driver.",
    };
  }
  try {
    const out = await exec(ctx, name as ToolName, parsed.data as never);
    await audit((await import("@/lib/db")).getPool(), {
      actor: `agent:${ctx.provenance}`,
      action: `TOOL:${name}`,
      entityType: "chat_thread",
      entityId: ctx.threadId,
      after: { input: parsed.data, status: (out as { status?: string }).status ?? "ok" },
      correlationId: ctx.correlationId,
    });
    return out;
  } catch (e) {
    if (e instanceof DomainError) return { error: e.code, detail: e.message };
    throw e;
  }
}

// `a` has already been validated against this tool's zod schema in runTool, so field access is safe here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function exec(ctx: ToolContext, name: ToolName, a: any): Promise<Record<string, unknown>> {
  const now = await demoNow();
  switch (name) {
    case "getDriverOperationalContext": {
      const d = await one(`SELECT driver_id, driver_name, driver_status FROM drivers WHERE driver_id = $1`, [
        ctx.driverId,
      ]);
      const ships = [];
      for (const r of await activeShipmentsForDriver(ctx.driverId)) {
        const s = (await loadShipment(r.shipment_id))!;
        const v = shipmentView(s);
        ships.push({
          shipment_id: v.shipment_id,
          order_reference: v.order_reference,
          destination: v.destination,
          status: v.status,
          latest_eta: v.latest_eta,
          current_appointment: v.current_appointment,
          at_facility: v.at_facility,
        });
      }
      const pending = await one(
        `SELECT br.request_id, br.shipment_id, br.status FROM booking_requests br JOIN shipments s USING(shipment_id)
                                  WHERE s.driver_id = $1 AND br.status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER') LIMIT 1`,
        [ctx.driverId],
      );
      const closed = await q(
        `SELECT shipment_id, order_reference, current_status, original_eta_ts FROM shipments
                               WHERE driver_id = $1 AND current_status IN ('CANCELLED','COMPLETED') ORDER BY original_eta_ts`,
        [ctx.driverId],
      );
      return {
        driver: d,
        operational_time: hhmm(now),
        active_shipments: ships,
        open_request: pending,
        closed_shipments_today: closed.map((c) => ({
          shipment_id: c.shipment_id,
          order_reference: c.order_reference,
          status: c.current_status,
          planned_arrival: hhmm(c.original_eta_ts),
        })),
        note:
          ships.length > 1
            ? "More than one active shipment: ask which one unless the message makes it clear."
            : !ships.length && closed.length
              ? "No active shipment. If the driver asks about one listed as cancelled or completed, say so plainly and offer nothing to book."
              : undefined,
      };
    }
    case "getShipmentContext":
      return shipmentView(await ownShipment(ctx, a.shipment_id));

    case "setLanguagePreference":
      await q(
        `UPDATE conversation_state SET preferred_language = $2, language_confirmed = TRUE, updated_at = now() WHERE thread_id = $1`,
        [ctx.threadId, a.language],
      );
      ctx.language = a.language;
      return { ok: true, language: a.language };

    case "recordValidatedEtaUpdate": {
      const s = await ownShipment(ctx, a.shipment_id);
      if (["COMPLETED", "CANCELLED"].includes(s.status))
        return { error: "SHIPMENT_CLOSED", detail: `Shipment is ${s.status}` };
      const eta = resolveTime(a.eta, now);
      const rangeEnd = a.eta_range_end ? resolveTime(a.eta_range_end, now) : null;
      const earliest = a.earliest_start ? resolveTime(a.earliest_start, now) : null;
      // A new report without a stated limit keeps the driver's earlier limit for this shipment (e.g. "leave by 13:30").
      const prior = await one(
        `SELECT earliest_acceptable_ts, latest_acceptable_ts FROM driver_exceptions WHERE shipment_id = $1
                                AND exception_status <> 'DUPLICATE' ORDER BY reported_at DESC LIMIT 1`,
        [s.shipment_id],
      );
      const latest = a.latest_finish
        ? resolveTime(a.latest_finish, now)
        : prior?.latest_acceptable_ts
          ? new Date(prior.latest_acceptable_ts)
          : null;
      const missing = [a.duration_kind === "UNKNOWN" ? "duration_kind" : null].filter(Boolean) as string[];
      return withTx(async (tx) => {
        const st = await one<{ last_eta_source_ts: Date | null }>(
          `SELECT last_eta_source_ts FROM conversation_state WHERE thread_id = $1 FOR UPDATE`,
          [ctx.threadId],
          tx,
        );
        const interpretationId = newId("INT");
        await q(
          `INSERT INTO interpretations(interpretation_id, thread_id, driver_id, shipment_id, intent, language, eta_ts, eta_range_end_ts, uncertainty,
                   duration_kind, earliest_start_ts, latest_finish_ts, source_message_ids, missing_fields, next_action, provenance)
                 VALUES ($1,$2,$3,$4,'REPORT_DELAY',$5,$6,$7,$8,$9,$10,$11,$12,$13,'FIND_OPTIONS',$14)`,
          [
            interpretationId,
            ctx.threadId,
            ctx.driverId,
            s.shipment_id,
            ctx.language,
            eta,
            rangeEnd,
            a.confidence,
            a.duration_kind,
            earliest,
            latest,
            ctx.sourceMessageIds,
            missing,
            ctx.provenance,
          ],
          tx,
        );
        // Ordering guard: a message older than the last applied ETA must not override it.
        if (st?.last_eta_source_ts && ctx.sourceTs < new Date(st.last_eta_source_ts)) {
          return {
            status: "STALE_MESSAGE_IGNORED",
            interpretation_id: interpretationId,
            current_eta: hhmm(s.effective_eta),
          };
        }
        // Logical duplicate: same ETA already recorded for this shipment in this thread -> no new exception.
        const dedupeKey = `${ctx.driverId}-${s.shipment_id}-${eta.toISOString().slice(0, 16)}`;
        const existing = await one(
          `SELECT exception_id FROM driver_exceptions WHERE dedupe_key = $1 AND exception_status <> 'DUPLICATE'`,
          [dedupeKey],
          tx,
        );
        const etaId = newId("ETA");
        // created_at on the operational (demo) timeline, and never earlier than an existing row for this shipment:
        // v_latest_eta orders by created_at, and some supplied rows are stamped later than the demo clock.
        await q(
          `INSERT INTO eta_updates(eta_update_id, shipment_id, source_type, reported_by_driver_id, declared_eta_ts, confidence_code,
                   delay_reason_code, note, created_at) VALUES ($1,$2,'DRIVER_DECLARED',$3,$4,$5,$6,$7,
                   GREATEST($8::timestamptz, (SELECT max(created_at) + interval '1 second' FROM eta_updates WHERE shipment_id = $2))
                     + (clock_timestamp() - date_trunc('second', clock_timestamp())))`,
          [etaId, s.shipment_id, ctx.driverId, eta, a.confidence, a.reason_code, a.note, now],
          tx,
        );
        await q(
          `UPDATE shipments SET latest_eta_ts = $2, updated_at = $3 WHERE shipment_id = $1`,
          [s.shipment_id, eta, now],
          tx,
        );
        let exceptionId = existing?.exception_id as string | undefined;
        if (exceptionId) {
          await q(
            `UPDATE driver_exceptions SET earliest_acceptable_ts = COALESCE($2, earliest_acceptable_ts),
                    latest_acceptable_ts = COALESCE($3, latest_acceptable_ts) WHERE exception_id = $1`,
            [exceptionId, earliest, latest],
            tx,
          );
        } else {
          exceptionId = newId("EXC");
          const delay = Math.max(
            0,
            Math.round((eta.getTime() - new Date(s.appointment?.start ?? s.effective_eta).getTime()) / 60000),
          );
          const type =
            a.reason_code === "BREAKDOWN"
              ? "BREAKDOWN"
              : a.reason_code === "TRAFFIC"
                ? "TRAFFIC"
                : a.reason_code === "WEATHER"
                  ? "WEATHER"
                  : "DELAY";
          await q(
            `INSERT INTO driver_exceptions(exception_id, shipment_id, driver_id, thread_id, exception_type, reported_at, reported_delay_min,
                     declared_eta_ts, earliest_acceptable_ts, latest_acceptable_ts, severity_code, exception_status, description, dedupe_key)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'OPEN',$12,$13)`,
            [
              exceptionId,
              s.shipment_id,
              ctx.driverId,
              ctx.threadId,
              type,
              now,
              delay,
              eta,
              earliest,
              latest,
              delay >= 60 ? "HIGH" : "MEDIUM",
              a.note,
              dedupeKey,
            ],
            tx,
          );
        }
        await q(
          `UPDATE conversation_state SET last_eta_source_ts = $2, updated_at = now() WHERE thread_id = $1`,
          [ctx.threadId, ctx.sourceTs],
          tx,
        );
        await q(
          `UPDATE chat_threads SET shipment_id = $2, thread_intent = 'REPORT_DELAY' WHERE thread_id = $1`,
          [ctx.threadId, s.shipment_id],
          tx,
        );
        const appt = s.appointment;
        return {
          status: "RECORDED",
          interpretation_id: interpretationId,
          exception_id: exceptionId,
          logical_duplicate: !!existing,
          eta: hhmm(eta),
          confidence: a.confidence,
          current_appointment: appt ? `${appt.dock_code} ${hhmm(appt.start)}-${hhmm(appt.end)}` : null,
          current_appointment_still_workable: appt ? new Date(appt.start) >= addMin(eta, 30) : null,
          next_step: "ETA saved. Do not record it again. Next: call findFeasibleSlotOptions (or answer the driver).",
        };
      });
    }
    case "findFeasibleSlotOptions": {
      const s = await ownShipment(ctx, a.shipment_id);
      const saved = await one(
        `SELECT earliest_acceptable_ts, latest_acceptable_ts FROM driver_exceptions WHERE shipment_id = $1
                                AND exception_status <> 'DUPLICATE' ORDER BY reported_at DESC LIMIT 1`,
        [s.shipment_id],
      );
      const res = await findOptions(s.shipment_id, {
        driverEarliest: a.earliest_time ? resolveTime(a.earliest_time, now) : (saved?.earliest_acceptable_ts ?? null),
        latestFinish: a.latest_finish_time
          ? resolveTime(a.latest_finish_time, now)
          : (saved?.latest_acceptable_ts ?? null),
      });
      if (res.closed) return { status: "SHIPMENT_CLOSED", detail: `Shipment is ${res.closed}; nothing can be booked.` };
      const labelled = res.options.map((o, i) => ({
        label: "ABC"[i],
        slot_id: o.slot_id,
        dock: o.dock_code,
        start: hhmm(o.start),
        end: hhmm(o.end),
        why: o.why,
      }));
      await q(
        `UPDATE conversation_state SET shown_options = $2, shown_options_at = now(), updated_at = now() WHERE thread_id = $1`,
        [
          ctx.threadId,
          JSON.stringify({ shipment_id: s.shipment_id, options: labelled, evaluated_at_demo: res.evaluated_at_demo }),
        ],
      );
      if (labelled.length) {
        await q(
          `UPDATE driver_exceptions SET exception_status = 'SLOT_OPTIONS_SHARED' WHERE thread_id = $1 AND exception_status IN ('OPEN','NEEDS_INFORMATION')`,
          [ctx.threadId],
        );
      }
      if (!labelled.length) {
        // Business rule, enforced in code: no feasible slot -> a coordinator owns the case. The model only explains it.
        // The case carries the earliest safe slot tomorrow so the planner can propose it (the driver must consent).
        const nextDay = await findNextDayOption(s.shipment_id, {
          driverEarliest: saved?.earliest_acceptable_ts ? new Date(saved.earliest_acceptable_ts) : null,
          latestFinish: saved?.latest_acceptable_ts ? new Date(saved.latest_acceptable_ts) : null,
        });
        const nextDaySuggestion = nextDay
          ? {
              slot_id: nextDay.slot_id,
              dock: nextDay.dock_code,
              day: dayKey(new Date(nextDay.start)),
              start: hhmm(nextDay.start),
              end: hhmm(nextDay.end),
            }
          : null;
        const esc = await withTx((tx) =>
          createEscalation(tx, {
            reasonCode: "NO_FEASIBLE_SLOT",
            shipmentId: s.shipment_id,
            driverId: ctx.driverId,
            threadId: ctx.threadId,
            whyFailed: res.why_others_failed,
            actor: `agent:${ctx.provenance}`,
            correlationId: ctx.correlationId,
            summary: `No feasible ${res.compatible_docks.join("/")} slot after ${hhmm(res.earliest)} for ${s.shipment_id}: ${res.why_others_failed.slice(0, 2).join("; ")}`,
            optionsConsidered: nextDaySuggestion ? [{ kind: "NEXT_DAY", ...nextDaySuggestion }] : [],
            nextAction: nextDaySuggestion
              ? `Propose ${nextDaySuggestion.dock} ${nextDaySuggestion.start}-${nextDaySuggestion.end} on ${nextDaySuggestion.day} to the driver (needs their consent), or call them`
              : undefined,
          }),
        );
        return {
          status: "NO_FEASIBLE_OPTION",
          options: [],
          searched_from: hhmm(res.earliest),
          compatible_docks: res.compatible_docks,
          why_other_slots_failed: res.why_others_failed.slice(0, 4),
          escalated_case: esc.case_id,
          next_day_suggestion_for_coordinator: nextDaySuggestion,
          driver_message: t("escalated", ctx.language, { case: esc.case_id }),
          instruction: "Explain briefly why nothing fits, then include driver_message verbatim. Do not offer slots.",
        };
      }
      return {
        status: "OPTIONS",
        options: labelled,
        searched_from: hhmm(res.earliest),
        compatible_docks: res.compatible_docks,
        why_other_slots_failed: res.why_others_failed.slice(0, 4),
        reminder: "Options are not reserved.",
      };
    }
    case "requestReplacementHold": {
      const s = await ownShipment(ctx, a.shipment_id);
      const st = await one<{ shown_options: ShownOptions | null; fresh: boolean }>(
        `SELECT shown_options, shown_options_at > now() - make_interval(mins => $2) AS fresh FROM conversation_state WHERE thread_id = $1`,
        [ctx.threadId, OPTION_STALE_MIN],
      );
      const shown = st?.shown_options;
      const picked =
        shown?.shipment_id === s.shipment_id ? shown.options.find((o) => o.label === a.option_label) : null;
      if (!picked)
        return { status: "OPTION_NOT_SHOWN", detail: "That option was not shown for this shipment. Search again." };
      const refreshed = await findOptions(
        s.shipment_id,
        await import("@/domain/booking").then((m) => m.shipmentConstraints(s.shipment_id)),
      );
      const stillThere = refreshed.options.find(
        (o) => o.slot_id === picked.slot_id && hhmm(o.start) === picked.start && hhmm(o.end) === picked.end,
      );
      if (!st?.fresh || !stillThere) {
        const labelled = refreshed.options.map((o, i) => ({
          label: "ABC"[i],
          slot_id: o.slot_id,
          dock: o.dock_code,
          start: hhmm(o.start),
          end: hhmm(o.end),
          why: o.why,
        }));
        await q(`UPDATE conversation_state SET shown_options = $2, shown_options_at = now() WHERE thread_id = $1`, [
          ctx.threadId,
          JSON.stringify({ shipment_id: s.shipment_id, options: labelled }),
        ]);
        return {
          status: stillThere ? "OPTIONS_STALE_REFRESHED" : "OPTION_NO_LONGER_AVAILABLE",
          picked: picked.label + ") " + picked.dock + " " + picked.start,
          refreshed_options: labelled,
          instruction: "Show the refreshed options and ask the driver to choose again.",
        };
      }
      const res = await requestReplacement({
        shipmentId: s.shipment_id,
        slotId: picked.slot_id,
        threadId: ctx.threadId,
        requestedBy: `driver:${ctx.driverId}`,
        idempotencyKey: `${ctx.threadId}:${ctx.sourceMessageIds.join(",")}:${picked.slot_id}`,
        correlationId: ctx.correlationId,
      });
      await q(
        `INSERT INTO interpretations(interpretation_id, thread_id, driver_id, shipment_id, intent, language, explicit_consent,
                 source_message_ids, next_action, provenance) VALUES ($1,$2,$3,$4,'SELECT_OPTION',$5,TRUE,$6,'AWAIT_PLANNER',$7)`,
        [newId("INT"), ctx.threadId, ctx.driverId, s.shipment_id, ctx.language, ctx.sourceMessageIds, ctx.provenance],
      );
      if (res.status === "PENDING_APPROVAL" || res.status === "DUPLICATE") {
        const req = await one(
          `SELECT br.request_id, d.dock_code, br.service_start, br.service_end FROM booking_requests br JOIN docks d USING(dock_id)
                                WHERE br.request_id = $1`,
          [res.request_id],
        );
        return {
          status: "PENDING_APPROVAL",
          request_id: req!.request_id,
          driver_message: t("request_pending", ctx.language, {
            dock: req!.dock_code,
            start: hhmm(req!.service_start),
            end: hhmm(req!.service_end),
            order: s.order_reference,
            request: req!.request_id,
          }),
        };
      }
      const labelled = (res.alternatives ?? []).map((o, i) => ({
        label: "ABC"[i],
        slot_id: o.slot_id,
        dock: o.dock_code,
        start: hhmm(o.start),
        end: hhmm(o.end),
      }));
      await q(`UPDATE conversation_state SET shown_options = $2, shown_options_at = now() WHERE thread_id = $1`, [
        ctx.threadId,
        JSON.stringify({ shipment_id: s.shipment_id, options: labelled }),
      ]);
      return {
        status: res.status,
        reasons: res.reasons,
        refreshed_options: labelled,
        instruction:
          "Tell the driver plainly that this slot was just taken or is no longer feasible, then show the refreshed options.",
      };
    }
    case "getBookingRequestStatus":
      await ownShipment(ctx, a.shipment_id);
      return requestStatus(a.shipment_id);

    case "withdrawPendingRequest": {
      await ownShipment(ctx, a.shipment_id);
      const r = await one(
        `SELECT request_id FROM booking_requests WHERE shipment_id = $1 AND status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER')`,
        [a.shipment_id],
      );
      if (!r) return { status: "NOTHING_PENDING" };
      return withdrawRequest(r.request_id, `driver:${ctx.driverId}`) as never;
    }
    case "respondToPlannerProposal": {
      await ownShipment(ctx, a.shipment_id);
      const r = await one(
        `SELECT request_id FROM booking_requests WHERE shipment_id = $1 AND status = 'PROPOSED_TO_DRIVER'`,
        [a.shipment_id],
      );
      if (!r) return { status: "NO_PROPOSAL" };
      const out = a.accept
        ? await acceptProposal(r.request_id, `driver:${ctx.driverId}`)
        : await withdrawRequest(r.request_id, `driver:${ctx.driverId}`);
      return out as never;
    }
    case "requestCancellation": {
      await ownShipment(ctx, a.shipment_id);
      return requestCancellation({
        shipmentId: a.shipment_id,
        threadId: ctx.threadId,
        requestedBy: `driver:${ctx.driverId}`,
        reason: a.reason,
      }) as never;
    }
    case "createPlannerEscalation": {
      if (a.shipment_id) await ownShipment(ctx, a.shipment_id);
      const shown = (await one(`SELECT shown_options FROM conversation_state WHERE thread_id = $1`, [ctx.threadId]))
        ?.shown_options;
      const why = a.shipment_id ? (await findOptions(a.shipment_id)).why_others_failed : [];
      const res = await withTx((tx) =>
        createEscalation(tx, {
          reasonCode: a.reason_code,
          summary: a.summary,
          shipmentId: a.shipment_id,
          driverId: ctx.driverId,
          threadId: ctx.threadId,
          optionsConsidered: shown?.options ?? [],
          whyFailed: why,
          actor: `agent:${ctx.provenance}`,
          correlationId: ctx.correlationId,
        }),
      );
      return {
        status: "ESCALATED",
        case_id: res.case_id,
        driver_message: t("escalated", ctx.language, { case: res.case_id }),
      };
    }
  }
}
