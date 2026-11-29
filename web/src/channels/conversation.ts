/**
 * Channel-independent message handling, shared by WhatsApp and the simulator.
 * identity -> thread -> dedupe -> store -> (human takeover? stop) -> agent or guided fallback -> outbox reply.
 */
import { newId, one, q, withTx } from "@/lib/db";
import { audit } from "@/domain/audit";
import { createEscalation } from "@/domain/escalation";
import { detectLang, normalizeLang, t, type Lang } from "@/domain/i18n";
import { enqueueMessage } from "@/domain/outbox";
import { FALLBACK_PROVENANCE, runFallbackTurn } from "@/agent/fallback";
import { modelConfig, modelGate } from "@/agent/model";
import { runAgentTurn } from "@/agent/run";
import type { ToolContext } from "@/agent/tools";

export interface InboundMessage {
  channel: "WHATSAPP" | "SIMULATOR";
  externalSender: string; // wa_id or sim-<driver>
  text: string;
  providerMessageId: string; // dedupe key
  providerTs: Date;
  correlationId: string;
}

export interface HandleResult {
  status: "REPLIED" | "DUPLICATE" | "UNKNOWN_SENDER" | "HUMAN_MODE" | "NO_REPLY";
  threadId?: string;
  reply?: string;
  engine?: "model" | "fallback";
  fallbackReason?: string;
  toolCalls?: { name: string; input: unknown; output: Record<string, unknown> }[];
}

const LANG_FOOTER: Record<Lang, string> = {
  en: "(Reply 1 English · 2 हिंदी · 3 Hinglish to change language)",
  hi: "(भाषा बदलने के लिए: 1 English · 2 हिंदी · 3 Hinglish)",
  hinglish: "(Language badalne ke liye: 1 English · 2 हिंदी · 3 Hinglish)",
};

