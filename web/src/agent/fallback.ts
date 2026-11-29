/**
 * Guided fallback conversation.
 *
 * Used whenever the AI model is unavailable, unconfigured, blocked by zero-cost mode or over its budget.
 * It drives the *same* tools as the agent, but through a narrow, deterministic flow: menus, explicit times
 * and numbered choices. Anything it cannot handle safely becomes an escalation to a person.
 */
import { one, q } from "@/lib/db";
import { demoNow, hhmm } from "@/domain/clock";
import type { Lang } from "@/domain/i18n";
import { runTool, type ToolContext, type ToolName } from "./tools";

export const FALLBACK_PROVENANCE = "fallback:guided-v1";

// ---------------------------------------------------------------------------------------------
// Shapes of the tool results this flow reads. Tools return plain records; these describe the fields used.
// ---------------------------------------------------------------------------------------------

interface Appointment {
  dock: string;
  window: string;
  status?: string;
}
interface ActiveShipment {
  shipment_id: string;
  order_reference: string;
  destination: string;
  status: string;
  current_appointment: Appointment | null;
}
interface SlotOption {
  dock: string;
  start: string;
  end: string;
}
interface DriverContextResult {
  active_shipments?: ActiveShipment[];
}
interface DriverMessageResult {
  driver_message?: string;
}
interface StatusResult {
  current_appointment?: Appointment | null;
  latest_request?: { dock?: string; window?: string; status: string } | null;
}
interface ProposalResult {
  status: string;
  reasons?: string[];
}
interface HoldResult extends DriverMessageResult {
  refreshed_options?: SlotOption[];
}
interface EtaResult {
  error?: string;
  detail?: string;
}
interface OptionsResult {
  status?: string;
  options?: SlotOption[];
  why_other_slots_failed?: string[];
}

/** Typed wrapper around `runTool` for the result shapes above. */
async function call<T>(ctx: ToolContext, name: ToolName, args: Record<string, unknown>): Promise<T> {
  return (await runTool(ctx, name, args)) as T;
}

// ---------------------------------------------------------------------------------------------
// Copy (English, Hindi, Hinglish)
// ---------------------------------------------------------------------------------------------

const MESSAGES = {
  pick_shipment: {
    en: "You have more than one shipment today. Which one is this about?\n{list}\nReply with the number.",
    hi: "आज आपके एक से ज़्यादा शिपमेंट हैं। यह किसके बारे में है?\n{list}\nनंबर भेजें।",
    hinglish: "Aaj aapke ek se zyada shipment hain. Yeh kis ke baare mein hai?\n{list}\nNumber bhejiye.",
  },
  ask_eta: {
    en: "For {order} to {dest} (current slot {slot}): what time will you reach the gate? Reply like 14:30. If unloading must finish by a time, add it: 14:30 by 17:00.",
    hi: "{order} ({dest}, मौजूदा स्लॉट {slot}): आप गेट पर कितने बजे पहुँचेंगे? ऐसे लिखें: 14:30. अगर अनलोडिंग किसी समय तक खत्म होनी है तो जोड़ें: 14:30 by 17:00",
    hinglish:
      "{order} ({dest}, current slot {slot}): gate pe kitne baje pahunchoge? Aise likhiye: 14:30. Agar unloading kisi time tak khatam honi hai to: 14:30 by 17:00",
  },
  options: {
    en: "Slots that work for a {eta} arrival (not reserved yet):\n{list}\nReply 1, 2 or 3 to request one for warehouse approval.",
    hi: "{eta} पहुँचने पर ये स्लॉट संभव हैं (अभी आरक्षित नहीं):\n{list}\nवेयरहाउस मंज़ूरी के लिए 1, 2 या 3 भेजें।",
    hinglish:
      "{eta} pahunchne par yeh slots possible hain (abhi reserve nahi):\n{list}\nWarehouse approval ke liye 1, 2 ya 3 bhejiye.",
  },
  stale: {
    en: "Those options changed. Current slots:\n{list}\nReply 1, 2 or 3.",
    hi: "वे विकल्प बदल गए। मौजूदा स्लॉट:\n{list}\n1, 2 या 3 भेजें।",
    hinglish: "Woh options badal gaye. Abhi ke slots:\n{list}\n1, 2 ya 3 bhejiye.",
  },
  status: {
    en: "Current booking: {appt}. Latest request: {req}.",
    hi: "मौजूदा बुकिंग: {appt}। ताज़ा अनुरोध: {req}।",
    hinglish: "Current booking: {appt}. Latest request: {req}.",
  },
  closed: {
    en: "Shipment {order} is {status}, so there is nothing to book.",
    hi: "शिपमेंट {order} {status} है, इसलिए बुक करने को कुछ नहीं है।",
    hinglish: "Shipment {order} {status} hai, isliye book karne ko kuch nahi hai.",
  },
  help: {
    en: "Send your arrival time like 14:30, STATUS for your booking, or PERSON to talk to someone.",
    hi: "अपना पहुँचने का समय भेजें (जैसे 14:30), बुकिंग के लिए STATUS, या किसी से बात करने के लिए PERSON।",
    hinglish: "Arrival time bhejiye (jaise 14:30), booking ke liye STATUS, ya kisi se baat ke liye PERSON.",
  },
} satisfies Record<string, Record<Lang, string>>;

