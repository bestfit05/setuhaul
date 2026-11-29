/**
 * Append-only audit trail. Every state change writes one row inside the same transaction as the change,
 * so the activity log can never disagree with the data it describes.
 */
import { q, type Db } from "@/lib/db";

export async function audit(
  db: Db,
  e: {
    actor: string;
    action: string;
    entityType?: string;
    entityId?: string;
    reason?: string | null;
    before?: unknown;
    after?: unknown;
    correlationId?: string | null;
  },
) {
  await q(
    `INSERT INTO audit_events(actor, action, entity_type, entity_id, reason, before_state, after_state, correlation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      e.actor,
      e.action,
      e.entityType ?? null,
      e.entityId ?? null,
      e.reason ?? null,
      e.before === undefined ? null : JSON.stringify(e.before),
      e.after === undefined ? null : JSON.stringify(e.after),
      e.correlationId ?? null,
    ],
    db,
  );
}
