import { after } from "next/server";
import { q } from "@/lib/db";
import { parseWebhook, validSignature, whatsappConfig } from "@/channels/whatsapp";
import { tick } from "@/jobs/worker";

export const maxDuration = 300; // Vercel Hobby maximum; free models can take ~45 s per turn

/** Meta verification handshake. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  const expected = whatsappConfig().verifyToken;
  if (mode === "subscribe" && expected && token === expected) return new Response(challenge, { status: 200 });
  return new Response("Forbidden", { status: 403 });
}

/** Events: validate signature on the raw body, persist (deduplicated), acknowledge, then process. */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!validSignature(raw, req.headers.get("x-hub-signature-256")))
    return new Response("Invalid signature", { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  const correlationId = req.headers.get("x-request-id") ?? crypto.randomUUID();
  const events = parseWebhook(body);
  // Persist BEFORE acknowledging. If this throws, Meta gets a 5xx and retries the delivery.
  for (const e of events) {
    await q(
      `INSERT INTO inbound_events(event_id, channel, event_kind, external_sender, provider_ts, payload, correlation_id)
             VALUES ($1,'WHATSAPP',$2,$3,$4,$5,$6) ON CONFLICT (event_id) DO NOTHING`,
      [e.eventId, e.kind, e.sender, e.providerTs, JSON.stringify(e.raw), correlationId],
    );
  }
  after(async () => {
    await tick().catch((err) => console.error("tick after webhook failed", err));
  });
  return Response.json({ received: events.length });
}
