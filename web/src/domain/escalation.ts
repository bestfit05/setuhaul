/**
 * Escalation to a human coordinator. A case carries the full context (shipment, driver constraints, why each
 * option failed) so the coordinator never has to re-ask the driver. Reason codes below are stable identifiers.
 */
import { newId, one, q, type Db } from "@/lib/db";
import { audit } from "./audit";
import { hhmm } from "./clock";
import { loadShipment, shipmentView } from "./shipment";

export const REASONS: Record<string, string> = {
  NO_FEASIBLE_SLOT: "No compatible slot exists in the window the truck can make",
  AFTER_HOURS_APPROVAL: "Only an after-hours start would work; needs manual approval",
  SAFETY: "Driver reported a safety issue",
  PENALTY_OR_COMMITMENT: "Penalty, compensation or customer-commitment decision",
  CONTRADICTORY_DATA: "Driver statement conflicts with system records",
  UNRESOLVED_AMBIGUITY: "Request still unclear after clarification",
  DRIVER_ASKED_FOR_PERSON: "Driver asked to speak to a person",
  AFFECTED_BY_OUTAGE: "A dock outage affects an existing commitment",
  NOTIFICATION_FAILED: "A driver notification could not be delivered",
  UNKNOWN_SENDER: "Message from an unenrolled sender",
  AGENT_UNAVAILABLE: "AI agent unavailable and the guided flow could not resolve the request",
  OUT_OF_SCOPE: "Outside what the exception service handles",
};

const URGENCY: Record<string, string> = {
  SAFETY: "CRITICAL",
  NO_FEASIBLE_SLOT: "HIGH",
  AFFECTED_BY_OUTAGE: "HIGH",
  NOTIFICATION_FAILED: "HIGH",
  DRIVER_ASKED_FOR_PERSON: "MEDIUM",
  CONTRADICTORY_DATA: "MEDIUM",
};

export async function createEscalation(
  db: Db,
  e: {
    reasonCode: string;
    summary: string;
    shipmentId?: string | null;
    driverId?: string | null;
    threadId?: string | null;
    optionsConsidered?: unknown[];
    whyFailed?: string[];
    constraints?: Record<string, unknown>;
    nextAction?: string;
    actor: string;
    correlationId?: string | null;
  },
) {
  const reasonCode = REASONS[e.reasonCode] ? e.reasonCode : "OUT_OF_SCOPE";
  // One open case per thread+reason: a repeated escalation updates the existing case instead of duplicating it.
  if (e.threadId) {
    const existing = await one<{ case_id: string }>(
      `SELECT case_id FROM escalation_cases WHERE thread_id = $1 AND reason_code = $2 AND status <> 'RESOLVED'`,
      [e.threadId, reasonCode],
      db,
    );
    if (existing) {
      await q(
        `UPDATE escalation_cases SET summary = $2, updated_at = now() WHERE case_id = $1`,
        [existing.case_id, e.summary],
        db,
      );
      return { case_id: existing.case_id, reason_code: reasonCode, deduplicated: true };
    }
  }
  const ship = e.shipmentId ? await loadShipment(e.shipmentId, db) : null;
  const recent = e.threadId
    ? (
        await q(
          `SELECT sender_type, message_text, message_ts FROM chat_messages WHERE thread_id = $1
                ORDER BY message_ts DESC LIMIT 8`,
          [e.threadId],
          db,
        )
      ).reverse()
    : [];
  const interp = e.threadId
    ? await one(
        `SELECT intent, eta_ts, uncertainty, duration_kind, latest_finish_ts, missing_fields, provenance
                   FROM interpretations WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [e.threadId],
        db,
      )
    : null;
  const context = {
    reason: REASONS[reasonCode],
    shipment: ship ? shipmentView(ship) : null,
    eta: ship ? { latest: hhmm(ship.effective_eta), source: ship.eta_source, confidence: ship.eta_confidence } : null,
    interpreted_facts: interp,
    driver_constraints: e.constraints ?? {},
    options_considered: e.optionsConsidered ?? [],
    why_automatic_options_failed: e.whyFailed ?? [],
    original_messages: recent,
  };
  const caseId = newId("CASE");
  await q(
    `INSERT INTO escalation_cases(case_id, shipment_id, driver_id, thread_id, facility_id, reason_code, summary, context, urgency, next_action)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      caseId,
      e.shipmentId ?? null,
      e.driverId ?? ship?.driver_id ?? null,
      e.threadId ?? null,
      ship?.facility_id ?? null,
      reasonCode,
      e.summary,
      JSON.stringify(context),
      URGENCY[reasonCode] ?? "MEDIUM",
      e.nextAction ?? "Coordinator to review and contact the driver",
    ],
    db,
  );
  if (e.threadId) {
    await q(`UPDATE chat_threads SET thread_status = 'ESCALATED' WHERE thread_id = $1`, [e.threadId], db);
    await q(
      `UPDATE driver_exceptions SET exception_status = 'ESCALATED'
              WHERE thread_id = $1 AND exception_status NOT IN ('DUPLICATE','RESOLVED','CANCELLED')`,
      [e.threadId],
      db,
    );
  }
  await audit(db, {
    actor: e.actor,
    action: "ESCALATE",
    entityType: "escalation_case",
    entityId: caseId,
    reason: e.summary,
    after: { reasonCode },
    correlationId: e.correlationId,
  });
  return { case_id: caseId, reason_code: reasonCode, deduplicated: false };
}
