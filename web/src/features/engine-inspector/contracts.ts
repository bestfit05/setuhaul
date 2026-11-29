/** Safe wire format for the read-only classroom planner. Import types from client components. */
import type { Option, RuleCode } from "@/engine/contracts";

export interface PlannerShipment {
  id: string;
  driver: string;
  facility: string;
  city: string;
  order: string;
  status: string;
  priority: string;
  dockType: string;
  temperatureControl: boolean;
  weightKg: number;
  unloadMinutes: number;
  /** Asia/Kolkata wall-clock time, HH:MM. */
  eta: string;
  confidence: string;
  bufferMinutes: number;
  appointment: null | { id: string; dock: string; start: string; end: string };
}

export interface PlannerDockEvent {
  id: string;
  kind: "booked" | "outage" | "occupied" | "closed";
  start: string;
  end: string;
  label: string;
}

export interface PlannerDock {
  id: string;
  code: string;
  type: string;
  compatible: boolean;
  active: boolean;
  events: PlannerDockEvent[];
}

export interface EnginePlannerView {
  shipments: PlannerShipment[];
  shipment: PlannerShipment | null;
  options: Option[];
  rejections: { code: RuleCode; title: string; description: string; count: number }[];
  earliest: string | null;
  error: string | null;
  closedStatus: string | null;
  inProgress: boolean;
  etaInput: string;
  latestFinishInput: string;
  operationalTime: string;
  timeline: null | { opening: string; closing: string; docks: PlannerDock[] };
}
