import { Pool, type PoolClient, type QueryResultRow } from "pg";

declare global {
  var __setuhaulPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__setuhaulPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    globalThis.__setuhaulPool = new Pool({
      connectionString,
      max: Number(process.env.DB_POOL_MAX ?? 5),
      idleTimeoutMillis: 10_000,
      ssl: /sslmode=require|neon\.tech/.test(connectionString) ? { rejectUnauthorized: true } : undefined,
    });
  }
  return globalThis.__setuhaulPool;
}

export type Db = Pick<PoolClient, "query">;

export async function q<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  db: Db = getPool(),
) {
  const res = await db.query<T>(sql, params);
  return res.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  db: Db = getPool(),
) {
  const rows = await q<T>(sql, params, db);
  return rows[0] ?? null;
}

/**
 * Run fn inside one transaction on one connection. Callers that read-check-write shared capacity must also
 * take the dock advisory lock (lockDocks) so concurrent writers on the same dock are serialised.
 */
export async function withTx<T>(fn: (tx: PoolClient) => Promise<T>, pool: Pool = getPool()): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Transaction-scoped advisory locks per dock, always taken in sorted order to avoid deadlocks. */
export async function lockDocks(tx: Db, dockIds: string[]) {
  for (const id of [...new Set(dockIds)].sort()) {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('dock:' || $1))", [id]);
  }
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
}
