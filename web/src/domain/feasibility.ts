/**
 * Deterministic feasibility. The language model never decides any of this.
 *
 * A candidate is a service interval [start, start + unload) on one dock, starting at a slot boundary and
 * covering as many consecutive slots as the unload needs.
 *
 *   F1  destination      dock belongs to the shipment's destination facility
 *   F2  dock type        reefer loads -> REEFER dock with refrigeration; heavy (> rule kg) -> HEAVY; else required type
 *   F3  weight           load weight <= dock max weight
 *   F4  open             dock ACTIVE and every covered slot OPEN
 *   F5  outage           no BREAKDOWN / MAINTENANCE / MANUAL_BLOCK overlapping the service interval
 *   F6  arrival          start >= max(demo now, ETA + confidence buffer); truck at gate -> demo now
 *   F7  driver limit     service ends by the driver's latest acceptable finish
 *   F8  duration         consecutive OPEN slots cover the whole unload
 *   F9  hours            start not after LAST_NEW_START_TIME; finish not after facility close
 *   F10 occupancy        no active reservation (booking or unexpired request) of another shipment overlaps
 *   F11 actual dock use  no truck physically on the dock (unload overrun) during the interval
 */
import { q, type Db } from "@/lib/db";
import { addMin, hhmm } from "./clock";
import { atFacility, type ShipmentContext } from "./shipment";

export const RULE_TEXT: Record<string, string> = {
  F1: "dock is at a different facility",
  F2: "dock type does not accept this load",
  F3: "load is heavier than the dock allows",
  F4: "dock or slot is not open",
  F5: "dock is blocked by a breakdown, maintenance or manual block",
  F6: "starts before the truck can realistically be at the dock",
  F7: "unloading would finish after the driver's latest acceptable time",
  F8: "unload is longer than the free consecutive slots",
  F9: "outside operating hours (after the last allowed start or past closing)",
  F10: "already booked or requested by another truck",
  F11: "a truck is still physically unloading on this dock",
};

export interface Option {
  option_id: string; // = primary slot id; stable across refreshes
  slot_id: string;
  slot_ids: string[];
  dock_id: string;
  dock_code: string;
  dock_type: string;
  start: string; // ISO
  end: string; // ISO (service end)
  label: string; // "D2 12:00-12:45"
  why: string;
}

export interface SearchInput {
  driverEarliest?: Date | null;
  latestFinish?: Date | null;
  limit?: number;
  /** Planning what-ifs only: reservations of these shipments are ignored. */
  ignoreShipments?: string[];
  /** When re-checking a request at approval time, its own reservation does not block it. */
  ownRequestId?: string | null;
}

interface FacilityState {
  facility: { open_time: string; close_time: string };
  rules: Record<string, string>;
  docks: Map<string, { dock_id: string; dock_code: string; dock_type: string; supports_refrigerated: boolean; max_vehicle_weight_kg: number; dock_status: string }>;
  slotsByDock: Map<string, { slot_id: string; start: Date; end: Date; status: string }[]>;
  outages: Map<string, { start: Date; end: Date; type: string }[]>;
  reservations: Map<string, { start: Date; end: Date; shipment_id: string; kind: string; request_id: string | null }[]>;
  occupancy: Map<string, { start: Date; end: Date; shipment_id: string }[]>;
}

