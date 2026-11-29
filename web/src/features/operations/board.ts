/**
 * Operations board read model. The Planner, Shipments and Yard pages all render from one `Board`, built by the
 * pure `buildBoard` below. Two providers feed it the same inputs:
 *   - board-live.ts:    the operational database (real WhatsApp conversations and planner decisions)
 *   - board-sandbox.ts: a visitor's Demo studio session (every simulated driver and decision)
 * So a booking approved in the simulator shows up on the sandbox boards exactly as a real one would on live.
 */
import { addMinutes, dayBounds, dayKey, type FacilityState } from "@/engine";
import type { ShipmentContext } from "@/domain/shipment";

export type BoardSource = "live" | "sandbox";

export interface BoardInputs {
  source: BoardSource;
  facility: { id: string; name: string };
  facilities: { id: string; name: string }[];
  /** The operational day being viewed, and the operational "today". */
  day: string;
  today: string;
  now: Date;
  /** Facility snapshot whose slots cover `day`. */
  state: FacilityState;
  /** The facility's shipments, already reflecting the source's latest ETAs and appointments. */
  shipments: ShipmentContext[];
  driverNames: Record<string, string>;
  /** Status of every open booking request, by request id (to tell holds from proposals). */
  requests: Record<string, string>;
  /** ETA buffer in minutes per confidence level (HIGH/MEDIUM/LOW). */
  buffers: Record<string, number>;
  /** Shipments whose plan changed through the assistant or a planner decision. */
  changed: ReadonlySet<string>;
}

export type BlockKind = "BOOKED" | "HELD" | "PROPOSED";
export interface BoardBlock {
  key: string;
  dockId: string;
  start: Date;
  end: Date;
  kind: BlockKind;
  shipmentId: string;
  driverName: string;
  priority: string;
  changed: boolean;
}
export interface BoardDock {
  id: string;
  code: string;
  type: string;
  slots: { start: Date; end: Date; open: boolean }[];
  blocks: BoardBlock[];
  outages: { start: Date; end: Date; type: string }[];
  unloading: { shipmentId: string; start: Date; end: Date }[];
  /** Share of open slot time that is booked or held, 0–100. */
  utilisation: number;
}

export type Stage = "ON_THE_WAY" | "WAITING" | "UNLOADING" | "DONE" | "CANCELLED";
export type Risk = "ON_TIME" | "AT_RISK" | "LATE" | "NO_SLOT" | "PENDING";
export interface BoardShipment {
  id: string;
  order: string;
  driverName: string;
  priority: string;
  load: "Standard" | "Reefer" | "Heavy";
  weightKg: number;
  unloadMin: number;
  stage: Stage;
  eta: Date;
  etaConfidence: string;
  etaFromDriver: boolean;
  /** When the truck can realistically be at a dock: ETA plus the confidence buffer. */
  readyAt: Date;
  appointment: { dock: string; start: Date; end: Date; day: string } | null;
  request: { kind: BlockKind; dock: string; start: Date; end: Date } | null;
  risk: Risk | null;
  changed: boolean;
}

export interface YardTruck {
  shipmentId: string;
  driverName: string;
  priority: string;
  load: BoardShipment["load"];
  since: Date | null;
  dock: string | null;
  start: Date | null;
  end: Date | null;
  overdue: boolean;
}
export interface DockStatus {
  code: string;
  type: string;
  state: "FREE" | "UNLOADING" | "BLOCKED";
  current: string | null;
  next: { shipmentId: string; start: Date } | null;
}

export interface Board {
  source: BoardSource;
  facility: { id: string; name: string };
  facilities: { id: string; name: string }[];
  day: string;
  today: string;
  isToday: boolean;
  now: Date;
  /** Visible timeline window in IST hours, derived from the docks' slot pattern. */
  hours: { start: number; end: number };
  docks: BoardDock[];
  shipments: BoardShipment[];
  yard: { waiting: YardTruck[]; unloading: YardTruck[]; arriving: YardTruck[]; docks: DockStatus[] };
  summary: { booked: number; held: number; proposed: number; changed: number; atRisk: number; noSlot: number };
}

const LOAD = (s: ShipmentContext): BoardShipment["load"] =>
  s.temperature_control || s.required_dock_type === "REEFER"
    ? "Reefer"
    : s.required_dock_type === "HEAVY"
      ? "Heavy"
      : "Standard";

function stageOf(status: string): Stage {
  if (status === "IN_DOCK") return "UNLOADING";
  if (status === "WAITING" || status === "AT_GATE") return "WAITING";
  if (status === "COMPLETED") return "DONE";
  if (status === "CANCELLED") return "CANCELLED";
  return "ON_THE_WAY";
}

