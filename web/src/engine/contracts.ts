/** Typed, serializable engine outputs and in-memory operational inputs. */
import type { ShipmentContext } from "@/domain/shipment";

export type RuleCode = "F1" | "F2" | "F3" | "F4" | "F5" | "F6" | "F7" | "F8" | "F9" | "F10" | "F11";

export interface RuleDefinition {
  code: RuleCode;
  title: string;
  description: string;
}

export interface DockResource {
  dock_id: string;
  facility_id: string;
  dock_code: string;
  dock_type: string;
  supports_refrigerated: boolean;
  max_vehicle_weight_kg: number;
  dock_status: string;
}

export interface SlotWindow {
  slot_id: string;
  start: Date;
  end: Date;
  status: string;
}
export interface TimeInterval {
  start: Date;
  end: Date;
}
export interface DockOutage extends TimeInterval {
  type: string;
}
export interface ReservationInterval extends TimeInterval {
  shipment_id: string;
  kind: string;
  request_id: string | null;
}
export interface OccupancyInterval extends TimeInterval {
  shipment_id: string;
}

/** Database snapshot used by pure evaluation. It is never mutated by the engine. */
export interface FacilityState {
  facility: { facility_id: string; open_time: string; close_time: string };
  rules: Record<string, string>;
  docks: Map<string, DockResource>;
  slotsByDock: Map<string, SlotWindow[]>;
  outages: Map<string, DockOutage[]>;
  reservations: Map<string, ReservationInterval[]>;
  occupancy: Map<string, OccupancyInterval[]>;
}

export interface Option {
  option_id: string;
  slot_id: string;
  slot_ids: string[];
  dock_id: string;
  dock_code: string;
  dock_type: string;
  start: string;
  end: string;
  label: string;
  why: string;
}

export interface SearchInput {
  driverEarliest?: Date | null;
  latestFinish?: Date | null;
  limit?: number;
  /**
   * Search horizon: candidates must start before this instant. Driver chat searches stop at the end of the
   * operational day (same-day policy); next-day suggestions search the following day explicitly.
   */
  notAfter?: Date | null;
  /** Read-only planning what-ifs. Never use this to commit capacity. */
  ignoreShipments?: string[];
  /** The hold being revalidated must not block itself. */
  ownRequestId?: string | null;
}

export interface Evaluation {
  option: Option | null;
  failed: RuleCode[];
}
export interface SearchResult {
  options: Option[];
  earliest: string;
  evaluated_at_demo: string;
  rejected: Partial<Record<RuleCode, number>>;
  why_others_failed: string[];
  compatible_docks: string[];
}

/** One complete candidate interval shared by the independently testable hard rules. */
export interface CandidateContext {
  state: FacilityState;
  shipment: ShipmentContext;
  dock: DockResource;
  start: Date;
  end: Date;
  earliest: Date;
  latestFinish?: Date | null;
  coveredSlots: SlotWindow[];
  durationCovered: boolean;
  ignoredShipments: ReadonlySet<string>;
  ownRequestId?: string | null;
}

export interface ConstraintRule extends RuleDefinition {
  passes: (candidate: CandidateContext) => boolean;
}