export async function loadFacilityState(facilityId: string, demoNow: Date, db?: Db): Promise<FacilityState> {
  const [fac] = await q(`SELECT open_time::text, close_time::text FROM facilities WHERE facility_id = $1`, [facilityId], db);
  const rules = Object.fromEntries(
    (await q(`SELECT rule_type, rule_value FROM facility_rules WHERE facility_id = $1 AND active_flag`, [facilityId], db))
      .map((r) => [r.rule_type, r.rule_value]),
  );
  const docks = new Map(
    (await q(`SELECT * FROM docks WHERE facility_id = $1`, [facilityId], db)).map((d) => [d.dock_id, d as never]),
  ) as FacilityState["docks"];

  const slotsByDock: FacilityState["slotsByDock"] = new Map();
  for (const s of await q(
    `SELECT slot_id, dock_id, slot_start_ts, slot_end_ts, slot_status FROM appointment_slots
      WHERE facility_id = $1 ORDER BY dock_id, slot_start_ts`, [facilityId], db)) {
    const arr = slotsByDock.get(s.dock_id) ?? [];
    arr.push({ slot_id: s.slot_id, start: new Date(s.slot_start_ts), end: new Date(s.slot_end_ts), status: s.slot_status });
    slotsByDock.set(s.dock_id, arr);
  }

  const outages: FacilityState["outages"] = new Map();
  const events = await q(
    `SELECT e.* FROM dock_status_events e JOIN docks d ON d.dock_id = e.dock_id WHERE d.facility_id = $1 ORDER BY event_start_ts`,
    [facilityId], db);
  for (const e of events) {
    if (!["BREAKDOWN", "MAINTENANCE", "MANUAL_BLOCK"].includes(e.event_type)) continue;
    const start = new Date(e.event_start_ts);
    let end = e.event_end_ts ? new Date(e.event_end_ts) : new Date(8.64e15);
    const reopen = events.find((r) => r.dock_id === e.dock_id && r.event_type === "REOPENED"
      && new Date(r.event_start_ts) > start && new Date(r.event_start_ts) < end);
    if (reopen) end = new Date(reopen.event_start_ts);
    const arr = outages.get(e.dock_id) ?? [];
    arr.push({ start, end, type: e.event_type });
    outages.set(e.dock_id, arr);
  }

  // Active reservations; expired REQUEST rows never block, even before a cleanup job runs.
  const reservations: FacilityState["reservations"] = new Map();
  for (const r of await q(
    `SELECT r.dock_id, lower(r.during) AS s, upper(r.during) AS e, r.shipment_id, r.kind, r.request_id
       FROM reservations r JOIN docks d ON d.dock_id = r.dock_id
      WHERE d.facility_id = $1 AND r.status = 'ACTIVE' AND (r.expires_at IS NULL OR r.expires_at > now())`,
    [facilityId], db)) {
    const arr = reservations.get(r.dock_id) ?? [];
    arr.push({ start: new Date(r.s), end: new Date(r.e), shipment_id: r.shipment_id, kind: r.kind, request_id: r.request_id });
    reservations.set(r.dock_id, arr);
  }

  // Physical occupancy: trucks in a dock without an unload end. Busy until max(now, start + unload).
  const occupancy: FacilityState["occupancy"] = new Map();
  for (const c of await q(
    `SELECT c.actual_dock_id, c.shipment_id, COALESCE(c.unload_start_ts, c.dock_in_ts) AS started, s.expected_unload_min
       FROM facility_checkins c JOIN shipments s ON s.shipment_id = c.shipment_id
      WHERE c.facility_id = $1 AND c.actual_dock_id IS NOT NULL AND c.dock_in_ts IS NOT NULL AND c.unload_end_ts IS NULL`,
    [facilityId], db)) {
    const start = new Date(c.started);
    const planned = addMin(start, c.expected_unload_min);
    const end = planned > demoNow ? planned : addMin(demoNow, 15); // overrunning: assume 15 more minutes
    const arr = occupancy.get(c.actual_dock_id) ?? [];
    arr.push({ start, end, shipment_id: c.shipment_id });
    occupancy.set(c.actual_dock_id, arr);
  }
  return { facility: fac as FacilityState["facility"], rules, docks, slotsByDock, outages, reservations, occupancy };
}

export function requiredDockTypes(s: ShipmentContext, heavyKg: number): Set<string> {
  if (s.temperature_control || s.required_dock_type === "REEFER") return new Set(["REEFER"]);
  if (s.required_dock_type === "HEAVY" || s.weight_kg > heavyKg) return new Set(["HEAVY"]);
  if (s.required_dock_type === "STANDARD") return new Set(["STANDARD"]);
  return new Set(["STANDARD", "HEAVY"]); // ANY never consumes the scarce reefer dock
}

export function earliestStart(s: ShipmentContext, demoNow: Date, buffers: Record<string, number>, driverEarliest?: Date | null) {
  let base: Date;
  if (atFacility(s)) base = demoNow;
  else {
    const eta = addMin(s.effective_eta, buffers[s.eta_confidence] ?? 45);
    base = eta > demoNow ? eta : demoNow;
  }
  if (driverEarliest && driverEarliest > base) base = driverEarliest;
  return base;
}

const overlaps = (a0: Date, a1: Date, b0: Date, b1: Date) => a0 < b1 && b0 < a1;

