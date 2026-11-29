/**
 * Isolated demo application service. The same pure production engine evaluates every option.
 * This module never calls a provider, operational-table mutation, or WhatsApp transport.
 */
import {
  addDays,
  dayBounds,
  dayKey,
  projectDaySlots,
  recheckOption,
  RULE_TEXT,
  searchInState,
  templateFromSlots,
} from "@/engine";
import type { FacilityState, Option } from "@/engine/contracts";
import type { ShipmentContext } from "@/domain/shipment";
import { hhmm, resolveTime } from "@/domain/clock";
import { demoDriverName, demoFacility, demoShipments, DEMO_BUFFERS, DEMO_NOW } from "./snapshot";
import { getDemoScenario, scenarioCompanions } from "./scenarios";
import type {
  DemoAnalysis,
  DemoBooking,
  DemoCase,
  DemoCommand,
  DemoDriver,
  DemoEscalation,
  DemoLanguage,
  DemoMessage,
  DemoQueueItem,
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
  /** Conversations of the drivers not currently being played. Capacity fields above are shared by all. */
  parked: Record<string, Conversation>;
  /** Opening message suggested for each driver in this scenario. */
  samples: Record<string, string>;
}

/** Fields that belong to one driver's conversation; everything else in DemoState is the shared warehouse. */
const CONVERSATION_FIELDS = [
  "driverId",
  "shipmentId",
  "language",
  "mode",
  "answerMode",
  "aiNote",
  "eta",
  "earliest",
  "latestFinish",
  "confidence",
  "messages",
  "interpretation",
  "analysis",
  "request",
  "booking",
  "escalation",
  "shownAt",
] as const;
export type Conversation = Pick<DemoState, (typeof CONVERSATION_FIELDS)[number]>;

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

const ACTIVE = (status: string) => !["COMPLETED", "CANCELLED"].includes(status);

function seedBooking(shipmentId: string | null): DemoBooking | null {
  const shipment = shipmentId ? demoShipments().find((s) => s.shipment_id === shipmentId) : null;
  return shipment?.appointment
    ? {
        id: shipment.appointment.appointment_id,
        dock: shipment.appointment.dock_code,
        start: shipment.appointment.start.toISOString(),
        end: shipment.appointment.end.toISOString(),
      }
    : null;
}

/** A driver who hasn't spoken yet. With one active shipment the conversation is bound to it immediately. */
function freshConversation(driverId: string, language: DemoLanguage, shipmentId?: string | null): Conversation {
  const active = demoShipments().filter((s) => s.driver_id === driverId && ACTIVE(s.status));
  const bound = shipmentId !== undefined ? shipmentId : active.length === 1 ? active[0].shipment_id : null;
  return {
    driverId,
    shipmentId: bound,
    language,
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
    booking: seedBooking(bound),
    escalation: null,
    shownAt: null,
  };
}

export function createDemoState(sessionId: string, scenarioId = "delay"): DemoState {
  const scenario = getDemoScenario(scenarioId);
  const companions = scenarioCompanions(scenario);
  return {
    sessionId,
    scenarioId: scenario.id,
    ...freshConversation(scenario.driverId, scenario.language, scenario.shipmentId),
    claims: [],
    outages: [],
    replacedShipments: [],
    trace: [],
    seenCommands: [],
    turnCount: 0,
    modelTurns: 0,
    parked: Object.fromEntries(companions.map((c) => [c.driverId, freshConversation(c.driverId, scenario.language)])),
    samples: Object.fromEntries([
      [scenario.driverId, scenario.sample],
      ...companions.map((c) => [c.driverId, c.sample]),
    ]),
  };
}

/** Sessions saved before the multi-driver world have no parked conversations; upgrade them on read. */
export function upgradeDemoState(state: DemoState): DemoState {
  state.parked ??= {};
  state.samples ??= {};
  return state;
}

function pickConversation(state: DemoState): Conversation {
  return Object.fromEntries(CONVERSATION_FIELDS.map((field) => [field, state[field]])) as Conversation;
}

/** Make another driver the active conversation; the current one is parked with all its context. */
function switchDriver(state: DemoState, driverId: string) {
  if (driverId === state.driverId) return;
  if (!demoShipments().some((s) => s.driver_id === driverId && ACTIVE(s.status)))
    throw new DemoError("That driver has no active shipment in this snapshot.");
  state.parked[state.driverId] = pickConversation(state);
  const next = state.parked[driverId] ?? freshConversation(driverId, state.language);
  delete state.parked[driverId];
  Object.assign(state, next);
}

