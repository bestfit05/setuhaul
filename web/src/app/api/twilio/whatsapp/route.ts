import { after } from "next/server";
import { q } from "@/lib/db";
import { parseTwilio, twilioConfig, validTwilioSignature } from "@/channels/twilio";
import { tick } from "@/jobs/worker";

export const maxDuration = 300; // background processing may wait on a slow free model

/**
 * Twilio WhatsApp webhook: incoming messages ("When a message comes in") and status callbacks.
 * Validate the signature over the exact configured URL, persist (deduplicated), acknowledge, then process.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const params = Object.fromEntries(new URLSearchParams(raw));
  if (!validTwilioSignature(twilioConfig().webhookUrl, params, req.headers.get("x-twilio-signature"))) {
    return new Response("Invalid signature", { status: 403 });
  }
  const correlationId = req.headers.get("i-twilio-idempotency-token") ?? crypto.randomUUID();
  for (const e of parseTwilio(params)) {
    await q(
      `INSERT INTO inbound_events(event_id, channel, event_kind, external_sender, provider_ts, payload, correlation_id)
             VALUES ($1,'WHATSAPP',$2,$3,$4,$5,$6) ON CONFLICT (event_id) DO NOTHING`,
      [e.eventId, e.kind, e.sender, e.providerTs, JSON.stringify(e.raw), correlationId],
    );
  }
  after(async () => {
    await tick().catch((err) => console.error("tick after twilio webhook failed", err));
  });
  // Replies are sent asynchronously through the outbox, so the synchronous TwiML response is empty.
  return new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
    headers: { "content-type": "text/xml" },
  });
}
