/**
 * Recoverable background processing on a database queue (no in-memory state):
 *   - inbox:  inbound_events  RECEIVED -> PROCESSING (lease) -> DONE | FAILED (backoff) ; expired leases are reclaimed
 *   - outbox: outbound_messages PENDING -> SENDING (lease) -> SENT | FAILED (backoff) | BLOCKED | UNCERTAIN
 *   - expiry: overdue booking requests are expired and drivers told
 * Wakeups: `after()` on every webhook / simulator message / planner action, the /api/jobs/tick endpoint (Vercel
 * cron and an authenticated "Run jobs now" button), and opportunistic ticks when staff pages load.
 */
import { newId, one, q, withTx } from "@/lib/db";
import { expireStale } from "@/domain/booking";
import { createEscalation } from "@/domain/escalation";
import { getSetting } from "@/domain/settings";
import { demoNow } from "@/domain/clock";
import { ensureSlotCalendar } from "@/domain/slot-calendar";
import { addDays, dayKey } from "@/engine";
import { countUsage } from "@/agent/model";
import { handleInbound } from "@/channels/conversation";
import { sendWhatsappText, whatsappChannelReady, whatsappTransport } from "@/channels/transport";

const LEASE_MIN = 2;
const MAX_ATTEMPTS = 5;
const STATUS_RANK: Record<string, number> = {
  PENDING: 0,
  SENDING: 1,
  UNCERTAIN: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
  FAILED: 5,
  BLOCKED: 5,
};

export async function processInbox(limit = 10) {
  const events = await q(
    `UPDATE inbound_events SET status = 'PROCESSING', attempts = attempts + 1, locked_until = now() + make_interval(mins => $2)
      WHERE event_id IN (
        SELECT event_id FROM inbound_events
         WHERE (status IN ('RECEIVED','FAILED') OR (status = 'PROCESSING' AND locked_until < now())) AND attempts < $3
         ORDER BY provider_ts NULLS LAST, received_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING *`,
    [limit, LEASE_MIN, MAX_ATTEMPTS],
  );
  let done = 0;
  for (const e of events) {
    try {
      if (e.event_kind === "MESSAGE") {
        const res = await handleInbound({
          channel: e.channel,
          externalSender: e.external_sender,
          text:
            e.payload.text?.body ??
            e.payload.interactive?.button_reply?.title ??
            e.payload.interactive?.list_reply?.title ??
            e.payload.button?.text ??
            "",
          providerMessageId: e.payload.id,
          providerTs: e.provider_ts ?? e.received_at,
          correlationId: e.correlation_id,
        });
        if (res.status === "UNKNOWN_SENDER" && res.reply) {
          await q(
            `INSERT INTO outbound_messages(outbound_id, channel, recipient, body, caused_by, correlation_id)
                   VALUES ($1,$2,$3,$4,'unknown_sender',$5)`,
            [newId("OUT"), e.channel, e.external_sender, res.reply, e.correlation_id],
          );
        }
      } else if (e.event_kind === "STATUS") {
        await applyStatus(e.payload, e.provider_ts);
      }
      await q(
        `UPDATE inbound_events SET status = $2, processed_at = now(), locked_until = NULL, last_error = NULL WHERE event_id = $1`,
        [e.event_id, e.event_kind === "UNSUPPORTED" ? "IGNORED" : "DONE"],
      );
      done++;
    } catch (err) {
      await q(
        `UPDATE inbound_events SET status = 'FAILED', locked_until = now() + make_interval(secs => 30 * attempts), last_error = $2 WHERE event_id = $1`,
        [e.event_id, (err as Error).message.slice(0, 500)],
      );
    }
  }
  return done;
}

/** Apply a delivery status only if it is newer than what we already recorded (out-of-order safe). */
/** Stored STATUS payload: the provider message id and its delivery status (Meta and Twilio share this shape). */
interface StatusPayload {
  id: string;
  status: string;
  errors?: unknown;
}

async function applyStatus(st: StatusPayload, providerTs: Date | null) {
  const map: Record<string, string> = { sent: "SENT", delivered: "DELIVERED", read: "READ", failed: "FAILED" };
  const next = map[st.status];
  if (!next) return;
  const row = await one(
    `SELECT outbound_id, status, last_status_ts, thread_id FROM outbound_messages WHERE provider_message_id = $1`,
    [st.id],
  );
  if (!row) return;
  const newer = !row.last_status_ts || !providerTs || new Date(providerTs) >= new Date(row.last_status_ts);
  const higher = (STATUS_RANK[next] ?? 0) > (STATUS_RANK[row.status] ?? 0);
  if (!newer && !higher) return;
  if (!higher && next !== "FAILED") return; // "sent" arriving after "read" never downgrades
  await q(
    `UPDATE outbound_messages SET status = $2, last_status_ts = $3, last_error = COALESCE($4, last_error) WHERE outbound_id = $1`,
    [row.outbound_id, next, providerTs, st.errors ? JSON.stringify(st.errors).slice(0, 500) : null],
  );
  if (next === "FAILED") await notificationFailed(row.outbound_id, row.thread_id, "Provider reported delivery failure");
}

async function notificationFailed(outboundId: string, threadId: string | null, why: string) {
  await withTx((tx) =>
    createEscalation(tx, {
      reasonCode: "NOTIFICATION_FAILED",
      threadId,
      summary: `Outbound ${outboundId} not delivered: ${why}. The booking state is unchanged; resend from the inbox.`,
      actor: "system",
      nextAction: "Check the driver's number/opt-in, then use Resend. Do not repeat the booking action.",
    }),
  );
}

