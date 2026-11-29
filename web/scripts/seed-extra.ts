/**
 * Optional extra demo data: a booked plan for the two days after the supplied snapshot (5 and 6 Aug 2026), so the
 * multi-day Dock planner, Shipments and Yard boards have something to show beyond the reference day.
 *
 *   npm run db:seed:extra          # after `npm run db:seed`; safe to run twice (skips if already present)
 *
 * Rules it follows, so the data is as trustworthy as the snapshot:
 *  - Only the package's own tables and columns, with the package's codes (statuses, dock types, priorities).
 *  - Reuses the snapshot's carriers, drivers and vehicles, keeping each driver with the vehicle and carrier they
 *    drive in the snapshot. Nothing in the supplied 4 Aug data is changed.
 *  - Every booking is feasible: right dock type, weight within the dock limit, the unload fits inside the slot,
 *    inside opening hours. Each gets a true-interval reservation, so the overlap constraint guards it too.
 *  - Clearly marked: ids start at SHP2501 / APT2501 / ETA2501, notes say "extra demo data".
 */
import { getPool, type Db } from "../src/lib/db";
import { ensureSlotCalendar } from "../src/domain/slot-calendar";
import { at, slotId } from "../src/engine/calendar";

type Profile = "STANDARD" | "REEFER" | "HEAVY";
interface PlanRow {
  facility: "FAC-JAI-01" | "FAC-GGN-01";
  dock: string;
  time: string;
  profile: Profile;
  priority: "LOW" | "NORMAL" | "HIGH" | "CRITICAL";
  weightKg: number;
  pallets: number;
  unloadMin: number;
  origin: [name: string, city: string];
  customer: string;
  category: string;
}

const JAI = "FAC-JAI-01";
const GGN = "FAC-GGN-01";

/** One day's plan. Unload times always fit the slot (60 min, or 90 on the heavy dock). */
const DAY_PLAN: PlanRow[] = [
  {
    facility: JAI,
    dock: "DOCK-JAI-D1",
    time: "08:00",
    profile: "STANDARD",
    priority: "NORMAL",
    weightKg: 12500,
    pallets: 22,
    unloadMin: 50,
    origin: ["Neemrana Auto Components", "Neemrana"],
    customer: "RajRetail Distribution",
    category: "Auto components",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D2",
    time: "09:00",
    profile: "STANDARD",
    priority: "HIGH",
    weightKg: 18500,
    pallets: 28,
    unloadMin: 55,
    origin: ["Manesar Consumer Goods Plant", "Manesar"],
    customer: "RajRetail Distribution",
    category: "FMCG",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D3",
    time: "10:00",
    profile: "STANDARD",
    priority: "LOW",
    weightKg: 7200,
    pallets: 14,
    unloadMin: 40,
    origin: ["Bhiwadi Packaging Works", "Bhiwadi"],
    customer: "SetuHaul Jaipur DC",
    category: "Packaging material",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D4",
    time: "11:00",
    profile: "STANDARD",
    priority: "NORMAL",
    weightKg: 13800,
    pallets: 20,
    unloadMin: 50,
    origin: ["Kota Engineering Supplies", "Kota"],
    customer: "IndustrialHub Jaipur",
    category: "Machine parts",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D5",
    time: "12:00",
    profile: "REEFER",
    priority: "HIGH",
    weightKg: 15500,
    pallets: 24,
    unloadMin: 55,
    origin: ["Ludhiana Dairy Cooperative", "Ludhiana"],
    customer: "FreshMart Jaipur",
    category: "Dairy (chilled)",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D6",
    time: "09:30",
    profile: "HEAVY",
    priority: "NORMAL",
    weightKg: 29000,
    pallets: 18,
    unloadMin: 80,
    origin: ["Pithampur Steel Fabricators", "Pithampur"],
    customer: "IndustrialHub Jaipur",
    category: "Steel coils",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D1",
    time: "14:00",
    profile: "STANDARD",
    priority: "CRITICAL",
    weightKg: 16000,
    pallets: 26,
    unloadMin: 55,
    origin: ["Sonipat Pharma Logistics Park", "Sonipat"],
    customer: "MediCare Rajasthan",
    category: "Pharmaceuticals",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D2",
    time: "15:00",
    profile: "STANDARD",
    priority: "NORMAL",
    weightKg: 19500,
    pallets: 30,
    unloadMin: 60,
    origin: ["Ahmedabad Textile Hub", "Ahmedabad"],
    customer: "RajRetail Distribution",
    category: "Apparel",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D4",
    time: "16:00",
    profile: "STANDARD",
    priority: "HIGH",
    weightKg: 14200,
    pallets: 21,
    unloadMin: 45,
    origin: ["Alwar Electronics Assembly", "Alwar"],
    customer: "TechKart Jaipur",
    category: "Consumer electronics",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D5",
    time: "18:00",
    profile: "REEFER",
    priority: "NORMAL",
    weightKg: 14800,
    pallets: 22,
    unloadMin: 50,
    origin: ["Nashik Agro Cold Store", "Nashik"],
    customer: "FreshMart Jaipur",
    category: "Fresh produce (chilled)",
  },
  {
    facility: JAI,
    dock: "DOCK-JAI-D6",
    time: "14:00",
    profile: "HEAVY",
    priority: "HIGH",
    weightKg: 31000,
    pallets: 16,
    unloadMin: 85,
    origin: ["Bhilwara Cement Works", "Bhilwara"],
    customer: "BuildRight Rajasthan",
    category: "Construction material",
  },
  {
    facility: GGN,
    dock: "DOCK-GGN-D1",
    time: "10:00",
    profile: "STANDARD",
    priority: "NORMAL",
    weightKg: 11800,
    pallets: 20,
    unloadMin: 45,
    origin: ["Rewari Home Appliances", "Rewari"],
    customer: "NCR Retail Hub",
    category: "Home appliances",
  },
  {
    facility: GGN,
    dock: "DOCK-GGN-D2",
    time: "13:00",
    profile: "STANDARD",
    priority: "HIGH",
    weightKg: 8400,
    pallets: 15,
    unloadMin: 40,
    origin: ["Panipat Home Textiles", "Panipat"],
    customer: "NCR Retail Hub",
    category: "Home textiles",
  },
];