type MessageKey = keyof typeof MESSAGES;

const fill = (key: MessageKey, lang: Lang, values: Record<string, string>) =>
  MESSAGES[key][lang].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? "");

const formatOptions = (options: SlotOption[]) =>
  options.map((option, index) => `${index + 1}) Dock ${option.dock} ${option.start}-${option.end}`).join("\n");

// ---------------------------------------------------------------------------------------------
// Intent patterns
// ---------------------------------------------------------------------------------------------

const TIME_RE = /\b(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\b/gi;
const ASKS_FOR_PERSON = /\b(person|human|agent|insaan|baat karni|call me)\b|इंसान|बात/;
const ASKS_FOR_STATUS = /^(status|स्थिति|kya hua|update)\b/;
const YES_OR_NO = /^(yes|haan|han|ha|हाँ|ok|no|nahi|नहीं)$/i;
const YES = /^(yes|haan|han|ha|हाँ|ok)$/i;

type FallbackStep = "PICK_SHIPMENT" | "PICK_OPTION" | "ASK_ETA" | null;

// ---------------------------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------------------------

export async function runFallbackTurn(ctx: ToolContext, text: string): Promise<string> {
  const lang = ctx.language;
  const raw = text.trim();
  const lower = raw.toLowerCase();

  const state = await one<{ fallback_step: FallbackStep }>(
    `SELECT fallback_step FROM conversation_state WHERE thread_id = $1`,
    [ctx.threadId],
  );
  const setStep = (step: FallbackStep) =>
    q(`UPDATE conversation_state SET fallback_step = $2, updated_at = now() WHERE thread_id = $1`, [
      ctx.threadId,
      step,
    ]);
  const linkThread = (shipmentId: string) =>
    q(`UPDATE chat_threads SET shipment_id = $2 WHERE thread_id = $1`, [ctx.threadId, shipmentId]);

  const context = await call<DriverContextResult>(ctx, "getDriverOperationalContext", {});
  const shipments = context.active_shipments ?? [];
  const thread = await one<{ shipment_id: string | null }>(
    `SELECT shipment_id FROM chat_threads WHERE thread_id = $1`,
    [ctx.threadId],
  );
  let shipment = shipments.find((s) => s.shipment_id === thread?.shipment_id);

  // 1. A request for a person always wins.
  if (ASKS_FOR_PERSON.test(lower)) {
    const result = await call<DriverMessageResult>(ctx, "createPlannerEscalation", {
      shipment_id: shipment?.shipment_id ?? null,
      reason_code: "DRIVER_ASKED_FOR_PERSON",
      summary: `Driver asked for a person: "${raw.slice(0, 200)}"`,
    });
    return result.driver_message ?? "";
  }

  // 2. Work out which shipment the conversation is about.
  if (state?.fallback_step === "PICK_SHIPMENT" && /^\d$/.test(raw)) {
    shipment = shipments[Number(raw) - 1];
    if (shipment) await linkThread(shipment.shipment_id);
  }
  if (!shipment) {
    if (shipments.length === 0) return fill("closed", lang, { order: "-", status: "not active" });
    if (shipments.length > 1) {
      await setStep("PICK_SHIPMENT");
      const list = shipments.map((s, i) => `${i + 1}) ${s.order_reference} → ${s.destination}`).join("\n");
      return fill("pick_shipment", lang, { list });
    }
    shipment = shipments[0];
    await linkThread(shipment.shipment_id);
  }
  const shipmentId = shipment.shipment_id;

  // 3. Status question.
  if (ASKS_FOR_STATUS.test(lower)) {
    const result = await call<StatusResult>(ctx, "getBookingRequestStatus", { shipment_id: shipmentId });
    const appt = result.current_appointment;
    const req = result.latest_request;
    return fill("status", lang, {
      appt: appt ? `${appt.dock} ${appt.window} (${appt.status})` : "-",
      req: req ? `${req.dock ?? ""} ${req.window ?? ""} ${req.status}` : "-",
    });
  }

  // 4. Yes/no answer to a planner's counter-proposal.
  const hasProposal = await one(
    `SELECT 1 FROM booking_requests WHERE shipment_id = $1 AND status = 'PROPOSED_TO_DRIVER'`,
    [shipmentId],
  );
  if (hasProposal && YES_OR_NO.test(raw)) {
    const accept = YES.test(raw);
    const result = await call<ProposalResult>(ctx, "respondToPlannerProposal", { shipment_id: shipmentId, accept });
    await setStep(null);
    if (!accept) return "OK";
    return result.status === "APPROVED" ? "✓" : `${result.status}: ${(result.reasons ?? []).join("; ")}`;
  }

  // 5. Numbered choice from the option list → request a hold.
  if (state?.fallback_step === "PICK_OPTION" && /^[1-3]$/.test(raw)) {
    const result = await call<HoldResult>(ctx, "requestReplacementHold", {
      shipment_id: shipmentId,
      option_label: "ABC"[Number(raw) - 1],
      consent_quote: `Driver replied "${raw}" to the numbered option list`,
    });
    if (result.driver_message) {
      await setStep(null);
      return result.driver_message;
    }
    const list = formatOptions(result.refreshed_options ?? []);
    if (!list) return escalateNoSlot(ctx, shipmentId, "Selected option disappeared and no alternatives remain");
    return fill("stale", lang, { list });
  }

  // 6. An explicit time → record the ETA and offer feasible slots.
  const times = [...raw.matchAll(TIME_RE)].map((match) => match[1]).filter((t) => /[:.]|am|pm/i.test(t));
  if (times.length) {
    const eta = toHHMM(times[0]);
    const hasDeadline = lower.search(/\b(by|tak|before|तक)\b/) >= 0;
    const latestFinish = times.length > 1 && hasDeadline ? toHHMM(times[1]) : null;

    const recorded = await call<EtaResult>(ctx, "recordValidatedEtaUpdate", {
      shipment_id: shipmentId,
      eta,
      eta_range_end: null,
      confidence: /around|approx|lagbhag|लगभग|shayad/.test(lower) ? "MEDIUM" : "HIGH",
      duration_kind: "ARRIVAL_DELAY",
      reason_code: delayReason(lower),
      earliest_start: null,
      latest_finish: latestFinish,
      note: `Guided flow: ${raw.slice(0, 120)}`,
    });
    if (recorded.error) return recorded.detail ?? recorded.error;

    const found = await call<OptionsResult>(ctx, "findFeasibleSlotOptions", {
      shipment_id: shipmentId,
      earliest_time: null,
      latest_finish_time: null,
    });
    if (found.status === "SHIPMENT_CLOSED")
      return fill("closed", lang, { order: shipment.order_reference, status: shipment.status });
    if (!found.options?.length) {
      const why = (found.why_other_slots_failed ?? []).join("; ");
      return escalateNoSlot(ctx, shipmentId, `No feasible slot after ETA ${eta}: ${why}`);
    }
    await setStep("PICK_OPTION");
    return fill("options", lang, { eta, list: formatOptions(found.options) });
  }

  // 7. Nothing actionable yet → ask for the arrival time.
  if (["COMPLETED", "CANCELLED"].includes(shipment.status))
    return fill("closed", lang, { order: shipment.order_reference, status: shipment.status });
  await setStep("ASK_ETA");
  const appt = shipment.current_appointment;
  const question = fill("ask_eta", lang, {
    order: shipment.order_reference,
    dest: shipment.destination,
    slot: appt ? `${appt.dock} ${appt.window}` : "-",
  });
  return `${question}\n${MESSAGES.help[lang]}`;
}

async function escalateNoSlot(ctx: ToolContext, shipmentId: string, summary: string): Promise<string> {
  const result = await call<DriverMessageResult>(ctx, "createPlannerEscalation", {
    shipment_id: shipmentId,
    reason_code: "NO_FEASIBLE_SLOT",
    summary,
  });
  return result.driver_message ?? "";
}

function delayReason(lower: string): "BREAKDOWN" | "TRAFFIC" | "OTHER" {
  if (/tyre|tire|puncture|breakdown|kharab|खराब/.test(lower)) return "BREAKDOWN";
  if (/traffic|jam/.test(lower)) return "TRAFFIC";
  return "OTHER";
}

/** "2:30 pm" → "14:30", "9" → "09:00". The input already matched TIME_RE. */
function toHHMM(value: string): string {
  const match = value
    .trim()
    .toLowerCase()
    .match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/)!;
  let hours = Number(match[1]);
  if (match[3] === "pm" && hours < 12) hours += 12;
  if (match[3] === "am" && hours === 12) hours = 0;
  return `${String(hours).padStart(2, "0")}:${match[2] ?? "00"}`;
}

export async function fallbackNow() {
  return hhmm(await demoNow());
}
