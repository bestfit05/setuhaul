import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import twilio from "twilio";
import { parseTwilio, twilioSignature, validTwilioSignature } from "@/channels/twilio";
import { dispatchOutbox, processInbox } from "@/jobs/worker";
import { one, q } from "@/lib/db";
import { resetDb } from "./helpers";

const URL_ = "https://setuhaul-ops.vercel.app/api/twilio/whatsapp";
const TOKEN = "test_auth_token_1234567890abcdef";
const incoming = (sid: string, body: string) => ({
  SmsMessageSid: sid,
  NumMedia: "0",
  ProfileName: "Arjun",
  MessageType: "text",
  WaId: "919812345678",
  SmsSid: sid,
  Body: body,
  To: "whatsapp:+14155238886",
  NumSegments: "1",
  MessageSid: sid,
  AccountSid: "ACtest",
  From: "whatsapp:+919812345678",
  ApiVersion: "2010-04-01",
});

describe("Twilio signature", () => {
  it("matches Twilio's official SDK validator", () => {
    const params = incoming("SM00000000000000000000000000000001", "मैं 11:10 तक पहुँचूँगा & ok?");
    const sig = twilioSignature(URL_, params, TOKEN);
    expect(twilio.validateRequest(TOKEN, sig, URL_, params)).toBe(true);
    expect(validTwilioSignature(URL_, params, sig, TOKEN)).toBe(true);
  });

  it("rejects tampered bodies, wrong URLs and missing headers", () => {
    const params = incoming("SM00000000000000000000000000000002", "late");
    const sig = twilioSignature(URL_, params, TOKEN);
    expect(validTwilioSignature(URL_, { ...params, Body: "late by 5h" }, sig, TOKEN)).toBe(false);
    expect(validTwilioSignature(`${URL_}?x=1`, params, sig, TOKEN)).toBe(false);
    expect(validTwilioSignature(URL_, params, null, TOKEN)).toBe(false);
  });

  it("maps statuses and ignores transient ones", () => {
    expect(parseTwilio({ MessageSid: "SMx", MessageStatus: "queued" })).toEqual([]);
    expect(parseTwilio({ MessageSid: "SMx", MessageStatus: "undelivered", ErrorCode: "63016" })[0]).toMatchObject({
      kind: "STATUS",
      status: "failed",
    });
  });
});

describe("Twilio round trip", () => {
  beforeEach(async () => {
    await resetDb();
    Object.assign(process.env, {
      WHATSAPP_TRANSPORT: "twilio",
      TWILIO_ACCOUNT_SID: "ACtest",
      TWILIO_AUTH_TOKEN: TOKEN,
      TWILIO_WHATSAPP_FROM: "whatsapp:+14155238886",
      TWILIO_WEBHOOK_URL: URL_,
    });
    await q(`INSERT INTO channel_identities(identity_id, driver_id, channel, external_id, environment, opted_in_at)
             VALUES ('CID-TW','DRV012','WHATSAPP','919812345678','TEST', now())`);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const k of [
      "WHATSAPP_TRANSPORT",
      "TWILIO_ACCOUNT_SID",
      "TWILIO_AUTH_TOKEN",
      "TWILIO_WHATSAPP_FROM",
      "TWILIO_WEBHOOK_URL",
    ])
      delete process.env[k];
  });

  it("incoming WhatsApp message → reply sent through Twilio → delivery status applied, retries deduplicated", async () => {
    const [ev] = parseTwilio(incoming("SM00000000000000000000000000000003", "मैं 11:10 तक पहुँचूँगा"));
    for (let i = 0; i < 2; i++) {
      // Twilio retry delivers the same webhook twice
      await q(
        `INSERT INTO inbound_events(event_id, channel, event_kind, external_sender, provider_ts, payload, correlation_id)
               VALUES ($1,'WHATSAPP',$2,$3,$4,$5,'t') ON CONFLICT (event_id) DO NOTHING`,
        [ev.eventId, ev.kind, ev.sender, ev.providerTs, JSON.stringify(ev.raw)],
      );
    }
    expect(await processInbox()).toBe(1);

    const calls: { url: string; body: string; auth: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({
        url,
        body: String(init.body),
        auth: String((init.headers as Record<string, string>).Authorization),
      });
      return new Response(JSON.stringify({ sid: "SMreply000000000000000000000000001", status: "queued" }), {
        status: 201,
      });
    });
    expect(await dispatchOutbox()).toBe(1);
    expect(calls[0].url).toBe("https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages.json");
    const form = new URLSearchParams(calls[0].body);
    expect(form.get("To")).toBe("whatsapp:+919812345678");
    expect(form.get("From")).toBe("whatsapp:+14155238886");
    expect(form.get("Body")).toMatch(/[ऀ-ॿ]/); // reply in Hindi
    expect(calls[0].auth).toBe(`Basic ${Buffer.from(`ACtest:${TOKEN}`).toString("base64")}`);
    const out = (await one(
      `SELECT status, provider_message_id FROM outbound_messages WHERE provider_message_id = 'SMreply000000000000000000000000001'`,
    ))!;
    expect(out.status).toBe("SENT");

    const [st] = parseTwilio({
      MessageSid: "SMreply000000000000000000000000001",
      MessageStatus: "delivered",
      To: "whatsapp:+919812345678",
    });
    await q(
      `INSERT INTO inbound_events(event_id, channel, event_kind, external_sender, provider_ts, payload, correlation_id)
             VALUES ($1,'WHATSAPP','STATUS',$2,$3,$4,'t')`,
      [st.eventId, st.sender, st.providerTs, JSON.stringify(st.raw)],
    );
    await processInbox();
    expect(
      (await one(
        `SELECT status FROM outbound_messages WHERE provider_message_id = 'SMreply000000000000000000000000001'`,
      ))!.status,
    ).toBe("DELIVERED");
  });

  it("an unenrolled WhatsApp sender gets the onboarding reply only", async () => {
    const [ev] = parseTwilio({
      ...incoming("SM00000000000000000000000000000004", "status SHP1006"),
      WaId: "919999999999",
      From: "whatsapp:+919999999999",
    });
    await q(
      `INSERT INTO inbound_events(event_id, channel, event_kind, external_sender, provider_ts, payload, correlation_id)
             VALUES ($1,'WHATSAPP',$2,$3,$4,$5,'t')`,
      [ev.eventId, ev.kind, ev.sender, ev.providerTs, JSON.stringify(ev.raw)],
    );
    await processInbox();
    const out = (await one(`SELECT body FROM outbound_messages WHERE recipient = '919999999999'`))!;
    expect(out.body).not.toMatch(/SHP1006|ORD-|Dock/);
  });
});
