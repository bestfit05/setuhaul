/**
 * Demo guidance: turns the current sandbox state into plain-language help for a first-time visitor.
 *
 * Everything here is a pure function of `DemoView`, so it never decides an operational outcome —
 * it only suggests which button to press next. The server still validates every command.
 */
import type { DemoCommand, DemoLanguage, DemoView } from "./types";

// ---------------------------------------------------------------------------------------------
// Journey progress
// ---------------------------------------------------------------------------------------------

export type JourneyStepId = "report" | "options" | "hold" | "decision" | "notified";

export interface JourneyStep {
  id: JourneyStepId;
  title: string;
  hint: string;
  state: "done" | "current" | "upcoming";
}

const STEP_COPY: Record<JourneyStepId, { title: string; hint: string }> = {
  report: { title: "Driver reports", hint: "A WhatsApp message about the delay" },
  options: { title: "Safe slots found", hint: "The engine checks every rule" },
  hold: { title: "Driver picks one", hint: "The slot is held, not yet booked" },
  decision: { title: "Planner approves", hint: "A human confirms the change" },
  notified: { title: "Driver informed", hint: "Confirmation goes back on WhatsApp" },
};

/** Which journey milestones the session has already reached, in order. */
function reachedSteps(view: DemoView): Record<JourneyStepId, boolean> {
  const status = view.request?.status;
  const decided = !!status && status !== "PENDING_APPROVAL";
  return {
    report: view.messages.some((message) => message.role === "DRIVER"),
    options: !!view.analysis?.options.length || !!view.escalation,
    hold: !!view.request,
    decision: decided,
    notified: status === "APPROVED",
  };
}

export function journeySteps(view: DemoView): JourneyStep[] {
  const reached = reachedSteps(view);
  const ids = Object.keys(STEP_COPY) as JourneyStepId[];
  const firstOpen = ids.find((id) => !reached[id]);
  return ids.map((id) => ({
    id,
    ...STEP_COPY[id],
    state: reached[id] ? "done" : id === firstOpen ? "current" : "upcoming",
  }));
}

// ---------------------------------------------------------------------------------------------
// Next step
// ---------------------------------------------------------------------------------------------

export type Actor = "driver" | "planner" | "coordinator" | "done";

export interface NextStep {
  actor: Actor;
  title: string;
  detail: string;
  /** Optional one-click shortcut for the suggested action. */
  action?: { label: string; command: DemoCommand };
}

const optionLetter = (index: number) => String.fromCharCode(65 + index);