/** Run `fn` as if `driverId` were active, then restore the visitor's driver. */
function withConversation<T>(state: DemoState, driverId: string, fn: () => T): T {
  const original = state.driverId;
  switchDriver(state, driverId);
  try {
    return fn();
  } finally {
    switchDriver(state, original);
  }
}

function allConversations(state: DemoState): Conversation[] {
  return [pickConversation(state), ...Object.values(state.parked)];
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
/** Operational "today" of the snapshot, and the next day the planner can book into. */
export const SANDBOX_TODAY = dayKey(new Date(DEMO_NOW));
export const SANDBOX_TOMORROW = addDays(SANDBOX_TODAY, 1);

/**
 * The sandbox warehouse for one facility: the supplied snapshot, tomorrow's slots projected from each dock's
 * daily pattern, and every change made in this session by any driver (holds, bookings, outages).
 */
export function sandboxFacilityState(state: DemoState, facilityId: string): FacilityState {
  const snapshot = demoFacility(facilityId);
  for (const [dockId, slots] of snapshot.slotsByDock) {
    const template = templateFromSlots(dockId, slots);
    if (template) snapshot.slotsByDock.set(dockId, [...slots, ...projectDaySlots(template, SANDBOX_TOMORROW)]);
  }
  for (const [dockId, reservations] of snapshot.reservations)
    snapshot.reservations.set(
      dockId,
      reservations.filter((r) => !state.replacedShipments.includes(r.shipment_id)),
    );
  for (const claim of state.claims) {
    if (!snapshot.docks.has(claim.dockId)) continue;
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
    if (!snapshot.docks.has(outage.dockId)) continue;
    const outages = snapshot.outages.get(outage.dockId) ?? [];
    outages.push({ start: new Date(outage.start), end: new Date(outage.end), type: "BREAKDOWN" });
    snapshot.outages.set(outage.dockId, outages);
  }
  return snapshot;
}
/**
 * The facility's shipments as this session has changed them: driver-reported ETAs and approved rebookings.
 * Used by the sandbox boards (Planner, Shipments, Yard).
 */
export function sandboxShipments(state: DemoState, facilityId: string): ShipmentContext[] {
  const conversations = new Map(allConversations(state).map((c) => [c.shipmentId, c]));
  const facility = sandboxFacilityState(state, facilityId);
  return demoShipments()
    .filter((s) => s.facility_id === facilityId)
    .map((s) => {
      const c = conversations.get(s.shipment_id);
      if (c?.eta) {
        s.effective_eta = resolveTime(c.eta, new Date(DEMO_NOW));
        s.eta_source = "DRIVER_DECLARED";
        s.eta_confidence = c.confidence;
      }
      const booked = state.claims.find((claim) => claim.shipmentId === s.shipment_id && claim.kind === "BOOKING");
      if (booked) {
        const dock = facility.docks.get(booked.dockId);
        s.appointment = {
          appointment_id: c?.booking?.id ?? booked.requestId,
          status: "CONFIRMED",
          slot_id: booked.requestId,
          dock_id: booked.dockId,
          dock_code: dock?.dock_code ?? booked.dockId,
          start: new Date(booked.start),
          end: new Date(booked.end),
        };
      }
      return s;
    });
}

/** Shipments whose plan this session changed (rebooked, or a new ETA from the driver). */
export function sandboxChangedShipments(state: DemoState): Set<string> {
  const changed = new Set(state.replacedShipments);
  for (const c of allConversations(state)) if (c.eta && c.shipmentId) changed.add(c.shipmentId);
  return changed;
}

/** Status of every open request in the session, by request id. */
export function sandboxOpenRequests(state: DemoState): Record<string, string> {
  return Object.fromEntries(
    allConversations(state)
      .filter(
        (c) => c.request && (c.request.status === "PENDING_APPROVAL" || c.request.status === "PROPOSED_TO_DRIVER"),
      )
      .map((c) => [c.request!.id, c.request!.status]),
  );
}

function world(state: DemoState, shipment: ShipmentContext): FacilityState {
  return sandboxFacilityState(state, shipment.facility_id);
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
    notAfter: dayBounds(SANDBOX_TODAY).end, // same-day policy: another day is a planner's decision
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
    state.escalation!.nextDay = nextDayOption(state, shipment);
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
/** Earliest safe slot tomorrow, offered to the planner (never to the driver directly). */
function nextDayOption(state: DemoState, shipment: ShipmentContext): Option | null {
  const { start, end } = dayBounds(SANDBOX_TOMORROW);
  const c = constraints(state);
  const result = searchInState(world(state, shipment), shipment, new Date(DEMO_NOW), DEMO_BUFFERS, {
    driverEarliest: c.driverEarliest && c.driverEarliest > start ? c.driverEarliest : start,
    latestFinish: c.latestFinish,
    notAfter: end,
    limit: 1,
  });
  return result.options[0] ?? null;
}
function release(state: DemoState, requestId: string) {
  state.claims = state.claims.filter((claim) => claim.requestId !== requestId);
}
function expire(state: DemoState) {
  const open = state.request?.status === "PENDING_APPROVAL" || state.request?.status === "PROPOSED_TO_DRIVER";
  if (state.request && open && new Date(state.request.expiresAt).getTime() <= Date.now()) {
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
/** Expiry is time-derived, so it applies to every driver's hold, not just the one being played. */
function expireAll(state: DemoState) {
  expire(state);
  for (const [driverId, conversation] of Object.entries(state.parked)) {
    const request = conversation.request;
    const open = request?.status === "PENDING_APPROVAL" || request?.status === "PROPOSED_TO_DRIVER";
    if (request && open && new Date(request.expiresAt).getTime() <= Date.now())
      withConversation(state, driverId, () => expire(state));
  }
}
function requestOwner(state: DemoState, requestId: string): string | null {
  return allConversations(state).find((c) => c.request?.id === requestId)?.driverId ?? null;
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

/** " tomorrow (5 Aug)" for a next-day slot, "" for today. */
function dayNote(iso: string): string {
  const day = dayKey(new Date(iso));
  if (day === SANDBOX_TODAY) return "";
  const label = new Date(`${day}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  });
  return day === SANDBOX_TOMORROW ? ` tomorrow (${label})` : ` on ${label}`;
}

/** Replace the shipment's appointment with `option` in the shared warehouse and confirm to the driver. */
function commitBooking(
  state: DemoState,
  shipment: ShipmentContext,
  request: DemoRequest,
  option: Option,
  decision: string,
) {
  request.status = "APPROVED";
  request.decision = decision;
  release(state, request.id);
  if (!state.replacedShipments.includes(shipment.shipment_id)) state.replacedShipments.push(shipment.shipment_id);
  state.claims = state.claims.filter((claim) => claim.shipmentId !== shipment.shipment_id);
  state.claims.push({
    dockId: option.dock_id,
    shipmentId: shipment.shipment_id,
    requestId: request.id,
    start: option.start,
    end: option.end,
    kind: "BOOKING",
    expiresAt: null,
  });
  state.booking = { id: id("APT"), dock: option.dock_code, start: option.start, end: option.end };
  const when = `${option.label}${dayNote(option.start)}`;
  say(
    state,
    `Confirmed: ${when} (${state.booking.id}). This confirmation is in your isolated demo only.`,
    `पुष्टि: ${when} (${state.booking.id})। यह केवल आपके डेमो में है।`,
    `Confirm: ${when} (${state.booking.id}). Sirf aapke isolated demo mein.`,
  );
}

/** Planner proposes the earliest safe slot tomorrow; it is held while the driver decides. */
function offerNextDay(state: DemoState) {
  const option = state.escalation?.nextDay;
  const shipment = currentShipment(state);
  if (!option || !shipment) throw new DemoError("There is no next-day slot to offer for this driver.");
  if (state.request?.status === "PROPOSED_TO_DRIVER") throw new DemoError("This slot has already been offered.");
  const checked = recheckOption(
    world(state, shipment),
    shipment,
    option.slot_id,
    new Date(DEMO_NOW),
    DEMO_BUFFERS,
    constraints(state),
  );
  if (!checked.option) {
    state.escalation!.nextDay = nextDayOption(state, shipment);
    throw new DemoError("That slot was just taken. The case now shows the next safe slot; offer that instead.", 409);
  }
  const requestId = id("REQ");
  const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  state.request = { id: requestId, status: "PROPOSED_TO_DRIVER", option: checked.option, expiresAt, decision: null };
  state.claims.push({
    dockId: checked.option.dock_id,
    shipmentId: shipment.shipment_id,
    requestId,
    start: checked.option.start,
    end: checked.option.end,
    kind: "REQUEST",
    expiresAt,
  });
  const when = `${checked.option.label}${dayNote(checked.option.start)}`;
  message(state, "PLANNER", `Offered ${when}.`);
  say(
    state,
    `Nothing safe is left today. The warehouse can unload you ${when}. Reply YES to book it or NO to keep talking to the coordinator.`,
    `आज कोई सुरक्षित स्लॉट नहीं बचा। वेयरहाउस आपको ${when} दे सकता है। बुक करने के लिए YES, नहीं तो NO भेजें।`,
    `Aaj koi safe slot nahi bacha. Warehouse aapko ${when} de sakta hai. Book karne ke liye YES, warna NO bhejiye.`,
  );
  event(state, "PLANNER", "Next-day slot offered", `${requestId} holds ${when} until the driver answers.`);
}

/** The driver accepts or declines the planner's proposal. Acceptance revalidates and books in one step. */
function respondProposal(state: DemoState, accept: boolean) {
  const request = state.request;
  if (!request || request.status !== "PROPOSED_TO_DRIVER")
    throw new DemoError("There is no proposal waiting for this driver.");
  message(state, "DRIVER", accept ? "YES" : "NO");
  if (!accept) {
    request.status = "WITHDRAWN";
    request.decision = "Declined by the driver";
    release(state, request.id);
    say(
      state,
      "Understood. A coordinator will call you.",
      "ठीक है। समन्वयक आपको कॉल करेगा।",
      "Theek hai. Coordinator aapko call karega.",
    );
    return;
  }
  const shipment = currentShipment(state)!;
  const checked = recheckOption(
    world(state, shipment),
    shipment,
    request.option.slot_id,
    new Date(DEMO_NOW),
    DEMO_BUFFERS,
    {
      ...constraints(state),
      ownRequestId: request.id,
    },
  );
  if (!checked.option) {
    request.status = "CONFLICT";
    request.decision = checked.failed.map((code) => RULE_TEXT[code]).join("; ");
    release(state, request.id);
    say(
      state,
      "That slot is no longer safe. A coordinator will contact you.",
      "वह स्लॉट अब सुरक्षित नहीं है। समन्वयक संपर्क करेगा।",
      "Woh slot ab safe nahi hai. Coordinator contact karega.",
    );
    return;
  }
  commitBooking(state, shipment, request, checked.option, "Accepted by the driver after a planner proposal");
  state.escalation = null;
  event(
    state,
    "DATABASE",
    "Next-day booking committed",
    `${request.id} booked ${checked.option.label}${dayNote(checked.option.start)}.`,
  );
}

/** Planner decision on the active conversation's request: revalidate, then commit or refuse. */
function decide(state: DemoState, command: Extract<DemoCommand, { action: "approve" | "reject" }>) {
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
      commitBooking(state, shipment, request, checked.option, "Revalidated and approved by the demo planner");
      message(state, "PLANNER", `Approved ${checked.option.label}${dayNote(checked.option.start)}.`);
    }
  }
  event(
    state,
    "DATABASE",
    "Planner decision committed",
    `${request.status}. Demo session only; no operational appointment or notification was written.`,
  );
}

export function applyDemoCommand(
  state: DemoState,
  command: DemoCommand,
  interpreted?: { value: Interpretation; mode: "model" | "guided"; note: string },
): DemoState {
  expireAll(state);
  if (command.action === "reset") {
    const fresh = createDemoState(state.sessionId, command.scenarioId);
    fresh.modelTurns = state.modelTurns;
    return fresh;
  }
  if (command.action === "driver") {
    switchDriver(state, command.driverId);
    return state;
  }
  if (command.action === "offerNextDay") {
    withConversation(state, command.driverId, () => offerNextDay(state));
    return state;
  }
  if (command.action === "respondProposal") {
    respondProposal(state, command.accept);
    return state;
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
    if (
      state.request?.status === "PROPOSED_TO_DRIVER" &&
      /^\s*(yes|haan|han|ha|ok|हाँ|no|nahi|नहीं)\b/i.test(command.text)
    ) {
      state.messages.pop(); // respondProposal records the driver's answer itself
      respondProposal(state, /^\s*(yes|haan|han|ha|ok|हाँ)\b/i.test(command.text));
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
    // The planner can decide any driver's request, not only the one currently being played.
    const owner = requestOwner(state, command.requestId) ?? state.driverId;
    withConversation(state, owner, () => decide(state, command));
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

function driverState(c: Conversation | undefined): DemoDriver["state"] {
  if (!c) return "IDLE";
  if (c.request?.status === "PENDING_APPROVAL") return "HELD";
  if (c.request?.status === "PROPOSED_TO_DRIVER") return "PROPOSED";
  if (c.request?.status === "APPROVED") return "BOOKED";
  if (c.escalation) return "ESCALATED";
  return c.messages.length ? "TALKING" : "IDLE";
}

/** Drivers who can be played: anyone with an active shipment, scenario drivers first, then by arrival. */
function roster(state: DemoState): DemoDriver[] {
  const conversations = new Map(allConversations(state).map((c) => [c.driverId, c]));
  const byDriver = new Map<string, ShipmentContext[]>();
  for (const s of demoShipments().filter((x) => ACTIVE(x.status) && x.status !== "IN_DOCK"))
    byDriver.set(s.driver_id, [...(byDriver.get(s.driver_id) ?? []), s]);
  const featured = new Set([state.driverId, ...Object.keys(state.samples), ...Object.keys(state.parked)]);
  const firstEta = (shipments: ShipmentContext[]) => Math.min(...shipments.map((s) => s.effective_eta.getTime()));
  return [...byDriver.entries()]
    .sort(([a, sa], [b, sb]) => Number(featured.has(b)) - Number(featured.has(a)) || firstEta(sa) - firstEta(sb))
    .map(([driverId, shipments]): DemoDriver => {
      const c = conversations.get(driverId);
      const first = [...shipments].sort((a, b) => a.effective_eta.getTime() - b.effective_eta.getTime())[0];
      return {
        driverId,
        name: demoDriverName(driverId),
        shipmentIds: shipments.map((x) => x.shipment_id),
        facility: first.facility_name,
        eta: hhmm(c?.eta ? resolveTime(c.eta, new Date(DEMO_NOW)) : first.effective_eta),
        active: driverId === state.driverId,
        state: driverState(c),
        booking: c?.booking ?? seedBooking(shipments.length === 1 ? shipments[0].shipment_id : null),
      };
    });
}

function plannerQueue(state: DemoState): DemoQueueItem[] {
  return allConversations(state)
    .filter((c) => c.request && (c.request.status === "PENDING_APPROVAL" || c.request.status === "PROPOSED_TO_DRIVER"))
    .map((c) => ({
      requestId: c.request!.id,
      driverId: c.driverId,
      driverName: demoDriverName(c.driverId),
      shipmentId: c.shipmentId ?? "",
      status: c.request!.status,
      option: c.request!.option,
      expiresAt: c.request!.expiresAt,
    }))
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
}

function openCases(state: DemoState): DemoCase[] {
  return allConversations(state)
    .filter((c) => c.escalation)
    .map((c) => ({
      id: c.escalation!.id,
      driverId: c.driverId,
      driverName: demoDriverName(c.driverId),
      shipmentId: c.shipmentId,
      reason: c.escalation!.reason,
      summary: c.escalation!.summary,
      nextDay: c.escalation!.nextDay ?? null,
      offered: c.request?.status === "PROPOSED_TO_DRIVER",
    }));
}

/** Opening message for the active driver: the scenario's own line, else one built from their ETA. */
function openingSample(state: DemoState): string {
  if (state.samples[state.driverId]) return state.samples[state.driverId];
  const shipment = currentShipment(state) ?? demoShipments().find((s) => s.driver_id === state.driverId);
  const late = shipment ? new Date(shipment.effective_eta.getTime() + 60 * 60_000) : new Date(DEMO_NOW);
  return `Running late, I will reach the gate at ${hhmm(late)}.`;
}

export function demoView(state: DemoState): DemoView {
  // Expiry is a time-derived fact even when nobody has submitted another command.
  expireAll(state);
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
    driverId: state.driverId,
    drivers: roster(state),
    queue: plannerQueue(state),
    cases: openCases(state),
    today: SANDBOX_TODAY,
    sample: openingSample(state),
  };
}
