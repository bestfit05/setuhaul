import { beforeAll, describe, expect, it } from "vitest";
import { findOptions } from "@/domain/booking";
import { resolveTime } from "@/domain/clock";
import { resetDb } from "./helpers";

const ref = new Date("2026-08-04T09:40:00+05:30");
const docks = (r: { options: { dock_code: string }[] }) => new Set(r.options.map((o) => o.dock_code));

describe("feasibility against seeded fixtures", () => {
  beforeAll(resetDb);

  it("SHP1010 reefer load only gets reefer dock D5", async () => {
    const r = await findOptions("SHP1010");
    expect(r.options.length).toBeGreaterThan(0);
    expect(docks(r)).toEqual(new Set(["D5"]));
  });

  it("SHP1016 heavy 31t load only gets heavy dock D6", async () => {
    expect(docks(await findOptions("SHP1016"))).toEqual(new Set(["D6"]));
  });

  it("SHP1015 reefer at 18:30 has no feasible slot (D5 maintenance 18:00-22:00)", async () => {
    const r = await findOptions("SHP1015");
    expect(r.options).toEqual([]);
    expect(r.why_others_failed.join(" ")).toMatch(/maintenance|not open/);
  });

  it("SHP1009 75-min unload uses two consecutive 60-min slots, never just one", async () => {
    const r = await findOptions("SHP1009");
    expect(r.options.length).toBeGreaterThan(0);
    for (const o of r.options) {
      expect(o.slot_ids.length).toBe(2);
      expect(new Date(o.end).getTime() - new Date(o.start).getTime()).toBe(75 * 60_000);
    }
  });

  it("SHP1006 options start after ETA 11:20 + 30 min buffer and on standard docks", async () => {
    const r = await findOptions("SHP1006");
    expect(r.options.every((o) => new Date(o.start) >= resolveTime("11:50", ref))).toBe(true);
    expect([...docks(r)].every((d) => ["D1", "D2", "D3", "D4"].includes(d))).toBe(true);
  });

  it("D3 is excluded during its breakdown (DEVT001 09:15-13:00)", async () => {
    const r = await findOptions("SHP1006", { limit: 50 });
    expect(r.options.some((o) => o.dock_code === "D3" && new Date(o.start) < resolveTime("13:00", ref))).toBe(false);
  });

  it("driver latest-finish constraint is respected", async () => {
    const r = await findOptions("SHP1006", { latestFinish: resolveTime("13:00", ref), limit: 50 });
    expect(r.options.every((o) => new Date(o.end) <= resolveTime("13:00", ref))).toBe(true);
  });

  it("no new start after 21:00 (RULE005)", async () => {
    const r = await findOptions("SHP1006", { driverEarliest: resolveTime("21:01", ref) });
    expect(r.options).toEqual([]);
  });

  it("SHP1019 cancelled shipment gets nothing", async () => {
    const r = await findOptions("SHP1019");
    expect(r.closed).toBe("CANCELLED");
  });

  it("D2 is still physically occupied by SHP1002 (unload overrun), so nothing starts on D2 at 09:40", async () => {
    const r = await findOptions("SHP1004", { limit: 50 });
    expect(r.options.some((o) => o.dock_code === "D2" && new Date(o.start) < resolveTime("10:00", ref))).toBe(false);
  });

  it("APT1008 cancellation frees D2 10:00 for SHP1004 waiting in the yard", async () => {
    const r = await findOptions("SHP1004", { limit: 50 });
    expect(r.options.some((o) => o.dock_code === "D2" && o.label.startsWith("D2 10:00"))).toBe(true);
  });
});
