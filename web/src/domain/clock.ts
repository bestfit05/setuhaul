import { getSetting, setSetting } from "./settings";
import type { Db } from "@/lib/db";

const IST_OFFSET_MIN = 330;

/** Operational ("demo") time inside the historical snapshot. Frozen by default; can run forward from an anchor. */
export async function demoNow(db?: Db): Promise<Date> {
  const c = await getSetting("demo_clock", db);
  const anchor = new Date(c.demo_anchor);
  if (c.mode === "running" && c.real_anchor) {
    return new Date(anchor.getTime() + (Date.now() - new Date(c.real_anchor).getTime()));
  }
  return anchor;
}

export async function setDemoClock(iso: string, mode: "frozen" | "running", actor: string, db?: Db) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error("Invalid demo time");
  await setSetting(
    "demo_clock",
    { mode, demo_anchor: d.toISOString(), real_anchor: new Date().toISOString() },
    actor,
    db,
  );
}

/** Format an instant as IST wall-clock HH:MM. */
export function hhmm(d: Date | string | null | undefined): string {
  if (!d) return "";
  const t = new Date(d);
  const ist = new Date(t.getTime() + IST_OFFSET_MIN * 60_000);
  return ist.toISOString().slice(11, 16);
}

export function istDate(d: Date | string): string {
  const t = new Date(new Date(d).getTime() + IST_OFFSET_MIN * 60_000);
  return t.toISOString().slice(0, 10);
}

export function addMin(d: Date, minutes: number): Date {
  return new Date(d.getTime() + minutes * 60_000);
}

/**
 * Resolve a driver/agent supplied time against the demo day. Accepts "14:30", "2 pm", "2:15pm", "18.30",
 * or an ISO timestamp. Times are IST wall-clock on the demo date.
 */
export function resolveTime(value: string, reference: Date): Date {
  const v = value.trim().toLowerCase();
  if (v.includes("t") && !Number.isNaN(Date.parse(value))) return new Date(value);
  const m = v.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!m) throw new Error(`Unrecognised time "${value}". Use HH:MM (24h).`);
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ampm = m[3];
  if (ampm) {
    if (h === 12) h = 0;
    if (ampm.startsWith("p")) h += 12;
  }
  if (h > 23 || min > 59) throw new Error(`Time out of range "${value}"`);
  const day = istDate(reference);
  return new Date(`${day}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00+05:30`);
}
