import type { ShipmentContext } from "@/domain/shipment";
import type { CandidateContext, Evaluation, FacilityState, SlotWindow } from "./contracts";
import { CONSTRAINT_RULES } from "./constraints";
import { addMinutes, formatIstTime } from "./time-policy";

/** An option starts at a slot boundary and covers the actual unload interval, possibly across slots. */
export function evaluateCandidate(
  state: FacilityState,
  shipment: ShipmentContext,
  dockId: string,
  slotIndex: number,
  earliest: Date,
  latestFinish: Date | null | undefined,
  ignoredShipments: ReadonlySet<string>,
  ownRequestId?: string | null,
): Evaluation {
  const dock = state.docks.get(dockId);
  if (!dock) return { option: null, failed: ["F1"] };
  const slots = state.slotsByDock.get(dockId) ?? [];
  const first = slots[slotIndex];
  if (!first) return { option: null, failed: ["F8"] };
  const start = first.start;
  const end = addMinutes(start, shipment.unload_min);
  const coveredSlots: SlotWindow[] = [first];
  let index = slotIndex;
  while (coveredSlots[coveredSlots.length - 1].end < end) {
    const next = slots[index + 1];
    if (!next || next.start.getTime() !== slots[index].end.getTime()) break;
    coveredSlots.push(next);
    index++;
  }
  const candidate: CandidateContext = {
    state,
    shipment,
    dock,
    start,
    end,
    earliest,
    latestFinish,
    coveredSlots,
    durationCovered: coveredSlots[coveredSlots.length - 1].end >= end,
    ignoredShipments,
    ownRequestId,
  };
  const failed = CONSTRAINT_RULES.filter((rule) => !rule.passes(candidate)).map((rule) => rule.code);
  if (failed.length) return { option: null, failed };
  const why = [
    dock.dock_type.toLowerCase() + " dock",
    `fits ${shipment.unload_min}-min unload${coveredSlots.length > 1 ? ` (uses ${coveredSlots.length} slots)` : ""}`,
    `after ${formatIstTime(earliest)}`,
  ].join(", ");
  return {
    failed,
    option: {
      option_id: first.slot_id,
      slot_id: first.slot_id,
      slot_ids: coveredSlots.map((slot) => slot.slot_id),
      dock_id: dockId,
      dock_code: dock.dock_code,
      dock_type: dock.dock_type,
      start: start.toISOString(),
      end: end.toISOString(),
      label: `${dock.dock_code} ${formatIstTime(start)}-${formatIstTime(end)}`,
      why,
    },
  };
}
