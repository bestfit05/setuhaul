import type { ShipmentContext } from "@/domain/shipment";
import type { Evaluation, FacilityState, Option, RuleCode, SearchInput, SearchResult } from "./contracts";
import { evaluateCandidate } from "./candidate";
import { RULE_TEXT } from "./constraints";
import { earliestStart, requiredDockTypes } from "./time-policy";

/** Explicit stable dispatch policy: earliest service, fewer slots, dock code, then slot ID. */
export function rankOptions(options: readonly Option[]): Option[] {
  return [...options].sort(
    (a, b) =>
      a.start.localeCompare(b.start) ||
      a.slot_ids.length - b.slot_ids.length ||
      a.dock_code.localeCompare(b.dock_code) ||
      a.slot_id.localeCompare(b.slot_id),
  );
}

/** Pure read-only search. An offered option is not a reservation or a confirmed appointment. */
export function searchInState(
  state: FacilityState,
  shipment: ShipmentContext,
  now: Date,
  buffers: Record<string, number>,
  input: SearchInput = {},
): SearchResult {
  const wanted = requiredDockTypes(shipment, Number(state.rules.HEAVY_DOCK_REQUIRED_KG ?? 25000));
  const earliest = earliestStart(shipment, now, buffers, input.driverEarliest);
  const ignored = new Set(input.ignoreShipments ?? []);
  const options: Option[] = [];
  const rejected: Partial<Record<RuleCode, number>> = {};
  const compatible = new Set<string>();
  for (const [dockId, dock] of state.docks) {
    if (!wanted.has(dock.dock_type)) continue;
    compatible.add(dock.dock_code);
    const slots = state.slotsByDock.get(dockId) ?? [];
    slots.forEach((slot, index) => {
      if (slot.end <= earliest) return;
      if (input.notAfter && slot.start >= input.notAfter) return;
      const evaluation = evaluateCandidate(
        state,
        shipment,
        dockId,
        index,
        earliest,
        input.latestFinish,
        ignored,
        input.ownRequestId,
      );
      if (evaluation.option) options.push(evaluation.option);
      else for (const code of evaluation.failed) rejected[code] = (rejected[code] ?? 0) + 1;
    });
  }
  const rejectionEntries = Object.entries(rejected) as [RuleCode, number][];
  return {
    options: rankOptions(options).slice(0, input.limit ?? 3),
    earliest: earliest.toISOString(),
    evaluated_at_demo: now.toISOString(),
    rejected,
    why_others_failed: rejectionEntries
      .sort((a, b) => b[1] - a[1])
      .map(([code, count]) => `${count} slot(s): ${RULE_TEXT[code]}`),
    compatible_docks: [...compatible].sort(),
  };
}

/** Revalidate against fresh state at hold and approval time; exempt only that request's own hold. */
export function recheckOption(
  state: FacilityState,
  shipment: ShipmentContext,
  slotId: string,
  now: Date,
  buffers: Record<string, number>,
  input: SearchInput = {},
): Evaluation {
  for (const [dockId, slots] of state.slotsByDock) {
    const index = slots.findIndex((slot) => slot.slot_id === slotId);
    if (index >= 0)
      return evaluateCandidate(
        state,
        shipment,
        dockId,
        index,
        earliestStart(shipment, now, buffers, input.driverEarliest),
        input.latestFinish,
        new Set(input.ignoreShipments ?? []),
        input.ownRequestId,
      );
  }
  return { option: null, failed: ["F1"] };
}
