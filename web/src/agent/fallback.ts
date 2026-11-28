/**
 * Deterministic bilingual guided flow, used when the model is unavailable, unconfigured, blocked by zero-cost
 * mode, or over its cap. It calls the same tools as the agent. It is intentionally narrow: menus, explicit times
 * and numbered choices. Anything it can't handle safely becomes an escalation.
 */
import { one, q } from "@/lib/db";
import { demoNow, hhmm } from "@/domain/clock";
import type { Lang } from "@/domain/i18n";
import { runTool, type ToolContext } from "./tools";

export const FALLBACK_PROVENANCE = "fallback:guided-v1";

const M: Record<string, Record<Lang, string>> = {
  pick_shipment: { en: "You have more than one shipment today. Which one is this about?\n{list}\nReply with the number.",
    hi: "आज आपके एक से ज़्यादा शिपमेंट हैं। यह किसके बारे में है?\n{list}\nनंबर भेजें।",
    hinglish: "Aaj aapke ek se zyada shipment hain. Yeh kis ke baare mein hai?\n{list}\nNumber bhejiye." },
  ask_eta: { en: "For {order} to {dest} (current slot {slot}): what time will you reach the gate? Reply like 14:30. If unloading must finish by a time, add it: 14:30 by 17:00.",
    hi: "{order} ({dest}, मौजूदा स्लॉट {slot}): आप गेट पर कितने बजे पहुँचेंगे? ऐसे लिखें: 14:30. अगर अनलोडिंग किसी समय तक खत्म होनी है तो जोड़ें: 14:30 by 17:00",
    hinglish: "{order} ({dest}, current slot {slot}): gate pe kitne baje pahunchoge? Aise likhiye: 14:30. Agar unloading kisi time tak khatam honi hai to: 14:30 by 17:00" },
  options: { en: "Slots that work for a {eta} arrival (not reserved yet):\n{list}\nReply 1, 2 or 3 to request one for warehouse approval.",
    hi: "{eta} पहुँचने पर ये स्लॉट संभव हैं (अभी आरक्षित नहीं):\n{list}\nवेयरहाउस मंज़ूरी के लिए 1, 2 या 3 भेजें।",
    hinglish: "{eta} pahunchne par yeh slots possible hain (abhi reserve nahi):\n{list}\nWarehouse approval ke liye 1, 2 ya 3 bhejiye." },
  stale: { en: "Those options changed. Current slots:\n{list}\nReply 1, 2 or 3.",
    hi: "वे विकल्प बदल गए। मौजूदा स्लॉट:\n{list}\n1, 2 या 3 भेजें।",
    hinglish: "Woh options badal gaye. Abhi ke slots:\n{list}\n1, 2 ya 3 bhejiye." },
  status: { en: "Current booking: {appt}. Latest request: {req}.", hi: "मौजूदा बुकिंग: {appt}। ताज़ा अनुरोध: {req}।",
    hinglish: "Current booking: {appt}. Latest request: {req}." },
  closed: { en: "Shipment {order} is {status}, so there is nothing to book.", hi: "शिपमेंट {order} {status} है, इसलिए बुक करने को कुछ नहीं है।",
    hinglish: "Shipment {order} {status} hai, isliye book karne ko kuch nahi hai." },
  help: { en: "Send your arrival time like 14:30, STATUS for your booking, or PERSON to talk to someone.",
    hi: "अपना पहुँचने का समय भेजें (जैसे 14:30), बुकिंग के लिए STATUS, या किसी से बात करने के लिए PERSON।",
    hinglish: "Arrival time bhejiye (jaise 14:30), booking ke liye STATUS, ya kisi se baat ke liye PERSON." },
};
const fill = (k: string, lang: Lang, v: Record<string, string>) => M[k][lang].replace(/\{(\w+)\}/g, (_, x) => v[x] ?? "");

