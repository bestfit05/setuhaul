import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { one, q } from "@/lib/db";
import { addDays, dayBounds, dayKey, projectDaySlots, searchInState } from "@/engine";
import { ensureSlotCalendar, loadSlotTemplates } from "@/domain/slot-calendar";
import { findNextDayOption, findOptions, proposeAlternative } from "@/domain/booking";
import { liveBoardInputs } from "@/features/operations/board-live";
import { buildBoard } from "@/features/operations/board";
import { resetDb } from "./helpers";

const JAIPUR = "FAC-JAI-01";
const TOMORROW = "2026-08-05";

describe("slot calendar (pure)", () => {
  it("projects a dock's daily pattern with deterministic ids", () => {
    const slots = projectDaySlots(
      { dock_id: "DOCK-JAI-D6", first_start: "08:00", last_end: "21:30", slot_minutes: 90 },
      TOMORROW,
    );
    expect(slots).toHaveLength(9);
    expect(slots[0].slot_id).toBe("SLT-DOCK-JAI-D6-20260805-0800");
    expect(dayKey(slots[0].start)).toBe(TOMORROW);
    expect(addDays("2026-08-31", 1)).toBe("2026-09-01");
  });
});

describe("slot calendar (live database)", () => {
  beforeEach(resetDb);

  it("materialises any future day once, from templates stored at seed import", async () => {
    expect((await loadSlotTemplates(JAIPUR)).length).toBe(6);
    expect(await ensureSlotCalendar(JAIPUR, [TOMORROW])).toBe(14 * 5 + 9);
    expect(await ensureSlotCalendar(JAIPUR, [TOMORROW])).toBe(0); // idempotent
    // The supplied snapshot day is never altered.
    expect(await ensureSlotCalendar(JAIPUR, ["2026-08-04"])).toBe(0);
    const { start, end } = dayBounds(TOMORROW);
    const count = await one<{ n: number }>(
      `SELECT count(*)::int n FROM appointment_slots WHERE facility_id = $1 AND slot_start_ts >= $2 AND slot_start_ts < $3`,
      [JAIPUR, start, end],
    );
    expect(count?.n).toBe(79);
  });

  it("still works when no template was stored (derived from existing slots)", async () => {
    await q(`DELETE FROM dock_slot_templates`);
    expect((await loadSlotTemplates(JAIPUR)).map((t) => t.slot_minutes).sort()).toEqual([60, 60, 60, 60, 60, 90]);
  });

  it("driver search stays on the same day; the next-day option is found for the coordinator and can be proposed", async () => {
    // SHP1015 reefer arriving 18:30: D5 is in maintenance 18:00–22:00, so nothing is safe today.
    const today = await findOptions("SHP1015");
    expect(today.options).toEqual([]);
    const next = await findNextDayOption("SHP1015");
    expect(next?.dock_code).toBe("D5");
    expect(dayKey(new Date(next!.start))).toBe(TOMORROW);

    const proposed = await proposeAlternative({ shipmentId: "SHP1015", slotId: next!.slot_id, actor: "test-planner" });
    expect(proposed.status).toBe("PROPOSED_TO_DRIVER");

    // Tomorrow's live planner now shows the offered slot.
    const board = buildBoard(
      await liveBoardInputs({
        facilityId: JAIPUR,
        facilities: [{ id: JAIPUR, name: "Jaipur" }],
        day: TOMORROW,
        canWrite: true,
      }),
    );
    expect(board.isToday).toBe(false);
    expect(board.docks.find((d) => d.code === "D5")?.blocks[0]).toMatchObject({
      shipmentId: "SHP1015",
      kind: "PROPOSED",
    });
  });

  it("the engine never offers a slot past the horizon it is given", () => {
    const state = {
      facility: { facility_id: JAIPUR, open_time: "06:00", close_time: "22:00" },
      rules: {},
      docks: new Map([
        [
          "D",
          {
            dock_id: "D",
            facility_id: JAIPUR,
            dock_code: "D1",
            dock_type: "STANDARD",
            supports_refrigerated: false,
            max_vehicle_weight_kg: 40000,
            dock_status: "ACTIVE",
          },
        ],
      ]),
      slotsByDock: new Map([
        [
          "D",
          [
            ...projectDaySlots(
              { dock_id: "D", first_start: "08:00", last_end: "10:00", slot_minutes: 60 },
              "2026-08-04",
            ),
            ...projectDaySlots({ dock_id: "D", first_start: "08:00", last_end: "10:00", slot_minutes: 60 }, TOMORROW),
          ],
        ],
      ]),
      outages: new Map(),
      reservations: new Map(),
      occupancy: new Map(),
    };
    const shipment = {
      shipment_id: "X",
      facility_id: JAIPUR,
      required_dock_type: "STANDARD",
      temperature_control: false,
      weight_kg: 1000,
      unload_min: 45,
      effective_eta: new Date("2026-08-04T07:00:00+05:30"),
      eta_confidence: "HIGH",
      checkin: null,
    } as never;
    const now = new Date("2026-08-04T07:00:00+05:30");
    const sameDay = searchInState(
      state,
      shipment,
      now,
      { HIGH: 30 },
      { notAfter: dayBounds("2026-08-04").end, limit: 10 },
    );
    expect(sameDay.options.every((o) => dayKey(new Date(o.start)) === "2026-08-04")).toBe(true);
    const unlimited = searchInState(state, shipment, now, { HIGH: 30 }, { limit: 10 });
    expect(unlimited.options.some((o) => dayKey(new Date(o.start)) === TOMORROW)).toBe(true);
  });
});

describe("driver ETA reported through the assistant", () => {
  beforeEach(resetDb);

  it("becomes the latest ETA even when a supplied row is stamped later than the demo clock", async () => {
    const { handleInbound } = await import("@/channels/conversation");
    const { loadShipment } = await import("@/domain/shipment");
    process.env.AGENT_DISABLED = "true";
    try {
      await handleInbound({
        channel: "SIMULATOR",
        externalSender: "sim-DRV015",
        text: "I will reach at 20:30 tonight",
        providerMessageId: crypto.randomUUID(),
        providerTs: new Date(),
        correlationId: "test",
      });
    } finally {
      delete process.env.AGENT_DISABLED;
    }
    const s = await loadShipment("SHP1015");
    expect(s?.effective_eta.toISOString()).toBe(new Date("2026-08-04T20:30:00+05:30").toISOString());
  });
});