/** Days added after the snapshot day. Day 1 is "assigned" (trucks allocated), day 2 still "planned". */
export const EXTRA_DAYS = [
  { key: "2026-08-05", status: "ASSIGNED", stamp: "05" },
  { key: "2026-08-06", status: "PLANNED", stamp: "06" },
] as const;

export const EXTRA_FIRST_ID = 2501;

interface Crew {
  carrier_id: string;
  driver_id: string;
  vehicle_id: string;
  refrigeration_capable: boolean;
  capacity_kg: number;
  vehicle_type_code: string;
}

/** Driver + vehicle pairs exactly as they appear in the snapshot's shipments. */
async function loadCrews(db: Db): Promise<Crew[]> {
  const { rows } = await db.query<Crew>(
    `SELECT DISTINCT ON (s.vehicle_id) s.carrier_id, s.driver_id, s.vehicle_id, v.refrigeration_capable, v.capacity_kg,
            v.vehicle_type_code
       FROM shipments s JOIN vehicles v ON v.vehicle_id = s.vehicle_id
      WHERE s.shipment_id LIKE 'SHP1%'
      ORDER BY s.vehicle_id, s.shipment_id`,
  );
  return rows.sort((a, b) => a.capacity_kg - b.capacity_kg);
}

/** Smallest vehicle that fits, so big trucks stay free for big loads; one load per driver per day. */
function pickCrew(crews: Crew[], used: Set<string>, row: PlanRow): Crew {
  const fits = (c: Crew) =>
    !used.has(c.vehicle_id) &&
    !used.has(c.driver_id) &&
    c.capacity_kg >= row.weightKg &&
    (row.profile === "REEFER" ? c.refrigeration_capable : !c.refrigeration_capable) &&
    (row.profile === "HEAVY") === c.vehicle_type_code.startsWith("HEAVY");
  const crew = crews.find(fits);
  if (!crew) throw new Error(`no vehicle in the snapshot fits ${row.profile} ${row.weightKg} kg`);
  used.add(crew.vehicle_id);
  used.add(crew.driver_id);
  return crew;
}

