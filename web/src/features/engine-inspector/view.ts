/** Read-only presentation boundary. All feasibility decisions remain in inspectDemoSlots. */
import type { Option } from "@/engine/contracts";
import { RULE_DEFINITIONS } from "@/engine/constraints";
import { formatIstTime, requiredDockTypes, wallClockOnOperationalDay } from "@/engine/time-policy";
import type { ShipmentContext } from "@/domain/shipment";
import { DEMO_BUFFERS, DEMO_NOW, demoDriverName } from "@/features/demo/snapshot";
import { inspectDemoSlots, type EngineInspectorQuery } from "@/features/engine-inspector/model";
import type { EnginePlannerView, PlannerDock, PlannerDockEvent, PlannerShipment } from "./contracts";

const INPUTS = [
  { key: "shipment", label: "Shipment", limit: 40 },
  { key: "eta", label: "Arrival ETA", limit: 16 },
  { key: "latestFinish", label: "Latest unloading finish", limit: 16 },
] as const;

/** Keep recoverable user input, but never accept ambiguous repeated or unbounded values. */
function planningQuery(query: EngineInspectorQuery) {
  const clean: EngineInspectorQuery = {};
  let error: string | null = null;
  for (const { key, label, limit } of INPUTS) {
    const raw = query[key];
    if (raw === undefined) continue;
    const value = Array.isArray(raw) ? (raw[0] ?? "") : raw;
    if (Array.isArray(raw) && raw.length > 1) error ??= `Provide one ${label.toLowerCase()} value.`;
    if (value.length > limit)
      error ??= `${label} is too long. Use the shipment picker and 24-hour times such as 12:30.`;
    clean[key] = value.slice(0, limit);
  }
  return { clean, error };
}

function shipmentView(shipment: ShipmentContext): PlannerShipment {
  return {
    id: shipment.shipment_id,
    driver: demoDriverName(shipment.driver_id),
    facility: shipment.facility_name,
    city: shipment.facility_city,
    order: shipment.order_reference,
    status: shipment.status,
    priority: shipment.priority,
    dockType: shipment.required_dock_type,
    temperatureControl: shipment.temperature_control,
    weightKg: shipment.weight_kg,
    unloadMinutes: shipment.unload_min,
    eta: formatIstTime(shipment.effective_eta),
    confidence: shipment.eta_confidence,
    bufferMinutes: DEMO_BUFFERS[shipment.eta_confidence],
    appointment: shipment.appointment
      ? {
          id: shipment.appointment.appointment_id,
          dock: shipment.appointment.dock_code,
          start: shipment.appointment.start.toISOString(),
          end: shipment.appointment.end.toISOString(),
        }
      : null,
  };
}

function optionView(option: Option): Option {
  return {
    option_id: option.option_id,
    slot_id: option.slot_id,
    slot_ids: [...option.slot_ids],
    dock_id: option.dock_id,
    dock_code: option.dock_code,
    dock_type: option.dock_type,
    start: option.start,
    end: option.end,
    label: option.label,
    why: option.why,
  };
}

const titleCase = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
const event = (
  id: string,
  kind: PlannerDockEvent["kind"],
  start: Date,
  end: Date,
  label: string,
): PlannerDockEvent => ({
  id,
  kind,
  start: start.toISOString(),
  end: end.toISOString(),
  label,
});

/** Pure fixture projection: no DB reads, mutations, model calls, or artificial free intervals. */
export function buildEnginePlannerView(
  query: EngineInspectorQuery,
  allowedFacilities: readonly string[],
): EnginePlannerView {
  const { clean, error: queryError } = planningQuery(query);
  const inspection = inspectDemoSlots(clean, allowedFacilities);
  const { shipment, facility, result } = inspection;
  const error = queryError ?? inspection.error;
  let timeline: EnginePlannerView["timeline"] = null;

  if (facility && shipment) {
    const acceptedTypes = requiredDockTypes(shipment, Number(facility.rules.HEAVY_DOCK_REQUIRED_KG ?? 25_000));
    const docks: PlannerDock[] = [...facility.docks.values()]
      .sort((a, b) => a.dock_code.localeCompare(b.dock_code, "en", { numeric: true }))
      .map((dock) => {
        const events: PlannerDockEvent[] = [
          ...(facility.reservations.get(dock.dock_id) ?? []).map((reservation, index) =>
            event(
              `booked:${dock.dock_id}:${reservation.shipment_id}:${index}`,
              "booked",
              reservation.start,
              reservation.end,
              `${reservation.kind === "REQUEST" ? "Held" : "Booked"} · ${reservation.shipment_id}`,
            ),
          ),
          ...(facility.outages.get(dock.dock_id) ?? []).map((outage, index) =>
            event(`outage:${dock.dock_id}:${index}`, "outage", outage.start, outage.end, titleCase(outage.type)),
          ),
          ...(facility.occupancy.get(dock.dock_id) ?? []).map((occupancy, index) =>
            event(
              `occupied:${dock.dock_id}:${occupancy.shipment_id}:${index}`,
              "occupied",
              occupancy.start,
              occupancy.end,
              `Unloading · ${occupancy.shipment_id} (estimated end)`,
            ),
          ),
          ...(facility.slotsByDock.get(dock.dock_id) ?? [])
            .filter((slot) => slot.status !== "OPEN")
            .map((slot) =>
              event(`closed:${slot.slot_id}`, "closed", slot.start, slot.end, `${titleCase(slot.status)} window`),
            ),
        ];
        return {
          id: dock.dock_id,
          code: dock.dock_code,
          type: dock.dock_type,
          compatible:
            dock.facility_id === shipment.facility_id &&
            acceptedTypes.has(dock.dock_type) &&
            (!shipment.temperature_control || dock.supports_refrigerated) &&
            shipment.weight_kg <= dock.max_vehicle_weight_kg,
          active: dock.dock_status === "ACTIVE",
          events: events.sort(
            (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id),
          ),
        };
      });
    const day = new Date(DEMO_NOW);
    timeline = {
      opening: wallClockOnOperationalDay(day, facility.facility.open_time).toISOString(),
      closing: wallClockOnOperationalDay(day, facility.facility.close_time).toISOString(),
      docks,
    };
  }

  return {
    shipments: inspection.shipments.map(shipmentView),
    shipment: shipment ? shipmentView(shipment) : null,
    options: !error && result ? result.options.map(optionView) : [],
    rejections:
      !error && result
        ? RULE_DEFINITIONS.flatMap((rule) => {
            const count = result.rejected[rule.code] ?? 0;
            return count > 0 ? [{ code: rule.code, title: rule.title, description: rule.description, count }] : [];
          })
        : [],
    earliest: !error && result ? result.earliest : null,
    error,
    closedStatus: inspection.closedStatus,
    inProgress: inspection.inProgress,
    etaInput: inspection.etaInput,
    latestFinishInput: inspection.latestFinishInput,
    operationalTime: new Date(DEMO_NOW).toISOString(),
    timeline,
  };
}
