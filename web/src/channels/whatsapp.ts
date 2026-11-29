/**
 * Meta WhatsApp Cloud API: webhook verification, signature validation, payload parsing and sending.
 * Configuration is server-side only:
 *   WHATSAPP_VERIFY_TOKEN       GET handshake token you choose and enter in the Meta app dashboard
 *   WHATSAPP_APP_SECRET         App secret, used to validate X-Hub-Signature-256 on every POST
 *   WHATSAPP_ACCESS_TOKEN       System-user / temporary token with whatsapp_business_messaging
 *   WHATSAPP_PHONE_NUMBER_ID    Sender phone number id (test number or live number)
 *   WHATSAPP_GRAPH_VERSION      Graph API version, e.g. v23.0
 *   WHATSAPP_ENV                TEST | LIVE (enrolled identities must match)
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export function whatsappConfig() {
  return {
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN ?? "",
    appSecret: process.env.WHATSAPP_APP_SECRET ?? "",
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? "",
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? "",
    graphVersion: process.env.WHATSAPP_GRAPH_VERSION ?? "v23.0",
    env: (process.env.WHATSAPP_ENV ?? "TEST") as "TEST" | "LIVE",
  };
}

export function whatsappReady() {
  const c = whatsappConfig();
  return { inbound: !!(c.verifyToken && c.appSecret), outbound: !!(c.accessToken && c.phoneNumberId) };
}

/** Constant-time check of Meta's X-Hub-Signature-256 over the exact raw body. */
export function validSignature(
  rawBody: string,
  header: string | null,
  appSecret = whatsappConfig().appSecret,
): boolean {
  if (!header || !appSecret || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const got = header.slice(7);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(expected, "hex"));
}

export interface ParsedEvent {
  eventId: string;
  kind: "MESSAGE" | "STATUS" | "UNSUPPORTED";
  sender: string | null;
  providerTs: Date | null;
  text?: string;
  status?: string;
  providerMessageId?: string;
  errors?: unknown;
  raw: unknown;
}

/** The subset of Meta's webhook payload that this service reads. Every field is optional on the wire. */
interface MetaInboundMessage {
  id: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  interactive?: { button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
  button?: { text?: string; payload?: string };
}
interface MetaStatus {
  id: string;
  status: string;
  recipient_id?: string;
  timestamp?: string;
  errors?: unknown;
}
interface MetaWebhookBody {
  entry?: { changes?: { value?: { messages?: MetaInboundMessage[]; statuses?: MetaStatus[] } }[] }[];
}

/** Flatten a webhook payload into individual events (messages and statuses). */
export function parseWebhook(payload: unknown): ParsedEvent[] {
  const body = payload as MetaWebhookBody | null;
  const out: ParsedEvent[] = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const v = change?.value ?? {};
      for (const msg of v.messages ?? []) {
        const ts = msg.timestamp ? new Date(Number(msg.timestamp) * 1000) : null;
        let text: string | undefined;
        if (msg.type === "text") text = msg.text?.body;
        else if (msg.type === "interactive")
          text =
            msg.interactive?.button_reply?.title ??
            msg.interactive?.list_reply?.title ??
            msg.interactive?.button_reply?.id ??
            msg.interactive?.list_reply?.id;
        else if (msg.type === "button") text = msg.button?.text ?? msg.button?.payload;
        out.push({
          eventId: `msg:${msg.id}`,
          kind: text ? "MESSAGE" : "UNSUPPORTED",
          sender: msg.from ?? null,
          providerTs: ts,
          text,
          providerMessageId: msg.id,
          raw: msg,
        });
      }
      for (const st of v.statuses ?? []) {
        out.push({
          eventId: `status:${st.id}:${st.status}`,
          kind: "STATUS",
          sender: st.recipient_id ?? null,
          providerTs: st.timestamp ? new Date(Number(st.timestamp) * 1000) : null,
          status: st.status,
          providerMessageId: st.id,
          errors: st.errors,
          raw: st,
        });
      }
    }
  }
  return out;
}

export type SendOutcome =
  /* shared by Meta and Twilio transports */
  { ok: true; providerMessageId: string } | { ok: false; retryable: boolean; uncertain: boolean; error: string };

export async function sendText(to: string, body: string): Promise<SendOutcome> {
  const c = whatsappConfig();
  const url = `https://graph.facebook.com/${c.graphVersion}/${c.phoneNumberId}/messages`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${c.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { preview_url: false, body },
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    // Timeout / network: Meta may or may not have accepted it. Never auto-repeat business changes.
    return { ok: false, retryable: false, uncertain: true, error: `network: ${(e as Error).message}` };
  }
  const json = await res.json().catch(() => ({}));
  if (res.ok && json?.messages?.[0]?.id) return { ok: true, providerMessageId: json.messages[0].id };
  const code = json?.error?.code;
  const retryable = res.status >= 500 || res.status === 429 || code === 130429 || code === 131056;
  return {
    ok: false,
    retryable,
    uncertain: false,
    error: `${res.status} ${json?.error?.message ?? ""} (code ${code ?? "-"})`.slice(0, 300),
  };
}