const TIME_RE = /\b(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\b/gi;

export async function runFallbackTurn(ctx: ToolContext, text: string): Promise<string> {
  const lang = ctx.language;
  const raw = text.trim();
  const lower = raw.toLowerCase();
  const st = await one<{ fallback_step: string | null; shown_options: any }>(
    `SELECT fallback_step, shown_options FROM conversation_state WHERE thread_id = $1`, [ctx.threadId]);
  const setStep = (s: string | null) => q(`UPDATE conversation_state SET fallback_step = $2, updated_at = now() WHERE thread_id = $1`, [ctx.threadId, s]);

  const context = await runTool(ctx, "getDriverOperationalContext", {}) as any;
  const ships: any[] = context.active_shipments ?? [];
  const thread = await one<{ shipment_id: string | null }>(`SELECT shipment_id FROM chat_threads WHERE thread_id = $1`, [ctx.threadId]);
  let shipment = ships.find((s) => s.shipment_id === thread?.shipment_id);

  if (/\b(person|human|agent|insaan|baat karni|call me)\b|इंसान|बात/.test(lower)) {
    const r = await runTool(ctx, "createPlannerEscalation", { shipment_id: shipment?.shipment_id ?? null,
      reason_code: "DRIVER_ASKED_FOR_PERSON", summary: `Driver asked for a person: "${raw.slice(0, 200)}"` }) as any;
    return r.driver_message ?? "";
  }

  if (st?.fallback_step === "PICK_SHIPMENT" && /^\d$/.test(raw)) {
    shipment = ships[Number(raw) - 1];
    if (shipment) await q(`UPDATE chat_threads SET shipment_id = $2 WHERE thread_id = $1`, [ctx.threadId, shipment.shipment_id]);
  }
  if (!shipment) {
    if (ships.length === 1) {
      shipment = ships[0];
      await q(`UPDATE chat_threads SET shipment_id = $2 WHERE thread_id = $1`, [ctx.threadId, shipment.shipment_id]);
    } else if (ships.length === 0) {
      return fill("closed", lang, { order: "-", status: "not active" });
    } else {
      await setStep("PICK_SHIPMENT");
      return fill("pick_shipment", lang, { list: ships.map((s, i) => `${i + 1}) ${s.order_reference} → ${s.destination}`).join("\n") });
    }
  }

  if (/^(status|स्थिति|kya hua|update)\b/.test(lower)) {
    const r = await runTool(ctx, "getBookingRequestStatus", { shipment_id: shipment.shipment_id }) as any;
    return fill("status", lang, {
      appt: r.current_appointment ? `${r.current_appointment.dock} ${r.current_appointment.window} (${r.current_appointment.status})` : "-",
      req: r.latest_request ? `${r.latest_request.dock ?? ""} ${r.latest_request.window ?? ""} ${r.latest_request.status}` : "-" });
  }

  const proposal = await one(`SELECT 1 FROM booking_requests WHERE shipment_id = $1 AND status = 'PROPOSED_TO_DRIVER'`, [shipment.shipment_id]);
  if (proposal && /^(yes|haan|han|ha|हाँ|ok|no|nahi|नहीं)$/i.test(raw)) {
    const accept = /^(yes|haan|han|ha|हाँ|ok)$/i.test(raw);
    const r = await runTool(ctx, "respondToPlannerProposal", { shipment_id: shipment.shipment_id, accept }) as any;
    await setStep(null);
    return accept ? (r.status === "APPROVED" ? "✓" : `${r.status}: ${(r.reasons ?? []).join("; ")}`) : "OK";
  }

  if (st?.fallback_step === "PICK_OPTION" && /^[1-3]$/.test(raw)) {
    const label = "ABC"[Number(raw) - 1];
    const r = await runTool(ctx, "requestReplacementHold", { shipment_id: shipment.shipment_id, option_label: label,
      consent_quote: `Driver replied "${raw}" to the numbered option list` }) as any;
    if (r.driver_message) { await setStep(null); return r.driver_message; }
    const list = (r.refreshed_options ?? []).map((o: any, i: number) => `${i + 1}) Dock ${o.dock} ${o.start}-${o.end}`).join("\n");
    if (!list) return escalateNoSlot(ctx, shipment.shipment_id, "Selected option disappeared and no alternatives remain");
    return fill("stale", lang, { list });
  }

  const times = [...raw.matchAll(TIME_RE)].map((m) => m[1]).filter((x) => /[:.]|am|pm/i.test(x));
  if (times.length) {
    const eta = normalize(times[0]);
    const byIdx = lower.search(/\b(by|tak|before|तक)\b/);
    const latest = times.length > 1 && byIdx >= 0 ? normalize(times[1]) : null;
    const rec = await runTool(ctx, "recordValidatedEtaUpdate", { shipment_id: shipment.shipment_id, eta, eta_range_end: null,
      confidence: /around|approx|lagbhag|लगभग|shayad/.test(lower) ? "MEDIUM" : "HIGH", duration_kind: "ARRIVAL_DELAY",
      reason_code: /tyre|tire|puncture|breakdown|kharab|खराब/.test(lower) ? "BREAKDOWN" : /traffic|jam/.test(lower) ? "TRAFFIC" : "OTHER",
      earliest_start: null, latest_finish: latest, note: `Guided flow: ${raw.slice(0, 120)}` }) as any;
    if (rec.error) return rec.detail ?? rec.error;
    const opts = await runTool(ctx, "findFeasibleSlotOptions", { shipment_id: shipment.shipment_id, earliest_time: null, latest_finish_time: null }) as any;
    if (opts.status === "SHIPMENT_CLOSED") return fill("closed", lang, { order: shipment.order_reference, status: shipment.status });
    if (!opts.options?.length) return escalateNoSlot(ctx, shipment.shipment_id, `No feasible slot after ETA ${eta}: ${(opts.why_other_slots_failed ?? []).join("; ")}`);
    await setStep("PICK_OPTION");
    return fill("options", lang, { eta, list: opts.options.map((o: any, i: number) => `${i + 1}) Dock ${o.dock} ${o.start}-${o.end}`).join("\n") });
  }

  if (["COMPLETED", "CANCELLED"].includes(shipment.status)) return fill("closed", lang, { order: shipment.order_reference, status: shipment.status });
  await setStep("ASK_ETA");
  const appt = shipment.current_appointment;
  return fill("ask_eta", lang, { order: shipment.order_reference, dest: shipment.destination,
    slot: appt ? `${appt.dock} ${appt.window}` : "-" }) + "\n" + M.help[lang];
}

async function escalateNoSlot(ctx: ToolContext, shipmentId: string, summary: string) {
  const r = await runTool(ctx, "createPlannerEscalation", { shipment_id: shipmentId, reason_code: "NO_FEASIBLE_SLOT", summary }) as any;
  return r.driver_message ?? "";
}

function normalize(t: string) {
  const m = t.trim().toLowerCase().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/)!;
  let h = Number(m[1]);
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
}

export async function fallbackNow() { return hhmm(await demoNow()); }
