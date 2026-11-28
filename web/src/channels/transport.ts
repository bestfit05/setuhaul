/** Picks the WhatsApp transport: Meta Cloud API (default) or Twilio (sandbox / Twilio sender). */
import { sendTwilioText, twilioReady } from "./twilio";
import { sendText as sendMetaText, whatsappReady as metaReady, type SendOutcome } from "./whatsapp";

export type Transport = "meta" | "twilio";

export function whatsappTransport(): Transport {
  return process.env.WHATSAPP_TRANSPORT === "twilio" ? "twilio" : "meta";
}

export function whatsappChannelReady() {
  return whatsappTransport() === "twilio" ? twilioReady() : metaReady();
}

export function sendWhatsappText(to: string, body: string): Promise<SendOutcome> {
  return whatsappTransport() === "twilio" ? sendTwilioText(to, body) : sendMetaText(to, body);
}
