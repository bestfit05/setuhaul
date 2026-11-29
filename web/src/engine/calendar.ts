/**
 * Slot calendar (pure). A dock's daily pattern — first start, last end, slot length — projects into concrete
 * slot windows for any date. Both the live database (domain/slot-calendar.ts) and the demo sandbox use this,
 * so "tomorrow" looks the same everywhere. All dates are Asia/Kolkata operational days ("YYYY-MM-DD").
 */
import type { SlotWindow } from "./contracts";

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export interface SlotTemplate {
  dock_id: string;
  first_start: string; // "08:00" or "08:00:00"
  last_end: string;
  slot_minutes: number;
}

/** Operational day key for an instant, e.g. 2026-08-04. */
export function dayKey(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function isDayKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

export function addDays(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Midnight-to-midnight bounds of an operational day. */
export function dayBounds(key: string): { start: Date; end: Date } {
  const start = new Date(`${key}T00:00:00+05:30`);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/** A wall-clock time on a given operational day, e.g. at("2026-08-05", "08:00"). */
export function at(key: string, time: string): Date {
  return new Date(`${key}T${time.slice(0, 5)}:00+05:30`);
}

/** Deterministic id, so the same day is never materialised twice: SLT-DOCK-JAI-D5-20260805-0800. */
export function slotId(dockId: string, start: Date): string {
  const local = new Date(start.getTime() + IST_OFFSET_MS).toISOString();
  return `SLT-${dockId}-${local.slice(0, 10).replaceAll("-", "")}-${local.slice(11, 16).replace(":", "")}`;
}

/** Concrete slots for one dock on one day. The last slot must end by `last_end`. */
export function projectDaySlots(template: SlotTemplate, key: string): SlotWindow[] {
  const slots: SlotWindow[] = [];
  const close = at(key, template.last_end);
  for (let start = at(key, template.first_start); ;) {
    const end = new Date(start.getTime() + template.slot_minutes * 60_000);
    if (end > close) break;
    slots.push({ slot_id: slotId(template.dock_id, start), start, end, status: "OPEN" });
    start = end;
  }
  return slots;
}

/** Derive a dock's template from the slots of a reference day (used by the sandbox snapshot). */
export function templateFromSlots(dockId: string, slots: readonly SlotWindow[]): SlotTemplate | null {
  if (!slots.length) return null;
  const sorted = [...slots].sort((a, b) => a.start.getTime() - b.start.getTime());
  const minutes = Math.min(...sorted.map((slot) => (slot.end.getTime() - slot.start.getTime()) / 60_000));
  const hhmm = (instant: Date) => new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
  return {
    dock_id: dockId,
    first_start: hhmm(sorted[0].start),
    last_end: hhmm(sorted.at(-1)!.end),
    slot_minutes: Math.round(minutes),
  };
}
