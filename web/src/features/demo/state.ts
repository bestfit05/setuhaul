/**
 * Isolated demo application service. The same pure production engine evaluates every option.
 * This module never calls a provider, operational-table mutation, or WhatsApp transport.
 */
import { searchInState, recheckOption, RULE_TEXT } from "@/engine";
import type { FacilityState, Option } from "@/engine/contracts";
import type { ShipmentContext } from "@/domain/shipment";
import { hhmm, resolveTime } from "@/domain/clock";
import { demoDriverName, demoFacility, demoShipments, DEMO_BUFFERS, DEMO_NOW } from "./snapshot";
import { getDemoScenario } from "./scenarios";
import type {
  DemoAnalysis,
  DemoBooking,
  DemoCommand,
  DemoEscalation,
  DemoLanguage,
  DemoMessage,
  DemoRequest,
  DemoTrace,
  DemoView,
  Interpretation,
} from "./types";
import { MISSING_ARRIVAL_QUESTION } from "./types";

interface Claim {
  dockId: string;
  shipmentId: string;
  requestId: string;
  start: string;
  end: string;
  kind: "REQUEST" | "BOOKING";
  expiresAt: string | null;
}
interface Outage {
  dockId: string;
  start: string;
  end: string;
}
export interface DemoState {
  sessionId: string;
  scenarioId: string;
  driverId: string;
  shipmentId: string | null;
  language: DemoLanguage;
  mode: "AGENT" | "HUMAN";
  answerMode: "model" | "guided";
  aiNote: string;
  eta: string | null;
  earliest: string | null;
  latestFinish: string | null;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  messages: DemoMessage[];
  interpretation: Interpretation | null;
  analysis: DemoAnalysis | null;
  request: DemoRequest | null;
  booking: DemoBooking | null;
  escalation: DemoEscalation | null;
  claims: Claim[];
  outages: Outage[];
  replacedShipments: string[];
  trace: DemoTrace[];
  seenCommands: string[];
  shownAt: string | null;
  turnCount: number;
  modelTurns: number;
}
export class DemoError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
const now = () => new Date().toISOString();
const id = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