export function nextStep(view: DemoView, scenarioSample: string): NextStep {
  const options = view.analysis?.options ?? [];
  const status = view.request?.status;
  const opening = view.sample || scenarioSample;
  const driverHasSpoken = view.messages.some((message) => message.role === "DRIVER");
  const me = view.drivers.find((d) => d.active);
  const others = view.drivers.filter((d) => !d.active);
  // Scenario companions start parked; once one has spoken but not held, they can be the next to play.
  const idleCompanion = others.find(
    (d) => d.state === "IDLE" && (view.queue.length > 0 || driverHasSpoken) && isCompanion(view, d.driverId),
  );
  const othersWaitingToPick = others.find((d) => d.state === "TALKING");
  const otherQueued = view.queue.find((q) => q.driverId !== view.driverId && q.status === "PENDING_APPROVAL");
  const switchTo = (driver: { driverId: string; name: string }, title: string, detail: string): NextStep => ({
    actor: "driver",
    title,
    detail,
    action: { label: `Play ${driver.name.split(" ")[0]}`, command: { action: "driver", driverId: driver.driverId } },
  });

  if (view.mode === "HUMAN") {
    return {
      actor: "coordinator",
      title: "You are now the coordinator",
      detail: "The assistant is paused. Reply to the driver yourself, or hand the chat back to the assistant.",
      action: { label: "Hand back to assistant", command: { action: "resume" } },
    };
  }
  if (view.shipmentsToChoose.length && !view.shipment) {
    return {
      actor: "driver",
      title: "Which delivery is late?",
      detail: "This driver has more than one trip today. Tap the shipment the driver means.",
    };
  }
  if (status === "PROPOSED_TO_DRIVER" && view.request) {
    return {
      actor: "driver",
      title: "The planner offered a slot tomorrow — answer as the driver",
      detail:
        "Accepting books it straight away (rules are re-checked). Then open tomorrow on the Dock planner to see it.",
      action: { label: "Accept tomorrow’s slot", command: { action: "respondProposal", accept: true } },
    };
  }
  if (view.escalation?.nextDay && status !== "APPROVED") {
    const when = view.escalation.nextDay;
    return {
      actor: "planner",
      title: "Nothing fits today — offer tomorrow’s first safe slot",
      detail: `The engine found ${when.dock_code} ${clock(when.start)}–${clock(when.end)} tomorrow. Moving a truck to another day is a planner’s call, and the driver must agree.`,
      action: { label: "Offer tomorrow’s slot", command: { action: "offerNextDay", driverId: view.driverId } },
    };
  }
  if (!driverHasSpoken) {
    return {
      actor: "driver",
      title: me ? `Start as ${me.name}` : "Start as the driver",
      detail: "Send the driver's WhatsApp message. You can also tap a suggestion or type your own.",
      action: { label: "Send driver message", command: { action: "send", text: opening } },
    };
  }
  if (status === "PENDING_APPROVAL" && view.request) {
    if (othersWaitingToPick)
      return switchTo(
        othersWaitingToPick,
        `Now go back to ${othersWaitingToPick.name}`,
        "This driver just took a slot the other was also offered. Try picking it as them: the engine will refuse it and offer fresh options.",
      );
    return {
      actor: "planner",
      title: "Now switch hats: approve as the planner",
      detail: "The slot is held for a short time. Approving re-checks every rule before it is booked.",
      action: { label: "Approve the slot", command: { action: "approve", requestId: view.request.id } },
    };
  }
  if (status === "APPROVED") {
    if (otherQueued)
      return {
        actor: "planner",
        title: `One more decision: ${otherQueued.driverName}`,
        detail: `${otherQueued.driverName} is holding ${otherQueued.option.dock_code} ${clock(otherQueued.option.start)}. Approve it to finish the plan.`,
        action: {
          label: `Approve ${otherQueued.driverName.split(" ")[0]}`,
          command: { action: "approve", requestId: otherQueued.requestId },
        },
      };
    return {
      actor: "done",
      title: "Done — the plan is updated everywhere",
      detail:
        "The driver is confirmed, and the Dock planner, Shipments and Yard boards now show this booking. Open the planner, or try another situation.",
      action: {
        label: "Try a harder situation",
        command: { action: "reset", scenarioId: view.scenarioId === "rush" ? "tomorrow" : "rush" },
      },
    };
  }
  if (view.escalation && !options.length) {
    return {
      actor: "coordinator",
      title: "No safe slot — a person takes over",
      detail: "The engine refused every unsafe option and opened a case with the full details for a coordinator.",
      action: { label: "Take over as coordinator", command: { action: "takeover" } },
    };
  }
  if (view.interpretation?.clarification && !options.length) {
    return {
      actor: "driver",
      title: "Answer the assistant's question",
      detail: "The assistant needs a clear arrival time before it can look for slots. Tap a suggested answer.",
    };
  }
  if (options.length && idleCompanion)
    return switchTo(
      idleCompanion,
      `Now play ${idleCompanion.name}: same arrival time`,
      "A second driver is late too. Both see the same free slots — whoever is held first gets it.",
    );
  if (options.length) {
    const first = options[0];
    const retry = status === "REJECTED" || status === "EXPIRED" || status === "CONFLICT";
    return {
      actor: "driver",
      title: retry ? "That hold did not go through — pick again" : "Pick a slot for the driver",
      detail: `${options.length} safe option${options.length === 1 ? "" : "s"} found. Choosing one holds it until the planner decides.`,
      action: {
        label: `Choose option ${optionLetter(0)} · ${first.dock_code}`,
        command: { action: "select", optionId: first.option_id },
      },
    };
  }
  return {
    actor: "driver",
    title: "Keep the conversation going",
    detail: "Reply as the driver, or tap one of the suggestions under the chat.",
  };
}

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** Drivers a scenario starts with besides the main one (they are parked, idle, and listed first). */
function isCompanion(view: DemoView, driverId: string): boolean {
  const index = view.drivers.findIndex((d) => d.driverId === driverId);
  return index >= 0 && index < 2 && view.scenarioId === "rush";
}

