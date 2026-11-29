/** Sandbox board inputs: one visitor's Demo studio session, with every simulated driver and decision applied. */
import "server-only";
import { dayBounds, projectDaySlots, templateFromSlots } from "@/engine";
import { demoDriverName, demoShipments, DEMO_BUFFERS, DEMO_NOW } from "@/features/demo/snapshot";
import {
  SANDBOX_TODAY,
  sandboxChangedShipments,
  sandboxFacilityState,
  sandboxOpenRequests,
  sandboxShipments,
  type DemoState,
} from "@/features/demo/state";
import type { BoardInputs } from "./board";

export function sandboxFacilities(): { id: string; name: string }[] {
  const names = new Map(demoShipments().map((s) => [s.facility_id, s.facility_name]));
  return [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => b.id.localeCompare(a.id));
}

export function sandboxBoardInputs(state: DemoState, facilityId: string, day = SANDBOX_TODAY): BoardInputs {
  const facilities = sandboxFacilities();
  const facilityState = sandboxFacilityState(state, facilityId);
  // The sandbox holds today and tomorrow; any other day is projected from each dock's daily pattern.
  const { start, end } = dayBounds(day);
  for (const [dockId, slots] of facilityState.slotsByDock) {
    if (slots.some((slot) => slot.start >= start && slot.start < end)) continue;
    const template = templateFromSlots(
      dockId,
      slots.filter((slot) => slot.start < dayBounds(SANDBOX_TODAY).end),
    );
    if (template) facilityState.slotsByDock.set(dockId, [...slots, ...projectDaySlots(template, day)]);
  }
  const shipments = sandboxShipments(state, facilityId);
  return {
    source: "sandbox",
    facility: facilities.find((f) => f.id === facilityId) ?? facilities[0],
    facilities,
    day,
    today: SANDBOX_TODAY,
    now: new Date(DEMO_NOW),
    state: facilityState,
    shipments,
    driverNames: Object.fromEntries(shipments.map((s) => [s.driver_id, demoDriverName(s.driver_id)])),
    requests: sandboxOpenRequests(state),
    buffers: DEMO_BUFFERS,
    changed: sandboxChangedShipments(state),
  };
}