export function createDemoState(sessionId: string, scenarioId = "delay"): DemoState {
  const scenario = getDemoScenario(scenarioId);
  const shipment = demoShipments().find((s) => s.shipment_id === scenario.shipmentId);
  return {
    sessionId,
    scenarioId: scenario.id,
    driverId: scenario.driverId,
    shipmentId: scenario.shipmentId,
    language: scenario.language,
    mode: "AGENT",
    answerMode: "guided",
    aiNote: "Send a message to start. Model and guided responses are labeled explicitly.",
    eta: null,
    earliest: null,
    latestFinish: null,
    confidence: "HIGH",
    messages: [],
    interpretation: null,
    analysis: null,
    request: null,
    booking: shipment?.appointment
      ? {
          id: shipment.appointment.appointment_id,
          dock: shipment.appointment.dock_code,
          start: shipment.appointment.start.toISOString(),
          end: shipment.appointment.end.toISOString(),
        }
      : null,
    escalation: null,
    claims: [],
    outages: [],
    replacedShipments: [],
    trace: [],
    seenCommands: [],
    shownAt: null,
    turnCount: 0,
    modelTurns: 0,
  };
}
function message(state: DemoState, role: DemoMessage["role"], text: string) {
  state.messages.push({ id: id("MSG"), role, text, at: now() });
  state.messages = state.messages.slice(-50);
}
function event(state: DemoState, stage: DemoTrace["stage"], title: string, detail: string) {
  state.trace.push({ id: id("TRACE"), stage, title, detail, at: now() });
  state.trace = state.trace.slice(-24);
}
function say(state: DemoState, en: string, hi: string, hinglish: string) {
  message(state, "AGENT", state.language === "hi" ? hi : state.language === "hinglish" ? hinglish : en);
}
function currentShipment(state: DemoState): ShipmentContext | null {
  const shipment = demoShipments().find((s) => s.shipment_id === state.shipmentId && s.driver_id === state.driverId);
  if (!shipment) return null;
  if (state.eta) {
    shipment.effective_eta = resolveTime(state.eta, new Date(DEMO_NOW));
    shipment.eta_source = "DRIVER_DECLARED";
    shipment.eta_confidence = state.confidence;
  }
  return shipment;
}
function constraints(state: DemoState) {
  return {
    driverEarliest: state.earliest ? resolveTime(state.earliest, new Date(DEMO_NOW)) : null,
    latestFinish: state.latestFinish ? resolveTime(state.latestFinish, new Date(DEMO_NOW)) : null,
  };
}
function world(state: DemoState, shipment: ShipmentContext): FacilityState {
  const snapshot = demoFacility(shipment.facility_id);
  for (const [dockId, reservations] of snapshot.reservations)
    snapshot.reservations.set(
      dockId,
      reservations.filter((r) => !state.replacedShipments.includes(r.shipment_id)),
    );
  for (const claim of state.claims) {
    if (claim.expiresAt && new Date(claim.expiresAt).getTime() <= Date.now()) continue;
    const reservations = snapshot.reservations.get(claim.dockId) ?? [];
    reservations.push({
      start: new Date(claim.start),
      end: new Date(claim.end),
      shipment_id: claim.shipmentId,
      kind: claim.kind,
      request_id: claim.requestId,
    });
    snapshot.reservations.set(claim.dockId, reservations);
  }
  for (const outage of state.outages) {
    const outages = snapshot.outages.get(outage.dockId) ?? [];
    outages.push({ start: new Date(outage.start), end: new Date(outage.end), type: "BREAKDOWN" });
    snapshot.outages.set(outage.dockId, outages);
  }
  return snapshot;
}
function escalate(state: DemoState, reason: string, summary: string) {
  state.escalation = {
    id: id("CASE"),
    reason,
    summary,
    constraints: [
      state.eta ? `Gate ETA ${state.eta} IST (${state.confidence})` : "Gate ETA not yet confirmed",
      state.earliest ? `Start after ${state.earliest}` : "",
      state.latestFinish ? `Finish by ${state.latestFinish}` : "",
    ].filter(Boolean),
    rejectedReasons: state.analysis?.rejections.map((r) => `${r.code}: ${r.description}`) ?? [],
  };
  event(state, "PLANNER", "Human handoff created", `${reason}: ${summary}`);
}
function find(state: DemoState, shipment: ShipmentContext) {
  const result = searchInState(world(state, shipment), shipment, new Date(DEMO_NOW), DEMO_BUFFERS, {
    ...constraints(state),
    limit: 3,
  });
  state.analysis = {
    options: result.options,
    earliest: result.earliest,
    compatibleDocks: result.compatible_docks,
    rejections: Object.entries(result.rejected).map(([code, count]) => ({
      code,
      count,
      description: RULE_TEXT[code as keyof typeof RULE_TEXT],
    })),
    evaluatedAt: result.evaluated_at_demo,
  };
  state.shownAt = now();
  event(
    state,
    "ENGINE",
    "Current capacity evaluated",
    `${result.options.length} feasible options; ${Object.keys(result.rejected).length} rejection categories. F1–F11 ran against the original snapshot plus this session's changes.`,
  );
  if (!result.options.length) {
    escalate(
      state,
      "NO_FEASIBLE_SLOT",
      `No compatible capacity after ${hhmm(result.earliest)} for ${shipment.shipment_id}. Existing appointment retained.`,
    );
    say(
      state,
      "No safe slot fits these constraints. I have prepared a coordinator handoff; your existing booking is unchanged.",
      "इन शर्तों के अनुसार कोई सुरक्षित स्लॉट नहीं है। समन्वयक के लिए जानकारी तैयार है; आपकी मौजूदा बुकिंग नहीं बदली है।",
      "In constraints mein safe slot nahi mila. Coordinator ke liye handoff ready hai; purani booking same hai.",
    );
  } else {
    const labels = result.options.map((option, index) => `${"ABC"[index]}. ${option.label}`).join("\n");
    say(
      state,
      `These options fit your truck and timing:\n${labels}\nChoose A, B or C. These are suggestions, not holds.`,
      `आपके ट्रक और समय के अनुसार विकल्प:\n${labels}\nA, B या C चुनें। अभी कोई स्लॉट होल्ड नहीं है।`,
      `Aapke truck aur timing ke options:\n${labels}\nA, B ya C chuniye. Abhi koi slot hold nahi hua.`,
    );
  }
}
function release(state: DemoState, requestId: string) {
  state.claims = state.claims.filter((claim) => claim.requestId !== requestId);
}
function expire(state: DemoState) {
  if (state.request?.status === "PENDING_APPROVAL" && new Date(state.request.expiresAt).getTime() <= Date.now()) {
    state.request.status = "EXPIRED";
    state.request.decision = "Hold expired before approval";
    release(state, state.request.id);
    say(
      state,
      "The hold expired and its capacity has been released. Your existing booking is unchanged.",
      "होल्ड समाप्त हो गया है और क्षमता उपलब्ध है। आपकी मौजूदा बुकिंग नहीं बदली है।",
      "Hold expire ho gaya aur capacity release hai. Purani booking same hai.",
    );
    event(state, "DATABASE", "Expired hold released", "Only this isolated session's claim was released.");
  }
}
function choose(state: DemoState, optionId: string) {
  if (state.interpretation?.clarification)
    throw new DemoError("Please clarify the timing question before selecting a slot.");
  const shipment = currentShipment(state);
  if (!shipment) throw new DemoError("Choose the affected shipment first.");
  if (["CANCELLED", "COMPLETED", "IN_DOCK"].includes(shipment.status))
    throw new DemoError("This shipment cannot be rescheduled.");
  const shown = state.analysis?.options.find((option) => option.option_id === optionId);
  if (!shown) throw new DemoError("Choose an option that was actually shown in this conversation.");
  const result = recheckOption(
    world(state, shipment),
    shipment,
    shown.slot_id,
    new Date(DEMO_NOW),
    DEMO_BUFFERS,
    constraints(state),
  );
  if (!result.option || !state.shownAt || Date.now() - new Date(state.shownAt).getTime() > 600_000) {
    say(
      state,
      "That option changed or became stale. I rechecked capacity; please choose from the refreshed options.",
      "वह विकल्प बदल गया है या पुराना हो गया है। नए विकल्पों में से चुनें।",
      "Woh option badal gaya ya stale hai. Fresh options mein se chuniye.",
    );
    find(state, shipment);
    return;
  }
  if (state.request?.status === "PENDING_APPROVAL") release(state, state.request.id);
  const requestId = id("REQ");
  const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  state.request = { id: requestId, status: "PENDING_APPROVAL", option: result.option, expiresAt, decision: null };
  state.claims.push({
    dockId: result.option.dock_id,
    shipmentId: shipment.shipment_id,
    requestId,
    start: result.option.start,
    end: result.option.end,
    kind: "REQUEST",
    expiresAt,
  });
  say(
    state,
    `${result.option.label} is held for 30 minutes, pending planner approval (${requestId}). It is not confirmed yet.`,
    `${result.option.label} 30 मिनट के लिए होल्ड है। प्लानर की मंज़ूरी बाकी है (${requestId}); अभी पुष्टि नहीं हुई।`,
    `${result.option.label} 30 minute hold hai. Planner approval pending (${requestId}); abhi confirm nahi hai.`,
  );
  event(
    state,
    "PLANNER",
    "Approval requested",
    `${requestId} holds ${result.option.label}. The previous booking remains protected.`,
  );
}