// ---------------------------------------------------------------------------------------------
// Suggested replies
// ---------------------------------------------------------------------------------------------

export interface Suggestion {
  label: string;
  command: DemoCommand;
}

/** Ready-made driver phrases, so nobody has to invent realistic input. */
const PHRASES: Record<
  DemoLanguage,
  { traffic: string; later: string; status: string; thanks: string; arrival: string; person: string; others: string }
> = {
  en: {
    traffic: "Stuck in traffic, I will reach by 11:30.",
    later: "Can I get a slot after 12:00?",
    status: "What is the status of my slot?",
    thanks: "Thank you!",
    arrival: "I will reach the gate at 12:30.",
    person: "Please connect me to a person.",
    others: "Show me other options.",
  },
  hi: {
    traffic: "ट्रैफिक में फँसा हूँ, 11:30 तक पहुँचूँगा।",
    later: "क्या 12 बजे के बाद का स्लॉट मिलेगा?",
    status: "मेरे स्लॉट का क्या हुआ?",
    thanks: "धन्यवाद!",
    arrival: "मैं 12:30 तक गेट पर पहुँचूँगा।",
    person: "मुझे किसी व्यक्ति से बात करनी है।",
    others: "दूसरे विकल्प दिखाइए।",
  },
  hinglish: {
    traffic: "Traffic mein phasa hoon, 11:30 tak pahunchunga.",
    later: "12 baje ke baad ka slot milega?",
    status: "Mera slot confirm hua kya?",
    thanks: "Shukriya!",
    arrival: "Main 12:30 tak gate pe pahunch jaunga.",
    person: "Kisi insaan se baat karni hai.",
    others: "Aur options dikhao.",
  },
};

const send = (text: string): Suggestion => ({ label: text, command: { action: "send", text } });

export function suggestions(view: DemoView, scenarioSample: string): Suggestion[] {
  const phrase = PHRASES[view.language];
  const options = view.analysis?.options ?? [];
  const status = view.request?.status;

  if (view.mode === "HUMAN") return [send(phrase.status), send(phrase.thanks)];
  if (view.shipmentsToChoose.length && !view.shipment) return [];
  if (status === "PROPOSED_TO_DRIVER")
    return [
      { label: "Yes, book tomorrow’s slot", command: { action: "respondProposal", accept: true } },
      { label: "No, call me", command: { action: "respondProposal", accept: false } },
    ];
  if (!view.messages.length)
    return dedupe([send(view.sample || scenarioSample), send(phrase.traffic), send(phrase.later)]);
  if (status === "APPROVED") return [send(phrase.thanks), send(phrase.status)];
  if (status === "PENDING_APPROVAL") return [send(phrase.status)];
  if (view.interpretation?.clarification && !options.length) return [send(phrase.arrival), send(phrase.person)];
  if (options.length) {
    return options.slice(0, 3).map((option, index) => ({
      label: `Option ${optionLetter(index)} · ${option.dock_code}`,
      command: { action: "select", optionId: option.option_id },
    }));
  }
  if (view.escalation) return [send(phrase.person), send(phrase.status)];
  return [send(phrase.others), send(phrase.person)];
}

function dedupe(items: Suggestion[]): Suggestion[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.label) && seen.add(item.label));
}
