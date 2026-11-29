import type { Option } from "@/engine/contracts";

export type DemoLanguage = "en" | "hi" | "hinglish";
export const MISSING_ARRIVAL_QUESTION =
  "What time will you reach the warehouse gate? Please give an arrival time such as 11:20; repair time alone is not an ETA.";
export type DemoCommand =
  | { action: "send"; text: string }
  | { action: "select"; optionId: string }
  | { action: "shipment"; shipmentId: string }
  | { action: "approve"; requestId: string }
  | { action: "reject"; requestId: string; reason: string }
  | { action: "compete" }
  | { action: "outage" }
  | { action: "expire" }
  | { action: "takeover" }
  | { action: "resume" }
  | { action: "operatorReply"; text: string }
  | { action: "language"; language: DemoLanguage }
  | { action: "reset"; scenarioId: string }
  /** Play a different driver. Every driver shares the same warehouse, so their bookings compete. */
  | { action: "driver"; driverId: string }
  /** Planner offers the earliest safe slot tomorrow to a driver whose case has no same-day option. */
  | { action: "offerNextDay"; driverId: string }
  /** The active driver answers a planner proposal. */
  | { action: "respondProposal"; accept: boolean };

export interface DemoMessage {
  id: string;
  role: "DRIVER" | "AGENT" | "PLANNER";
  text: string;
  at: string;
}
export interface Interpretation {
  intent: "REPORT_DELAY" | "ASK_OPTIONS" | "SELECT_OPTION" | "STATUS" | "WITHDRAW" | "CANCEL" | "HUMAN";
  eta: string | null;
  earliest: string | null;
  latestFinish: string | null;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  choice: "A" | "B" | "C" | null;
  clarification: string | null;
  language: DemoLanguage;
  reason: string;
}

export interface DemoAnalysis {
  options: Option[];
  earliest: string;
  compatibleDocks: string[];
  rejections: { code: string; description: string; count: number }[];
  evaluatedAt: string;
}
export interface DemoRequest {
  id: string;
  status: "PENDING_APPROVAL" | "PROPOSED_TO_DRIVER" | "APPROVED" | "REJECTED" | "EXPIRED" | "WITHDRAWN" | "CONFLICT";
  option: Option;
  expiresAt: string;
  decision: string | null;
}
export interface DemoBooking {
  id: string;
  dock: string;
  start: string;
  end: string;
}
export interface DemoTrace {
  id: string;
  stage: "MESSAGE" | "AI" | "ENGINE" | "PLANNER" | "DATABASE";
  title: string;
  detail: string;
  at: string;
}
export interface DemoEscalation {
  id: string;
  reason: string;
  summary: string;
  constraints: string[];
  rejectedReasons: string[];
  /** Earliest safe slot on the next day, for the planner to propose when nothing fits today. */
  nextDay?: Option | null;
}

/** One driver the visitor can play, with where their conversation stands. */
export interface DemoDriver {
  driverId: string;
  name: string;
  shipmentIds: string[];
  facility: string;
  eta: string;
  active: boolean;
  state: "IDLE" | "TALKING" | "HELD" | "PROPOSED" | "BOOKED" | "ESCALATED";
  booking: DemoBooking | null;
}

/** Everything waiting on the planner, across all drivers. */
export interface DemoQueueItem {
  requestId: string;
  driverId: string;
  driverName: string;
  shipmentId: string;
  status: DemoRequest["status"];
  option: Option;
  expiresAt: string;
}
export interface DemoCase {
  id: string;
  driverId: string;
  driverName: string;
  shipmentId: string | null;
  reason: string;
  summary: string;
  nextDay: Option | null;
  offered: boolean;
}

/** Browser-facing projection. Never includes credentials, live identities, or an engine snapshot. */
export interface DemoView {
  sessionId: string;
  scenarioId: string;
  driverName: string;
  language: DemoLanguage;
  mode: "AGENT" | "HUMAN";
  answerMode: "model" | "guided";
  aiNote: string;
  shipment: null | {
    id: string;
    order: string;
    facility: string;
    priority: string;
    dockType: string;
    weightKg: number;
    unloadMinutes: number;
    eta: string;
    status: string;
  };
  shipmentsToChoose: { id: string; order: string; facility: string }[];
  messages: DemoMessage[];
  interpretation: Interpretation | null;
  analysis: DemoAnalysis | null;
  request: DemoRequest | null;
  booking: DemoBooking | null;
  escalation: DemoEscalation | null;
  trace: DemoTrace[];
  turnCount: number;
  /** Multi-driver world: who can be played, what the planner must decide, and open cases. */
  driverId: string;
  drivers: DemoDriver[];
  queue: DemoQueueItem[];
  cases: DemoCase[];
  /** Operational "today" in the sandbox (YYYY-MM-DD). */
  today: string;
  /** Suggested opening message for the active driver. */
  sample: string;
}