export function applyDemoCommand(
  state: DemoState,
  command: DemoCommand,
  interpreted?: { value: Interpretation; mode: "model" | "guided"; note: string },
): DemoState {
  expire(state);
  if (command.action === "reset") {
    const fresh = createDemoState(state.sessionId, command.scenarioId);
    fresh.modelTurns = state.modelTurns;
    return fresh;
  }
  if (command.action === "language") {
    state.language = command.language;
    return state;
  }
  if (command.action === "shipment") {
    if (state.shipmentId)
      throw new DemoError("This conversation is already bound to a shipment. Reset the scenario to start another.");
    const shipment = demoShipments().find(
      (s) => s.shipment_id === command.shipmentId && s.driver_id === state.driverId,
    );
    if (!shipment) throw new DemoError("That shipment is not assigned to this demo driver.");
    state.shipmentId = shipment.shipment_id;
    state.booking = shipment.appointment
      ? {
          id: shipment.appointment.appointment_id,
          dock: shipment.appointment.dock_code,
          start: shipment.appointment.start.toISOString(),
          end: shipment.appointment.end.toISOString(),
        }
      : null;
    say(
      state,
      `We are discussing ${shipment.shipment_id}. What time will you reach the warehouse gate?`,
      `${shipment.shipment_id} चुना गया। आप वेयरहाउस गेट पर कब पहुँचेंगे?`,
      `${shipment.shipment_id} select hai. Gate par kab pahunchoge?`,
    );
    return state;
  }
  if (command.action === "send") {
    if (state.turnCount >= 40)
      throw new DemoError("This session reached its 40-message demo limit. Start a new session later.", 429);
    state.turnCount++;
    message(state, "DRIVER", command.text);
    event(
      state,
      "MESSAGE",
      "Driver message received",
      "Stored in this session's PostgreSQL JSONB record; no real WhatsApp message was sent.",
    );
    if (state.mode === "HUMAN") {
      event(state, "PLANNER", "Coordinator owns the conversation", "Automatic replies remain paused.");
      return state;
    }
    if (!state.shipmentId) {
      say(
        state,
        "You have more than one shipment. Which assignment is delayed? Choose the shipment below.",
        "आपकी एक से अधिक शिपमेंट हैं। कौन सी देर से है? नीचे चुनें।",
        "Aapki ek se zyada shipments hain. Kaunsi late hai? Neeche chuniye.",
      );
      return state;
    }
    if (!interpreted) throw new DemoError("The message interpretation is missing.");
    const value = interpreted.value;
    state.interpretation = value;
    state.language = value.language;
    state.answerMode = interpreted.mode;
    state.aiNote = interpreted.note;
    // A continuing conversation reuses its confirmed ETA when only the deadline or options change.
    if (
      value.clarification === MISSING_ARRIVAL_QUESTION &&
      state.eta &&
      value.confidence === "HIGH" &&
      !value.eta &&
      (value.latestFinish || value.intent === "ASK_OPTIONS")
    )
      value.clarification = null;
    if (interpreted.mode === "model") state.modelTurns++;
    event(
      state,
      "AI",
      interpreted.mode === "model" ? "AI facts validated" : "Guided facts validated",
      `${value.intent}; arrival ${value.eta ?? "not supplied"}; finish ${value.latestFinish ?? "not supplied"}; ${value.confidence} confidence. ${interpreted.note}`,
    );
    const shipment = currentShipment(state)!;
    if (value.intent === "HUMAN") {
      escalate(state, "HUMAN_REVIEW", command.text);
      say(
        state,
        "A coordinator will review this case. Use the planner panel to take over.",
        "समन्वयक इस मामले की समीक्षा करेगा। प्लानर पैनल से बातचीत संभालें।",
        "Coordinator case review karega. Planner panel se takeover kar sakte hain.",
      );
      return state;
    }
    if (value.intent === "STATUS") {
      say(
        state,
        state.request
          ? `${state.request.id}: ${state.request.status}.`
          : `Current booking: ${state.booking ? `${state.booking.dock} ${hhmm(state.booking.start)}` : "none"}.`,
        state.request ? `${state.request.id}: ${state.request.status}` : `मौजूदा बुकिंग: ${state.booking?.dock ?? "नहीं"}`,
        state.request
          ? `${state.request.id}: ${state.request.status}`
          : `Current booking: ${state.booking?.dock ?? "none"}`,
      );
      return state;
    }
    if (value.intent === "WITHDRAW") {
      if (state.request?.status === "PENDING_APPROVAL") {
        state.request.status = "WITHDRAWN";
        release(state, state.request.id);
      }
      say(
        state,
        "Pending hold withdrawn. Your existing booking is unchanged.",
        "होल्ड वापस ले लिया गया। मौजूदा बुकिंग नहीं बदली है।",
        "Pending hold withdraw hai. Purani booking same hai.",
      );
      return state;
    }
    if (value.intent === "CANCEL") {
      escalate(
        state,
        "CANCELLATION_REVIEW",
        "Driver requests cancellation; warehouse approval is required. Existing booking retained.",
      );
      say(
        state,
        "Cancellation needs planner approval. I have created a review; your booking is still active.",
        "रद्द करने के लिए प्लानर की मंज़ूरी चाहिए। समीक्षा तैयार है; बुकिंग अभी सक्रिय है।",
        "Cancel karne ke liye planner approval chahiye. Review ready hai; booking abhi active hai.",
      );
      return state;
    }
    if (["CANCELLED", "COMPLETED", "IN_DOCK"].includes(shipment.status)) {
      say(
        state,
        `${shipment.shipment_id} is ${shipment.status.toLowerCase()}; I cannot offer replacement capacity.`,
        `${shipment.shipment_id} की स्थिति ${shipment.status} है; नया स्लॉट नहीं दे सकता।`,
        `${shipment.shipment_id} ${shipment.status} hai; replacement slot nahi de sakte.`,
      );
      return state;
    }
    if (value.eta) state.eta = value.eta;
    if (value.earliest) state.earliest = value.earliest;
    if (value.latestFinish) state.latestFinish = value.latestFinish;
    state.confidence = value.confidence;
    if (value.confidence === "LOW")
      escalate(state, "UNCERTAIN_ETA", "Low-confidence arrival or repair duration requires clarification/review.");
    if (value.clarification) {
      say(
        state,
        value.clarification,
        "गेट पर पहुँचने का सही समय बताइए, जैसे 11:20। मरम्मत का समय और पहुँचने का समय अलग हैं। समय अस्पष्ट हो तो AM/PM बताइए।",
        "Gate par pahunchne ka time bataiye, jaise 11:20. Repair time aur arrival alag hain; zarurat ho to AM/PM bhi batayein.",
      );
      return state;
    }
    if (value.intent === "SELECT_OPTION") {
      const option = state.analysis?.options["ABC".indexOf(value.choice ?? "")];
      if (!option) throw new DemoError("Please select one of the shown options.");
      choose(state, option.option_id);
      return state;
    }
    find(state, currentShipment(state)!);
    return state;
  }
  if (command.action === "select") {
    message(
      state,
      "DRIVER",
      `Choose ${state.analysis?.options.find((o) => o.option_id === command.optionId)?.label ?? command.optionId}`,
    );
    choose(state, command.optionId);
  } else if (command.action === "approve" || command.action === "reject") {
    if (!state.request || state.request.status !== "PENDING_APPROVAL")
      throw new DemoError("There is no active request awaiting planner approval.");
    const request = state.request;
    if (command.requestId !== request.id)
      throw new DemoError("The request changed. Review the latest planner request before deciding.", 409);
    if (command.action === "approve" && state.interpretation?.clarification)
      throw new DemoError("Clarify the driver's timing before approving this request.");
    if (command.action === "reject") {
      request.status = "REJECTED";
      request.decision = command.reason;
      release(state, request.id);
      message(state, "PLANNER", `Rejected: ${command.reason}. Existing booking unchanged.`);
    } else {
      const shipment = currentShipment(state)!;
      const checked = recheckOption(
        world(state, shipment),
        shipment,
        request.option.slot_id,
        new Date(DEMO_NOW),
        DEMO_BUFFERS,
        { ...constraints(state), ownRequestId: request.id },
      );
      if (!checked.option) {
        request.status = "CONFLICT";
        request.decision = checked.failed.map((code) => RULE_TEXT[code]).join("; ");
        release(state, request.id);
        message(state, "PLANNER", `Not approved: ${request.decision}. Existing booking unchanged.`);
      } else {
        request.status = "APPROVED";
        request.decision = "Revalidated and approved by the demo planner";
        release(state, request.id);
        state.replacedShipments.push(shipment.shipment_id);
        state.claims = state.claims.filter((claim) => claim.shipmentId !== shipment.shipment_id);
        state.claims.push({
          dockId: checked.option.dock_id,
          shipmentId: shipment.shipment_id,
          requestId: request.id,
          start: checked.option.start,
          end: checked.option.end,
          kind: "BOOKING",
          expiresAt: null,
        });
        state.booking = {
          id: id("APT"),
          dock: checked.option.dock_code,
          start: checked.option.start,
          end: checked.option.end,
        };
        message(state, "PLANNER", `Approved ${checked.option.label}.`);
        say(
          state,
          `Confirmed: ${checked.option.label} (${state.booking.id}). This confirmation is in your isolated demo only.`,
          `पुष्टि: ${checked.option.label} (${state.booking.id})। यह केवल आपके डेमो में है।`,
          `Confirm: ${checked.option.label} (${state.booking.id}). Sirf aapke isolated demo mein.`,
        );
      }
    }
    event(
      state,
      "DATABASE",
      "Planner decision committed",
      `${request.status}. Demo session only; no operational appointment or notification was written.`,
    );
  } else if (command.action === "compete") {
    if (state.request?.status === "PENDING_APPROVAL")
      throw new DemoError("Your hold already protects capacity. Reset or withdraw it before simulating a competitor.");
    const option = state.analysis?.options[0];
    if (!option) throw new DemoError("Find options before simulating a competing request.");
    state.claims.push({
      dockId: option.dock_id,
      shipmentId: "DEMO-COMPETITOR",
      requestId: id("COMP"),
      start: option.start,
      end: option.end,
      kind: "REQUEST",
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    });
    event(
      state,
      "ENGINE",
      "Competing request simulated",
      `${option.label} is now held by another simulated truck. Selecting the old option must fail revalidation.`,
    );
  } else if (command.action === "outage") {
    const option: Option | undefined =
      state.request?.status === "PENDING_APPROVAL" ? state.request.option : state.analysis?.options[0];
    if (!option) throw new DemoError("Find or hold a slot first.");
    state.outages.push({ dockId: option.dock_id, start: option.start, end: option.end });
    event(
      state,
      "ENGINE",
      "Dock outage simulated",
      `A breakdown now overlaps ${option.label}. Approval must revalidate F5.`,
    );
  } else if (command.action === "expire") {
    if (!state.request || state.request.status !== "PENDING_APPROVAL")
      throw new DemoError("Hold a slot before simulating expiry.");
    state.request.expiresAt = new Date(Date.now() - 1_000).toISOString();
    expire(state);
  } else if (command.action === "takeover") {
    state.mode = "HUMAN";
    event(state, "PLANNER", "Coordinator took over", "AI replies are paused for this demo conversation.");
  } else if (command.action === "resume") {
    state.mode = "AGENT";
    event(state, "PLANNER", "Automation resumed", "The next driver message can be interpreted again.");
  } else if (command.action === "operatorReply") {
    if (state.mode !== "HUMAN") throw new DemoError("Take over the conversation before replying.");
    message(state, "PLANNER", command.text);
  }
  return state;
}

