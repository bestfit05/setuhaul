import { execSync } from "node:child_process";
import { Pool } from "pg";
import { getPool, one } from "@/lib/db";
import { setDemoClock } from "@/domain/clock";

/** Restore the isolated test database to the supplied snapshot. */
export async function resetDb() {
  execSync("npx tsx scripts/import-seed.ts --reset", { env: { ...process.env }, stdio: "pipe" });
  await setDemoClock("2026-08-04T09:40:00+05:30", "frozen", "test");
}

export function separatePool() {
  return new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
}

export async function slotAt(dockCode: string, hhmm: string, facility = "FAC-JAI-01") {
  const r = await one<{ slot_id: string }>(
    `SELECT sl.slot_id FROM appointment_slots sl JOIN docks d ON d.dock_id = sl.dock_id
      WHERE d.facility_id = $1 AND d.dock_code = $2 AND sl.slot_start_ts = $3::timestamptz`,
    [facility, dockCode, `2026-08-04T${hhmm}:00+05:30`],
  );
  if (!r) throw new Error(`no slot ${dockCode} ${hhmm}`);
  return r.slot_id;
}

export const pool = () => getPool();