export async function handleInbound(m: InboundMessage): Promise<HandleResult> {
  const identity = await one<{ identity_id: string; driver_id: string; driver_status: string }>(
    `SELECT ci.identity_id, ci.driver_id, d.driver_status FROM channel_identities ci JOIN drivers d USING(driver_id)
      WHERE ci.channel = $1 AND ci.external_id = $2 AND ci.active`,
    [m.channel, m.externalSender],
  );
  if (!identity) {
    // Onboarding path for unknown senders: no shipment data, one reply, a case for an administrator.
    await withTx((tx) =>
      createEscalation(tx, {
        reasonCode: "UNKNOWN_SENDER",
        summary: `Unenrolled ${m.channel} sender ${mask(m.externalSender)}`,
        actor: "system",
        correlationId: m.correlationId,
      }),
    );
    return { status: "UNKNOWN_SENDER", reply: t("unknown_sender", detectLang(m.text)) };
  }

  // Thread: reuse the driver's open conversation on this identity, else open a new one.
  const threadId = await withTx(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('identity:' || $1))", [identity.identity_id]);
    const open = await one<{ thread_id: string }>(
      `SELECT cs.thread_id FROM conversation_state cs JOIN chat_threads t USING(thread_id)
        WHERE cs.identity_id = $1 AND t.thread_status NOT IN ('CLOSED') AND (t.closed_at IS NULL)
          AND cs.updated_at > now() - interval '24 hours'
        ORDER BY cs.updated_at DESC LIMIT 1`,
      [identity.identity_id],
      tx,
    );
    if (open) return open.thread_id;
    const id = newId("THR");
    await q(
      `INSERT INTO chat_threads(thread_id, driver_id, opened_at, thread_status, thread_intent) VALUES ($1,$2,now(),'OPEN','UNKNOWN')`,
      [id, identity.driver_id],
      tx,
    );
    await q(
      `INSERT INTO conversation_state(thread_id, channel, identity_id) VALUES ($1,$2,$3)`,
      [id, m.channel, identity.identity_id],
      tx,
    );
    return id;
  });

  // Dedupe at the business record: the same provider message id is stored once.
  const inserted = await q(
    `INSERT INTO chat_messages(chat_message_id, thread_id, sender_type, sender_reference, message_text, message_ts, external_message_id)
     VALUES ($1,$2,'DRIVER',$3,$4,now(),$5) ON CONFLICT (external_message_id) WHERE external_message_id IS NOT NULL AND NOT is_duplicate DO NOTHING
     RETURNING chat_message_id`,
    [newId("MSG"), threadId, identity.driver_id, m.text, m.providerMessageId],
  );
  if (!inserted.length) return { status: "DUPLICATE", threadId };
  const msgId = inserted[0].chat_message_id as string;

  const state = await one<{
    mode: string;
    preferred_language: Lang | null;
    language_confirmed: boolean;
    fallback_step: string | null;
    has_options: boolean;
  }>(
    `UPDATE conversation_state SET last_driver_message_at = now(), updated_at = now() WHERE thread_id = $1
     RETURNING mode, preferred_language, language_confirmed, fallback_step, shown_options IS NOT NULL AS has_options`,
    [threadId],
  );
  if (state!.mode === "HUMAN") return { status: "HUMAN_MODE", threadId }; // coordinator is handling it; bot stays silent

  // Language: explicit choice wins; otherwise infer once and offer the choice.
  // Digits mean a language only when no numbered menu (shipment / option list) is open.
  const menuOpen = (!!state!.fallback_step && state!.fallback_step !== "ASK_ETA") || state!.has_options;
  const word = m.text.trim();
  const explicit = /^\d$/.test(word) && menuOpen ? null : normalizeLang(word);
  let lang: Lang = state!.preferred_language ?? detectLang(m.text);
  let firstContact = false;
  if (explicit && m.text.trim().length <= 8) {
    lang = explicit;
    await q(`UPDATE conversation_state SET preferred_language = $2, language_confirmed = TRUE WHERE thread_id = $1`, [
      threadId,
      lang,
    ]);
  } else if (!state!.preferred_language) {
    firstContact = true;
    await q(`UPDATE conversation_state SET preferred_language = $2 WHERE thread_id = $1`, [threadId, lang]);
  }

  const ctx: ToolContext = {
    driverId: identity.driver_id,
    threadId,
    language: lang,
    sourceMessageIds: [msgId],
    sourceTs: m.providerTs,
    correlationId: m.correlationId,
    provenance: FALLBACK_PROVENANCE,
  };

  let reply = "";
  let engine: "model" | "fallback" = "fallback";
  let fallbackReason: string | undefined;
  let toolCalls: HandleResult["toolCalls"] = [];
  const gate = await modelGate();
  if (gate.allowed) {
    try {
      ctx.provenance = `model:${modelConfig().model}`;
      const turn = await runAgentTurn(ctx, m.text);
      toolCalls = turn.toolCalls;
      if (turn.reply) {
        reply = turn.reply;
        engine = "model";
      } else fallbackReason = `model stop_reason=${turn.stopReason}`;
    } catch (e) {
      fallbackReason = `model error: ${(e as Error).message.slice(0, 160)}`;
    }
  } else fallbackReason = gate.reason;

  if (engine === "fallback") {
    ctx.provenance = FALLBACK_PROVENANCE;
    ctx.callSignatures = new Map(); // the fallback gets its own repeat guard, independent of the model's turn
    try {
      reply =
        explicit && m.text.trim().length <= 8 ? t("automation_resumed", lang) : await runFallbackTurn(ctx, m.text);
    } catch (e) {
      await withTx((tx) =>
        createEscalation(tx, {
          reasonCode: "AGENT_UNAVAILABLE",
          summary: `Guided flow failed: ${(e as Error).message}`,
          driverId: identity.driver_id,
          threadId,
          actor: "system",
          correlationId: m.correlationId,
        }),
      );
      reply = t("escalated", lang, { case: "-" });
    }
  }
  if (firstContact && !state!.language_confirmed) reply = `${reply}\n\n${LANG_FOOTER[lang]}`;

  await withTx(async (tx) => {
    await enqueueMessage(tx, { threadId, body: reply, causedBy: `reply:${msgId}`, correlationId: m.correlationId });
    await audit(tx, {
      actor: `driver:${identity.driver_id}`,
      action: "MESSAGE_HANDLED",
      entityType: "chat_thread",
      entityId: threadId,
      after: { engine, fallbackReason, tools: toolCalls?.map((c) => c.name) },
      correlationId: m.correlationId,
    });
  });
  return { status: "REPLIED", threadId, reply, engine, fallbackReason, toolCalls };
}

export function mask(id: string) {
  return id.length > 4 ? `${"•".repeat(Math.max(0, id.length - 4))}${id.slice(-4)}` : "••••";
}
