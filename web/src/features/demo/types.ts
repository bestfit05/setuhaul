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
  | { action: "reset"; scenarioId: string };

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
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "EXPIRED" | "WITHDRAWN" | "CONFLICT";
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
}