const overlaps = (a0: Date, a1: Date, b0: Date, b1: Date) => a0 < b1 && b0 < a1;
const istHour = (d: Date) => ((d.getTime() + 330 * 60_000) / 3_600_000) % 24;

export function buildBoard(input: BoardInputs): Board {
  const { start: dayStart, end: dayEnd } = dayBounds(input.day);
  const shipmentById = new Map(input.shipments.map((s) => [s.shipment_id, s]));
  const nameOf = (s?: ShipmentContext) => (s ? (input.driverNames[s.driver_id] ?? s.driver_id) : "Other truck");

  // --- Docks: slots, blocks, outages and physical unloading inside the day.
  const docks: BoardDock[] = [...input.state.docks.values()]
    .sort((a, b) => a.dock_code.localeCompare(b.dock_code))
    .map((dock) => {
      const slots = (input.state.slotsByDock.get(dock.dock_id) ?? [])
        .filter((slot) => slot.start >= dayStart && slot.start < dayEnd)
        .map((slot) => ({ start: slot.start, end: slot.end, open: slot.status === "OPEN" }));
      const blocks: BoardBlock[] = (input.state.reservations.get(dock.dock_id) ?? [])
        .filter((r) => overlaps(r.start, r.end, dayStart, dayEnd))
        .map((r) => {
          const shipment = shipmentById.get(r.shipment_id);
          const status = r.request_id ? input.requests[r.request_id] : undefined;
          const kind: BlockKind =
            r.kind === "BOOKING" ? "BOOKED" : status === "PROPOSED_TO_DRIVER" ? "PROPOSED" : "HELD";
          return {
            key: `${dock.dock_id}-${r.shipment_id}-${r.start.toISOString()}`,
            dockId: dock.dock_id,
            start: r.start,
            end: r.end,
            kind,
            shipmentId: r.shipment_id,
            driverName: nameOf(shipment),
            priority: shipment?.priority ?? "NORMAL",
            changed: input.changed.has(r.shipment_id),
          };
        })
        .sort((a, b) => a.start.getTime() - b.start.getTime());
      const outages = (input.state.outages.get(dock.dock_id) ?? [])
        .filter((o) => overlaps(o.start, o.end, dayStart, dayEnd))
        .map((o) => ({ start: o.start, end: o.end, type: o.type }));
      const unloading = (input.state.occupancy.get(dock.dock_id) ?? [])
        .filter((o) => overlaps(o.start, o.end, dayStart, dayEnd))
        .map((o) => ({ shipmentId: o.shipment_id, start: o.start, end: o.end }));
      const openMinutes = slots
        .filter((s) => s.open)
        .reduce((m, s) => m + (s.end.getTime() - s.start.getTime()) / 60_000, 0);
      const usedMinutes = blocks.reduce((m, b) => m + (b.end.getTime() - b.start.getTime()) / 60_000, 0);
      return {
        id: dock.dock_id,
        code: dock.dock_code,
        type: dock.dock_type,
        slots,
        blocks,
        outages,
        unloading,
        utilisation: openMinutes ? Math.min(100, Math.round((usedMinutes / openMinutes) * 100)) : 0,
      };
    });

  // --- Shipments: today shows every truck on the move; another day shows trucks booked or held on that day.
  const blockByShipment = new Map(
    docks.flatMap((d) => d.blocks.map((b) => [b.shipmentId, { ...b, dock: d.code }] as const)),
  );
  const shipments: BoardShipment[] = input.shipments
    .map((s) => {
      const stage = stageOf(s.status);
      const readyAt = addMinutes(s.effective_eta, input.buffers[s.eta_confidence] ?? 45);
      const pending = [...blockByShipment.values()].find((b) => b.shipmentId === s.shipment_id && b.kind !== "BOOKED");
      const appointment = s.appointment
        ? {
            dock: s.appointment.dock_code,
            start: s.appointment.start,
            end: s.appointment.end,
            day: dayKey(s.appointment.start),
          }
        : null;
      let risk: Risk | null = null;
      if (stage === "ON_THE_WAY") {
        if (pending) risk = "PENDING";
        else if (!appointment) risk = "NO_SLOT";
        // Will miss: the truck reaches the gate after its slot starts. Tight: it arrives in time, but the
        // gate-to-dock buffer for its ETA confidence runs past the start.
        else if (s.effective_eta > appointment.start) risk = "LATE";
        else if (readyAt > appointment.start) risk = "AT_RISK";
        else risk = "ON_TIME";
      }
      return {
        id: s.shipment_id,
        order: s.order_reference,
        driverName: nameOf(s),
        priority: s.priority,
        load: LOAD(s),
        weightKg: s.weight_kg,
        unloadMin: s.unload_min,
        stage,
        eta: s.effective_eta,
        etaConfidence: s.eta_confidence,
        etaFromDriver: s.eta_source === "DRIVER_DECLARED" || s.eta_source === "DRIVER",
        readyAt,
        appointment,
        request: pending ? { kind: pending.kind, dock: pending.dock, start: pending.start, end: pending.end } : null,
        risk,
        changed: input.changed.has(s.shipment_id),
      };
    })
    .filter((s) => {
      if (s.appointment?.day === input.day || (s.request && dayKey(s.request.start) === input.day)) return true;
      // Today also lists every truck already on the move; a load planned for a later day waits for that day.
      if (input.day !== input.today) return false;
      const laterDay = (key: string) => key > input.today;
      return !(laterDay(dayKey(s.eta)) && (!s.appointment || laterDay(s.appointment.day)));
    })
    .sort((a, b) => a.eta.getTime() - b.eta.getTime());

  // --- Yard: physical state, meaningful for today only.
  const isToday = input.day === input.today;
  const truck = (s: ShipmentContext, extra: Partial<YardTruck> = {}): YardTruck => ({
    shipmentId: s.shipment_id,
    driverName: nameOf(s),
    priority: s.priority,
    load: LOAD(s),
    since: null,
    dock: s.appointment?.dock_code ?? null,
    start: s.appointment?.start ?? null,
    end: s.appointment?.end ?? null,
    overdue: false,
    ...extra,
  });
  const waiting = isToday
    ? input.shipments
        .filter(
          (s) => s.checkin?.gate_in_ts && !s.checkin.dock_in_ts && !s.checkin.gate_out_ts && s.status !== "COMPLETED",
        )
        .sort((a, b) => new Date(a.checkin!.gate_in_ts!).getTime() - new Date(b.checkin!.gate_in_ts!).getTime())
        .map((s) =>
          truck(s, {
            since: new Date(s.checkin!.gate_in_ts!),
            overdue: !!s.appointment && s.appointment.start < input.now,
          }),
        )
    : [];
  const unloading = isToday
    ? docks
        .flatMap((d) =>
          d.unloading.map((u) => {
            const s = shipmentById.get(u.shipmentId);
            return s
              ? truck(s, {
                  dock: d.code,
                  start: u.start,
                  end: addMinutes(u.start, s.unload_min),
                  since: u.start,
                  overdue: addMinutes(u.start, s.unload_min) < input.now,
                })
              : null;
          }),
        )
        .filter((t): t is YardTruck => !!t)
    : [];
  const horizon = addMinutes(input.now, 180);
  const arriving = isToday
    ? input.shipments
        .filter((s) => stageOf(s.status) === "ON_THE_WAY" && s.effective_eta <= horizon)
        .sort((a, b) => a.effective_eta.getTime() - b.effective_eta.getTime())
        .map((s) => truck(s, { since: s.effective_eta }))
    : [];
  const dockStatus: DockStatus[] = docks.map((d) => {
    const blocked = d.outages.some((o) => o.start <= input.now && o.end > input.now);
    const current = d.unloading.find((u) => u.start <= input.now && u.end > input.now) ?? null;
    const next = d.blocks.find((b) => b.start > input.now) ?? null;
    return {
      code: d.code,
      type: d.type,
      state: blocked ? "BLOCKED" : current ? "UNLOADING" : "FREE",
      current: current?.shipmentId ?? null,
      next: next ? { shipmentId: next.shipmentId, start: next.start } : null,
    };
  });

  // --- Timeline window from the slot pattern (whole hours), defaulting to 06–22.
  const allSlots = docks.flatMap((d) => d.slots);
  const hours = allSlots.length
    ? {
        start: Math.floor(Math.min(...allSlots.map((s) => istHour(s.start)))),
        end: Math.ceil(Math.max(...allSlots.map((s) => istHour(s.end) || 24))),
      }
    : { start: 6, end: 22 };

  const blocks = docks.flatMap((d) => d.blocks);
  return {
    source: input.source,
    facility: input.facility,
    facilities: input.facilities,
    day: input.day,
    today: input.today,
    isToday,
    now: input.now,
    hours,
    docks,
    shipments,
    yard: { waiting, unloading, arriving, docks: dockStatus },
    summary: {
      booked: blocks.filter((b) => b.kind === "BOOKED").length,
      held: blocks.filter((b) => b.kind === "HELD").length,
      proposed: blocks.filter((b) => b.kind === "PROPOSED").length,
      changed: shipments.filter((s) => s.changed).length,
      atRisk: shipments.filter((s) => s.risk === "LATE" || s.risk === "AT_RISK").length,
      noSlot: shipments.filter((s) => s.risk === "NO_SLOT").length,
    },
  };
}
