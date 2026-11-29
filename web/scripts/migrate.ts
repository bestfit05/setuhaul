/**
 * Apply versioned SQL migrations (db/migrations/*.sql) once each, then better-auth's own tables.
 * Safe to re-run. Never resets or seeds data.
 *   npm run db:migrate
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getPool } from "../src/lib/db";

async function main() {
  const pool = getPool();
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const dir = path.join(process.cwd(), "db", "migrations");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const done = await pool.query("SELECT 1 FROM schema_migrations WHERE version = $1", [file]);
    if (done.rowCount) continue;
    const sql = readFileSync(path.join(dir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations(version) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`applied ${file}`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw new Error(`${file} failed: ${(e as Error).message}`);
    } finally {
      client.release();
    }
  }
  const { getMigrations } = await import("better-auth/db/migration");
  const { auth } = await import("../src/lib/auth");
  const { runMigrations } = await getMigrations(auth.options);
  await runMigrations();
  console.log("auth tables up to date");
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