/** Inserts the extra plan. Returns the number of shipments added (0 when it was already present). */
export async function seedExtra(db: Db): Promise<number> {
  const exists = await db.query(`SELECT 1 FROM shipments WHERE shipment_id = $1`, [`SHP${EXTRA_FIRST_ID}`]);
  if (exists.rowCount) return 0;

  const crews = await loadCrews(db);
  let n = EXTRA_FIRST_ID;
  for (const day of EXTRA_DAYS) {
    await ensureSlotCalendar(JAI, [day.key], db);
    await ensureSlotCalendar(GGN, [day.key], db);
    // Hard-to-place loads (reefer, heavy) pick their trucks first; then each row is inserted in plan order.
    const used = new Set<string>();
    const crewFor = new Map<PlanRow, Crew>();
    for (const row of [...DAY_PLAN].sort(
      (x, y) => Number(x.profile === "STANDARD") - Number(y.profile === "STANDARD"),
    )) {
      crewFor.set(row, pickCrew(crews, used, row));
    }
    const created = at("2026-08-03", "12:00");
    for (const row of DAY_PLAN) {
      const crew = crewFor.get(row)!;
      const start = at(day.key, row.time);
      // Planned arrival leaves the MEDIUM-confidence gate buffer (45 min) plus 15 min of slack before the slot.
      const eta = new Date(start.getTime() - 60 * 60_000);
      const departure = new Date(eta.getTime() - 4 * 3_600_000);
      const id = String(n++);
      const shipment = `SHP${id}`;
      const appointment = `APT${id}`;
      const slot = slotId(row.dock, start);
      const required = row.profile === "STANDARD" ? "STANDARD" : row.profile;

      await db.query(
        `INSERT INTO shipments (shipment_id, order_reference, carrier_id, driver_id, vehicle_id, origin_name, origin_city,
           destination_facility_id, customer_name, product_category, load_weight_kg, pallet_count, required_dock_type,
           temperature_control_required, priority_code, planned_departure_ts, actual_departure_ts, original_eta_ts,
           latest_eta_ts, expected_unload_min, current_status, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NULL,$17,$17,$18,$19,$20,$20)`,
        [
          shipment,
          `ORD-2608${day.stamp}-${id.slice(-2)}`,
          crew.carrier_id,
          crew.driver_id,
          crew.vehicle_id,
          row.origin[0],
          row.origin[1],
          row.facility,
          row.customer,
          row.category,
          row.weightKg,
          row.pallets,
          required,
          row.profile === "REEFER",
          row.priority,
          departure,
          eta,
          row.unloadMin,
          day.status,
          created,
        ],
      );
      await db.query(
        `INSERT INTO eta_updates (eta_update_id, shipment_id, source_type, reported_by_driver_id, declared_eta_ts,
           confidence_code, delay_reason_code, note, created_at)
         VALUES ($1,$2,'ORIGINAL_PLAN',NULL,$3,'MEDIUM',NULL,'Planned arrival (extra demo data).',$4)`,
        [`ETA${id}`, shipment, eta, created],
      );
      const booked = await db.query(
        `INSERT INTO appointments (appointment_id, shipment_id, slot_id, appointment_status, booking_source, is_current,
           booked_at, confirmed_at, cancelled_at, cancellation_reason, replaced_appointment_id,
           warehouse_confirmation_ref, updated_at)
         SELECT $1, $2, sl.slot_id, 'CONFIRMED', 'PLANNER', TRUE, $3, $3, NULL, NULL, NULL, $4, $3
           FROM appointment_slots sl WHERE sl.slot_id = $5 AND sl.slot_status = 'OPEN'`,
        [appointment, shipment, new Date(created.getTime() + 5 * 60_000), `WH-X-${id}`, slot],
      );
      if (!booked.rowCount) throw new Error(`slot ${slot} is missing or not open`);
      // True service interval (slot start + unload), so the exclusion constraint checks these bookings too.
      await db.query(
        `INSERT INTO reservations (reservation_id, dock_id, during, kind, status, shipment_id, appointment_id,
           legacy_interval, created_at)
         VALUES ($1, $2, tstzrange($3, $4, '[)'), 'BOOKING', 'ACTIVE', $5, $6, FALSE, $7)`,
        [
          `RSV-${appointment}`,
          row.dock,
          start,
          new Date(start.getTime() + row.unloadMin * 60_000),
          shipment,
          appointment,
          created,
        ],
      );
    }
  }
  await db.query(
    `INSERT INTO audit_events(actor, action, entity_type, reason, after_state) VALUES ('system','SEED_EXTRA','database',$1,$2)`,
    ["Added extra demo plan for 5–6 Aug", JSON.stringify({ shipments: n - EXTRA_FIRST_ID })],
  );
  return n - EXTRA_FIRST_ID;
}

async function main() {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const added = await seedExtra(client);
    await client.query("COMMIT");
    console.log(added ? `extra demo data added: ${added} shipments over 5–6 Aug` : "extra demo data already present");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("seed-extra.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