function wallClock(day: Date, hhmmStr: string): Date {
  const ist = new Date(day.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return new Date(`${ist}T${hhmmStr.slice(0, 5)}:00+05:30`);
}

export interface Evaluation {
  option: Option | null;
  failed: string[];
}

export function evaluateCandidate(
  st: FacilityState, s: ShipmentContext, dockId: string, slotIdx: number, earliest: Date,
  latestFinish: Date | null | undefined, ignore: Set<string>, ownRequestId?: string | null,
): Evaluation {
  const dock = st.docks.get(dockId)!;
  const slots = st.slotsByDock.get(dockId) ?? [];
  const first = slots[slotIdx];
  const failed: string[] = [];
  const heavyKg = Number(st.rules.HEAVY_DOCK_REQUIRED_KG ?? 25000);
  const start = first.start;
  const end = addMin(start, s.unload_min);

  if (!requiredDockTypes(s, heavyKg).has(dock.dock_type) || (s.temperature_control && !dock.supports_refrigerated)) failed.push("F2");
  if (s.weight_kg > dock.max_vehicle_weight_kg) failed.push("F3");

  // F8 + F4: walk consecutive slots until the unload is covered.
  const covered = [first];
  let i = slotIdx;
  while (covered[covered.length - 1].end < end) {
    const next = slots[i + 1];
    if (!next || next.start.getTime() !== slots[i].end.getTime()) { failed.push("F8"); break; }
    covered.push(next);
    i++;
  }
  if (dock.dock_status !== "ACTIVE" || covered.some((c) => c.status !== "OPEN")) failed.push("F4");
  if ((st.outages.get(dockId) ?? []).some((o) => overlaps(start, end, o.start, o.end))) failed.push("F5");
  if (start < earliest) failed.push("F6");
  if (latestFinish && end > latestFinish) failed.push("F7");
  const lastStart = st.rules.LAST_NEW_START_TIME;
  if ((lastStart && start > wallClock(start, lastStart)) || end > wallClock(start, st.facility.close_time)) failed.push("F9");
  // Every other active claim blocks, including this shipment's own current booking on the same dock
  // (the database constraint would reject that overlap); only the request being re-checked is exempt.
  if ((st.reservations.get(dockId) ?? []).some((r) => !(ownRequestId && r.request_id === ownRequestId)
      && !ignore.has(r.shipment_id) && overlaps(start, end, r.start, r.end))) failed.push("F10");
  if ((st.occupancy.get(dockId) ?? []).some((o) => o.shipment_id !== s.shipment_id && overlaps(start, end, o.start, o.end))) failed.push("F11");

  if (failed.length) return { option: null, failed };
  const why = [
    `${dock.dock_type.toLowerCase()} dock`,
    `fits ${s.unload_min}-min unload${covered.length > 1 ? ` (uses ${covered.length} slots)` : ""}`,
    `after ${hhmm(earliest)}`,
  ].join(", ");
  return {
    failed,
    option: {
      option_id: first.slot_id, slot_id: first.slot_id, slot_ids: covered.map((c) => c.slot_id),
      dock_id: dockId, dock_code: dock.dock_code, dock_type: dock.dock_type,
      start: start.toISOString(), end: end.toISOString(),
      label: `${dock.dock_code} ${hhmm(start)}-${hhmm(end)}`, why,
    },
  };
}

export interface SearchResult {
  options: Option[];
  earliest: string;
  evaluated_at_demo: string;
  rejected: Record<string, number>;
  why_others_failed: string[];
  compatible_docks: string[];
}

export function searchInState(st: FacilityState, s: ShipmentContext, demoNow: Date, buffers: Record<string, number>, input: SearchInput = {}): SearchResult {
  const heavyKg = Number(st.rules.HEAVY_DOCK_REQUIRED_KG ?? 25000);
  const wanted = requiredDockTypes(s, heavyKg);
  const earliest = earliestStart(s, demoNow, buffers, input.driverEarliest);
  const ignore = new Set(input.ignoreShipments ?? []);
  const options: Option[] = [];
  const rejected: Record<string, number> = {};
  const compatible = new Set<string>();
  for (const [dockId, dock] of st.docks) {
    if (!wanted.has(dock.dock_type)) continue;
    compatible.add(dock.dock_code);
    const slots = st.slotsByDock.get(dockId) ?? [];
    slots.forEach((slot, idx) => {
      if (slot.end <= earliest) return; // already past for this truck
      const ev = evaluateCandidate(st, s, dockId, idx, earliest, input.latestFinish, ignore, input.ownRequestId);
      if (ev.option) options.push(ev.option);
      else for (const f of ev.failed) rejected[f] = (rejected[f] ?? 0) + 1;
    });
  }
  options.sort((a, b) => a.start.localeCompare(b.start) || a.slot_ids.length - b.slot_ids.length
    || a.dock_code.localeCompare(b.dock_code) || a.slot_id.localeCompare(b.slot_id));
  return {
    options: options.slice(0, input.limit ?? 3),
    earliest: earliest.toISOString(),
    evaluated_at_demo: demoNow.toISOString(),
    rejected,
    why_others_failed: Object.entries(rejected).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} slot(s): ${RULE_TEXT[k]}`),
    compatible_docks: [...compatible].sort(),
  };
}

/** Re-check one specific option (by primary slot) against current state. Used at hold and approval time. */
export function recheckOption(st: FacilityState, s: ShipmentContext, slotId: string, demoNow: Date,
  buffers: Record<string, number>, input: SearchInput = {}): Evaluation {
  for (const [dockId, slots] of st.slotsByDock) {
    const idx = slots.findIndex((x) => x.slot_id === slotId);
    if (idx >= 0) {
      if (!st.docks.has(dockId)) return { option: null, failed: ["F1"] };
      const earliest = earliestStart(s, demoNow, buffers, input.driverEarliest);
      return evaluateCandidate(st, s, dockId, idx, earliest, input.latestFinish, new Set(input.ignoreShipments ?? []), input.ownRequestId);
    }
  }
  return { option: null, failed: ["F1"] };
}
