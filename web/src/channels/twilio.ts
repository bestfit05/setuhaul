/**
 * Twilio WhatsApp transport (sandbox for testing; a Twilio-registered WhatsApp sender in production).
 * Used when WHATSAPP_TRANSPORT=twilio. The Meta Cloud API (whatsapp.ts) remains the reference production route.
 *
 *   TWILIO_ACCOUNT_SID      Console → Account info
 *   TWILIO_AUTH_TOKEN       Console → Account info (signs every webhook; HMAC-SHA1)
 *   TWILIO_WHATSAPP_FROM    Sender channel address, sandbox: whatsapp:+14155238886
 *   TWILIO_WEBHOOK_URL      The exact public URL configured in Twilio (signature is computed over it)
 *   TWILIO_STATUS_URL       Optional status callback URL sent with each message (defaults to TWILIO_WEBHOOK_URL)
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { ParsedEvent, SendOutcome } from "./whatsapp";

export function twilioConfig() {
  return {
    accountSid: process.env.TWILIO_ACCOUNT_SID ?? "",
    authToken: process.env.TWILIO_AUTH_TOKEN ?? "",
    from: process.env.TWILIO_WHATSAPP_FROM ?? "whatsapp:+14155238886",
    webhookUrl: process.env.TWILIO_WEBHOOK_URL ?? "",
    statusUrl: process.env.TWILIO_STATUS_URL || process.env.TWILIO_WEBHOOK_URL || "",
  };
}

export function twilioReady() {
  const c = twilioConfig();
  return { inbound: !!(c.authToken && c.webhookUrl), outbound: !!(c.accountSid && c.authToken && c.from) };
}

/** X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + concat(sorted(name) + value))). */
export function twilioSignature(url: string, params: Record<string, string>, authToken: string) {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf8")).digest("base64");
}

export function validTwilioSignature(
  url: string,
  params: Record<string, string>,
  header: string | null,
  authToken = twilioConfig().authToken,
) {
  if (!header || !authToken || !url) return false;
  const expected = Buffer.from(twilioSignature(url, params, authToken));
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

/** Twilio's WhatsApp statuses mapped onto the outbox vocabulary used for Meta (sent/delivered/read/failed). */
const STATUS_MAP: Record<string, string> = {
  sent: "sent",
  delivered: "delivered",
  read: "read",
  failed: "failed",
  undelivered: "failed",
};

/** Convert one Twilio webhook (incoming message or status callback) into the channel-neutral event shape. */
export function parseTwilio(params: Record<string, string>): ParsedEvent[] {
  if (params.MessageStatus && !params.Body) {
    const status = STATUS_MAP[params.MessageStatus];
    if (!status) return []; // queued/sending/accepted: nothing to record
    return [
      {
        eventId: `twilio:status:${params.MessageSid}:${status}`,
        kind: "STATUS",
        sender: (params.To ?? "").replace(/\D/g, "") || null,
        providerTs: new Date(),
        status,
        providerMessageId: params.MessageSid,
        raw: {
          id: params.MessageSid,
          status,
          errors: params.ErrorCode ? [{ code: params.ErrorCode, title: params.ChannelStatusMessage ?? "" }] : undefined,
        },
      },
    ];
  }
  const sender = params.WaId || (params.From ?? "").replace(/\D/g, "");
  const text = params.Body ?? "";
  const hasText = text.trim().length > 0;
  return [
    {
      eventId: `twilio:msg:${params.MessageSid}`,
      kind: hasText ? "MESSAGE" : "UNSUPPORTED",
      sender,
      providerTs: new Date(),
      text,
      providerMessageId: params.MessageSid,
      // Stored in the same shape the inbox worker reads for Meta messages: { id, from, text: { body } }.
      raw: {
        id: params.MessageSid,
        from: sender,
        text: { body: text },
        profile_name: params.ProfileName ?? null,
        transport: "twilio",
      },
    },
  ];
}

export async function sendTwilioText(toDigits: string, body: string): Promise<SendOutcome> {
  const c = twilioConfig();
  const form = new URLSearchParams({ From: c.from, To: `whatsapp:+${toDigits.replace(/\D/g, "")}`, Body: body });
  if (c.statusUrl) form.set("StatusCallback", c.statusUrl);
  let res: Response;
  try {
    res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${c.accountSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${c.accountSid}:${c.authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    return { ok: false, retryable: false, uncertain: true, error: `network: ${(e as Error).message}` };
  }
  const json = await res.json().catch(() => ({}));
  if (res.ok && json?.sid) return { ok: true, providerMessageId: json.sid };
  const retryable = res.status >= 500 || res.status === 429;
  return {
    ok: false,
    retryable,
    uncertain: false,
    error: `${res.status} ${json?.message ?? ""} (code ${json?.code ?? "-"})`.slice(0, 300),
  };
}