export function demoView(state: DemoState): DemoView {
  // Expiry is a time-derived fact even when nobody has submitted another command.
  expire(state);
  const shipment = currentShipment(state);
  const choices = !state.shipmentId
    ? demoShipments().filter((s) => s.driver_id === state.driverId && !["COMPLETED", "CANCELLED"].includes(s.status))
    : [];
  return {
    sessionId: state.sessionId,
    scenarioId: state.scenarioId,
    driverName: demoDriverName(state.driverId),
    language: state.language,
    mode: state.mode,
    answerMode: state.answerMode,
    aiNote: state.aiNote,
    shipment: shipment
      ? {
          id: shipment.shipment_id,
          order: shipment.order_reference,
          facility: shipment.facility_name,
          priority: shipment.priority,
          dockType: shipment.required_dock_type,
          weightKg: shipment.weight_kg,
          unloadMinutes: shipment.unload_min,
          eta: hhmm(shipment.effective_eta),
          status: shipment.status,
        }
      : null,
    shipmentsToChoose: choices.map((s) => ({ id: s.shipment_id, order: s.order_reference, facility: s.facility_name })),
    messages: state.messages,
    interpretation: state.interpretation,
    analysis: state.analysis,
    request: state.request,
    booking: state.booking,
    escalation: state.escalation,
    trace: state.trace,
    turnCount: state.turnCount,
  };
}