export async function dispatchOutbox(limit = 20) {
  const cost = await getSetting("cost_controls");
  const faults = (await one(`SELECT value FROM app_settings WHERE key = 'fault_injection'`))?.value ?? {};
  const msgs = await q(
    `UPDATE outbound_messages SET status = 'SENDING', attempts = attempts + 1, locked_until = now() + make_interval(mins => $2)
      WHERE outbound_id IN (
        SELECT outbound_id FROM outbound_messages
         WHERE (status IN ('PENDING','FAILED') AND next_attempt_at <= now() AND attempts < $3)
            OR (status = 'SENDING' AND locked_until < now())
         ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING *`,
    [limit, LEASE_MIN, MAX_ATTEMPTS],
  );
  let sent = 0;
  for (const m of msgs) {
    const finish = (status: string, extra: { error?: string; providerId?: string; retryInSec?: number } = {}) =>
      q(
        `UPDATE outbound_messages SET status = $2, last_error = $3, provider_message_id = COALESCE($4, provider_message_id),
              sent_at = CASE WHEN $2 IN ('SENT','DELIVERED') THEN now() ELSE sent_at END,
              next_attempt_at = now() + make_interval(secs => $5), locked_until = NULL WHERE outbound_id = $1`,
        [m.outbound_id, status, extra.error ?? null, extra.providerId ?? null, extra.retryInSec ?? 0],
      );

    if (m.channel === "SIMULATOR") {
      if ((faults.fail_simulator_sends ?? 0) > 0) {
        await q(
          `UPDATE app_settings SET value = jsonb_set(value, '{fail_simulator_sends}', to_jsonb(GREATEST(0, (value->>'fail_simulator_sends')::int - 1))) WHERE key = 'fault_injection'`,
        );
        await finish("FAILED", {
          error: "Injected failure (fault_injection.fail_simulator_sends)",
          retryInSec: 3600 * 24 * 365,
        });
        await notificationFailed(m.outbound_id, m.thread_id, "Injected simulator failure");
        continue;
      }
      await finish("DELIVERED", { providerId: `sim-${m.outbound_id}` });
      sent++;
      continue;
    }
    // WHATSAPP
    if (!whatsappChannelReady().outbound) {
      await finish("BLOCKED", { error: `WhatsApp sending is not configured (${whatsappTransport()})` });
      continue;
    }
    const st = m.thread_id
      ? await one(
          `SELECT last_driver_message_at > now() - interval '24 hours' AS open FROM conversation_state WHERE thread_id = $1`,
          [m.thread_id],
        )
      : { open: true };
    if (!st?.open && m.message_kind !== "TEMPLATE") {
      await finish("BLOCKED", { error: "Outside the 24h customer service window; an approved template is required" });
      await notificationFailed(m.outbound_id, m.thread_id, "service window closed");
      continue;
    }
    if (m.message_kind === "TEMPLATE" && (cost.zero_cost_mode || !cost.allow_template_sends)) {
      await finish("BLOCKED", { error: "Template sends are disabled in zero-cost mode" });
      continue;
    }
    const used = await one(
      `SELECT value FROM usage_counters WHERE counter_key = 'whatsapp_sends' AND period = CURRENT_DATE`,
    );
    if (Number(used?.value ?? 0) >= cost.daily_whatsapp_sends) {
      await finish("BLOCKED", { error: "Daily WhatsApp send cap reached" });
      continue;
    }
    const r = await sendWhatsappText(m.recipient, m.body);
    await countUsage("whatsapp_sends");
    if (r.ok) {
      await finish("SENT", { providerId: r.providerMessageId });
      sent++;
    } else if (r.uncertain) {
      await finish("UNCERTAIN", { error: r.error, retryInSec: 3600 * 24 * 365 });
      await notificationFailed(m.outbound_id, m.thread_id, `send outcome unknown (${r.error}); check before resending`);
    } else if (r.retryable && m.attempts < MAX_ATTEMPTS)
      await finish("FAILED", { error: r.error, retryInSec: 30 * 2 ** m.attempts });
    else {
      await finish("FAILED", { error: r.error, retryInSec: 3600 * 24 * 365 });
      await notificationFailed(m.outbound_id, m.thread_id, r.error);
    }
  }
  return sent;
}

/** Operator resend: re-queues the same message text. Never re-runs the booking change that caused it. */
export async function resendOutbound(outboundId: string, actor: string) {
  const r = await q(
    `UPDATE outbound_messages SET status = 'PENDING', attempts = 0, next_attempt_at = now(), last_error = NULL, locked_until = NULL
                      WHERE outbound_id = $1 AND status IN ('FAILED','BLOCKED','UNCERTAIN') RETURNING outbound_id`,
    [outboundId],
  );
  await q(
    `INSERT INTO audit_events(actor, action, entity_type, entity_id) VALUES ($1,'OUTBOUND_RESEND','outbound_message',$2)`,
    [actor, outboundId],
  );
  return r.length > 0;
}

export async function tick() {
  const expired = await withTx((tx) => expireStale(tx));
  const inbound = await processInbox();
  const outbound = await dispatchOutbox();
  return { expired, inbound, outbound };
}

/** Daily maintenance: keep every facility's slot calendar materialised for the planning horizon. */
export async function maintainSlotCalendar(days = 7) {
  const today = dayKey(await demoNow());
  const horizon = Array.from({ length: days }, (_, i) => addDays(today, i));
  let added = 0;
  for (const { facility_id } of await q<{ facility_id: string }>(`SELECT facility_id FROM facilities`))
    added += await ensureSlotCalendar(facility_id, horizon);
  return added;
}
