/**
 * Hard constraints have stable reason codes. AI can explain these outcomes; it cannot waive a rule.
 * Add a new rule here to make search and approval-time revalidation enforce it together.
 */
import type { ConstraintRule, RuleCode, RuleDefinition } from "./contracts";
import { overlaps, requiredDockTypes, wallClockOnOperationalDay } from "./time-policy";

export const CONSTRAINT_RULES: readonly ConstraintRule[] = [
  {
    code: "F1",
    title: "Destination",
    description: "dock is at a different facility",
    passes: ({ state, shipment, dock }) =>
      state.facility.facility_id === shipment.facility_id && dock.facility_id === shipment.facility_id,
  },
  {
    code: "F2",
    title: "Dock compatibility",
    description: "dock type does not accept this load",
    passes: ({ state, shipment, dock }) =>
      requiredDockTypes(shipment, Number(state.rules.HEAVY_DOCK_REQUIRED_KG ?? 25000)).has(dock.dock_type) &&
      (!shipment.temperature_control || dock.supports_refrigerated),
  },
  {
    code: "F3",
    title: "Weight capacity",
    description: "load is heavier than the dock allows",
    passes: ({ shipment, dock }) => shipment.weight_kg <= dock.max_vehicle_weight_kg,
  },
  {
    code: "F4",
    title: "Open resource",
    description: "dock or slot is not open",
    passes: ({ dock, coveredSlots }) =>
      dock.dock_status === "ACTIVE" && coveredSlots.every((slot) => slot.status === "OPEN"),
  },
  {
    code: "F5",
    title: "Dock outages",
    description: "dock is blocked by a breakdown, maintenance or manual block",
    passes: ({ state, dock, start, end }) =>
      !(state.outages.get(dock.dock_id) ?? []).some((outage) => overlaps(start, end, outage.start, outage.end)),
  },
  {
    code: "F6",
    title: "Arrival readiness",
    description: "starts before the truck can realistically be at the dock",
    passes: ({ start, earliest }) => start >= earliest,
  },
  {
    code: "F7",
    title: "Driver deadline",
    description: "unloading would finish after the driver's latest acceptable time",
    passes: ({ end, latestFinish }) => !latestFinish || end <= latestFinish,
  },
  {
    code: "F8",
    title: "Continuous unload time",
    description: "unload is longer than the free consecutive slots",
    passes: ({ durationCovered }) => durationCovered,
  },
  {
    code: "F9",
    title: "Operating hours",
    description: "outside operating hours (before opening, after the last allowed start or past closing)",
    passes: ({ state, start, end }) =>
      start >= wallClockOnOperationalDay(start, state.facility.open_time) &&
      (!state.rules.LAST_NEW_START_TIME ||
        start <= wallClockOnOperationalDay(start, state.rules.LAST_NEW_START_TIME)) &&
      end <= wallClockOnOperationalDay(start, state.facility.close_time),
  },
  {
    code: "F10",
    title: "Capacity commitments",
    description: "already booked or requested by another truck",
    passes: ({ state, dock, start, end, ignoredShipments, ownRequestId }) =>
      !(state.reservations.get(dock.dock_id) ?? []).some(
        (reservation) =>
          !(ownRequestId && reservation.request_id === ownRequestId) &&
          !ignoredShipments.has(reservation.shipment_id) &&
          overlaps(start, end, reservation.start, reservation.end),
      ),
  },
  {
    code: "F11",
    title: "Physical occupancy",
    description: "a truck is still physically unloading on this dock",
    passes: ({ state, shipment, dock, start, end }) =>
      !(state.occupancy.get(dock.dock_id) ?? []).some(
        (occupancy) =>
          occupancy.shipment_id !== shipment.shipment_id && overlaps(start, end, occupancy.start, occupancy.end),
      ),
  },
];

/** Safe display metadata: no executable functions or operational data. */
export const RULE_DEFINITIONS: readonly RuleDefinition[] = CONSTRAINT_RULES.map(({ code, title, description }) => ({
  code,
  title,
  description,
}));
export const RULE_TEXT = Object.fromEntries(RULE_DEFINITIONS.map((rule) => [rule.code, rule.description])) as Record<
  RuleCode,
  string
>;
