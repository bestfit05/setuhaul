/**
 * Transactional outbox: business changes and the messages announcing them commit together. Dispatch happens
 * afterwards (channels/dispatch.ts) with bounded retries. A send can't be atomic with a commit, so outcomes
 * the provider never confirmed are recorded as UNCERTAIN, never re-run as booking changes.
 */
import { newId, one, q, type Db } from "@/lib/db";

export async function threadRecipient(db: Db, threadId: string) {
  return one<{
    channel: "WHATSAPP" | "SIMULATOR";
    external_id: string;
    preferred_language: string | null;
    mode: string;
  }>(
    `SELECT cs.channel, ci.external_id, cs.preferred_language, cs.mode
       FROM conversation_state cs JOIN channel_identities ci ON ci.identity_id = cs.identity_id
      WHERE cs.thread_id = $1`,
    [threadId],
    db,
  );
}

export async function enqueueMessage(
  db: Db,
  m: {
    threadId: string;
    body: string;
    causedBy?: string;
    correlationId?: string | null;
    kind?: "SESSION_TEXT" | "TEMPLATE";
    templateName?: string;
  },
) {
  const r = await threadRecipient(db, m.threadId);
  if (!r) return null;
  const id = newId("OUT");
  await q(
    `INSERT INTO outbound_messages(outbound_id, thread_id, channel, recipient, body, message_kind, template_name, caused_by, correlation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      id,
      m.threadId,
      r.channel,
      r.external_id,
      m.body,
      m.kind ?? "SESSION_TEXT",
      m.templateName ?? null,
      m.causedBy ?? null,
      m.correlationId ?? null,
    ],
    db,
  );
  // Mirror into the seed conversation record so history shows exactly what the driver was told.
  await q(
    `INSERT INTO chat_messages(chat_message_id, thread_id, sender_type, sender_reference, message_text, message_ts)
     VALUES ($1,$2,'AGENT',$3,$4, now())`,
    [newId("MSG"), m.threadId, m.causedBy ?? "system", m.body],
    db,
  );
  return id;
}

export async function threadLanguage(db: Db, threadId: string | null) {
  if (!threadId) return "en";
  const r = await one<{ preferred_language: string | null }>(
    "SELECT preferred_language FROM conversation_state WHERE thread_id = $1",
    [threadId],
    db,
  );
  return (r?.preferred_language ?? "en") as "en" | "hi" | "hinglish";
}
