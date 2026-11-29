/**
 * Import the supplied SQLite snapshot into PostgreSQL, in foreign-key order, then validate counts.
 * The source file is opened read-only and never modified.
 *
 *   npm run db:seed                 # empty database only
 *   npm run db:seed -- --reset      # wipe operational + app data first (refused when SETUHAUL_ENV=production
 *                                   #   unless --confirm-production is also passed)
 */
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { getPool } from "../src/lib/db";
import { DEFAULT_SETTINGS } from "../src/domain/settings";

const SOURCE = path.resolve(process.cwd(), "..", "SetuHaul_Data_Package", "setuhaul_freight_operations.db");

const ORDER = [
  "carriers",
  "drivers",
  "vehicle_types",
  "vehicles",
  "facilities",
  "docks",
  "facility_contacts",
  "facility_rules",
  "shipments",
  "eta_updates",
  "appointment_slots",
  "appointments",
  "dock_status_events",
  "facility_checkins",
  "chat_threads",
  "chat_messages",
  "driver_exceptions",
  "operational_messages",
];
const BOOL_COLS = new Set([
  "active_flag",
  "refrigerated_flag",
  "refrigeration_capable",
  "temperature_control_required",
  "supports_refrigerated",
  "is_current",
  "is_duplicate",
  "requires_human_review",
]);
// self-references inserted as NULL first, then patched
const SELF_REF: Record<string, [string, string]> = {
  appointments: ["replaced_appointment_id", "appointment_id"],
  operational_messages: ["reply_to_message_id", "operational_message_id"],
};
const APP_TABLES = [
  "audit_events",
  "usage_counters",
  "outbound_messages",
  "inbound_events",
  "escalation_cases",
  "reservations",
  "booking_requests",
  "interpretations",
  "conversation_state",
  "channel_identities",
  "app_settings",
];

async function main() {
  const args = new Set(process.argv.slice(2));
  const pool = getPool();
  const existing = await pool.query("SELECT COUNT(*)::int AS n FROM shipments");
  if (existing.rows[0].n > 0) {
    if (!args.has("--reset")) {
      console.error("Database already has data. Re-run with --reset to wipe and re-import (demo/dev only).");
      process.exit(2);
    }
    if (process.env.SETUHAUL_ENV === "production" && !args.has("--confirm-production")) {
      console.error("Refusing to reset a production database without --confirm-production.");
      process.exit(2);
    }
    await pool.query(`TRUNCATE ${[...APP_TABLES, ...[...ORDER].reverse()].join(", ")} CASCADE`);
    console.log("wiped existing operational and app data (auth users and staff roles kept)");
  }

  const src = new DatabaseSync(SOURCE, { readOnly: true });
  const client = await pool.connect();
  const counts: Record<string, number> = {};
  try {
    await client.query("BEGIN");
    for (const table of ORDER) {
      const rows = src.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
      counts[table] = rows.length;
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      const self = SELF_REF[table];
      for (const r of rows) {
        const values = cols.map((c) => {
          const v = r[c];
          if (self && c === self[0]) return null;
          if (BOOL_COLS.has(c) && v !== null) return Number(v) === 1;
          return v;
        });
        await client.query(
          `INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")})`,
          values,
        );
      }
      if (self) {
        for (const r of rows) {
          if (r[self[0]] != null) {
            await client.query(`UPDATE ${table} SET ${self[0]} = $1 WHERE ${self[1]} = $2`, [r[self[0]], r[self[1]]]);
          }
        }
      }
    }

    // Every seeded active appointment becomes a reservation over its slot window. Legacy intervals use the
    // slot window (not true unload time) so the import itself never violates the overlap constraint; the
    // data audit lists bookings whose unload time exceeds their slot.
    await client.query(`
      INSERT INTO reservations (reservation_id, dock_id, during, kind, status, shipment_id, appointment_id, legacy_interval, created_at)
      SELECT 'RSV-' || a.appointment_id, sl.dock_id, tstzrange(sl.slot_start_ts, sl.slot_end_ts, '[)'), 'BOOKING', 'ACTIVE',
             a.shipment_id, a.appointment_id, TRUE, a.booked_at
      FROM appointments a JOIN appointment_slots sl ON sl.slot_id = a.slot_id
      WHERE a.appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')`);

    // Simulator identities for every driver (clearly a demo channel). Real WhatsApp identities are enrolled
    // explicitly by an administrator; seed phone numbers are never messaged.
    await client.query(`
      INSERT INTO channel_identities (identity_id, driver_id, channel, external_id, environment, enrolled_by, opted_in_at)
      SELECT 'CID-SIM-' || driver_id, driver_id, 'SIMULATOR', 'sim-' || driver_id, 'TEST', 'seed', now() FROM drivers`);

    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await client.query(
        `INSERT INTO app_settings(key, value, updated_by) VALUES ($1, $2, 'seed')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = 'seed'`,
        [key, JSON.stringify(value)],
      );
    }
    // Slot calendar: each dock's daily pattern, derived from the snapshot's reference day (see migration 005).
    await client.query(
      `INSERT INTO dock_slot_templates (dock_id, first_start, last_end, slot_minutes)
       SELECT dock_id, min((slot_start_ts AT TIME ZONE 'Asia/Kolkata')::time), max((slot_end_ts AT TIME ZONE 'Asia/Kolkata')::time),
              round(min(extract(epoch FROM slot_end_ts - slot_start_ts)) / 60)::int
         FROM appointment_slots GROUP BY dock_id
       ON CONFLICT (dock_id) DO NOTHING`,
    );
    await client.query(
      `INSERT INTO audit_events(actor, action, entity_type, reason, after_state) VALUES ('system','SEED_IMPORT','database',$1,$2)`,
      ["Imported supplied snapshot", JSON.stringify(counts)],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }

  // Validate: every table count matches the source.
  let ok = true;
  for (const table of ORDER) {
    const pg = (await pool.query(`SELECT COUNT(*)::int AS n FROM ${table}`)).rows[0].n;
    const flag = pg === counts[table] ? "ok" : "MISMATCH";
    if (flag !== "ok") ok = false;
    console.log(
      `${table.padEnd(22)} source=${String(counts[table]).padStart(3)} postgres=${String(pg).padStart(3)} ${flag}`,
    );
  }
  const rsv = (await pool.query("SELECT COUNT(*)::int AS n FROM reservations")).rows[0].n;
  console.log(`reservations (legacy)  ${rsv}`);
  await pool.end();
  if (!ok) process.exit(1);
  console.log("seed import validated");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
