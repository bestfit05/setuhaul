/** GET-only what-if inspection of the original seed through the production feasibility engine. */
import { searchInState } from "@/engine/search";
import type { FacilityState, SearchResult } from "@/engine/contracts";
import { CLOSED_SHIPMENT, type ShipmentContext } from "@/domain/shipment";
import { demoFacility, demoShipments, DEMO_BUFFERS, DEMO_NOW } from "@/features/demo/snapshot";

export interface EngineInspectorQuery {
  shipment?: string | string[];
  eta?: string | string[];
  latestFinish?: string | string[];
}

export interface EngineInspection {
  shipments: ShipmentContext[];
  shipment: ShipmentContext | null;
  facility: FacilityState | null;
  result: SearchResult | null;
  error: string | null;
  closedStatus: string | null;
  inProgress: boolean;
  etaInput: string;
  latestFinishInput: string;
  isWhatIf: boolean;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? (value[0] ?? "") : (value ?? ""));

function operationalTime(value: string, label: string): Date {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw new Error(`${label} must be a valid 24-hour time, such as 12:30.`);
  return new Date(`${DEMO_NOW.slice(0, 10)}T${value}:00+05:30`);
}

/** No model calls, writes, holds or live operational reads happen in this feature. */
export function inspectDemoSlots(query: EngineInspectorQuery, allowedFacilities: readonly string[]): EngineInspection {
  const shipments = demoShipments().filter((shipment) => allowedFacilities.includes(shipment.facility_id));
  const requested = first(query.shipment);
  const base =
    shipments.find((shipment) => shipment.shipment_id === requested) ??
    shipments.find((shipment) => shipment.shipment_id === "SHP1006") ??
    shipments[0] ??
    null;
  const etaInput = first(query.eta);
  const latestFinishInput = first(query.latestFinish);
  const inspection: EngineInspection = {
    shipments,
    shipment: base,
    facility: null,
    result: null,
    error: null,
    closedStatus: null,
    inProgress: false,
    etaInput,
    latestFinishInput,
    isWhatIf: !!(first(query.eta) || latestFinishInput),
  };
  if (!base) return { ...inspection, error: "No classroom shipments are available in your facility scope." };
  if (requested && !shipments.some((shipment) => shipment.shipment_id === requested)) {
    return { ...inspection, error: "Choose a classroom shipment within your facility scope." };
  }
  try {
    const shipment = {
      ...base,
      effective_eta: etaInput ? operationalTime(etaInput, "Arrival ETA") : base.effective_eta,
    };
    const latestFinish = latestFinishInput ? operationalTime(latestFinishInput, "Latest unloading finish") : null;
    const facility = demoFacility(shipment.facility_id);
    if ((CLOSED_SHIPMENT as readonly string[]).includes(shipment.status)) {
      return { ...inspection, shipment, facility, closedStatus: shipment.status };
    }
    // Physical work stays fixed even if a delayed status update still says WAITING/IN_TRANSIT.
    if (
      shipment.status === "IN_DOCK" ||
      !!(!shipment.checkin?.unload_end_ts && (shipment.checkin?.dock_in_ts || shipment.checkin?.unload_start_ts))
    ) {
      return { ...inspection, shipment, facility, inProgress: true };
    }
    return {
      ...inspection,
      shipment,
      facility,
      result: searchInState(facility, shipment, new Date(DEMO_NOW), DEMO_BUFFERS, { latestFinish, limit: 6 }),
    };
  } catch (error) {
    return { ...inspection, error: error instanceof Error ? error.message : "The inspection could not be evaluated." };
  }
}
