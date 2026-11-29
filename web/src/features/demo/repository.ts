/** Persistence boundary: only demo_sessions and the shared model usage counters are writable. */
import { one, withTx } from "@/lib/db";
import { createDemoState, DemoError, upgradeDemoState, type DemoState } from "./state";

export interface DemoRecord {
  state: DemoState;
  revision: number;
}

export async function readDemo(sessionId: string): Promise<DemoRecord | null> {
  const record = await one<DemoRecord>(
    "SELECT state,revision FROM demo_sessions WHERE session_id=$1 AND expires_at>now()",
    [sessionId],
  );
  if (record) upgradeDemoState(record.state);
  return record;
}

export async function createDemo(scenarioId: string): Promise<DemoRecord> {
  return withTx(async (tx) => {
    // Serialize creation limits, including requests that intentionally discard their cookies.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('public-demo-creation'))");
    await tx.query("DELETE FROM demo_sessions WHERE expires_at<=now()");
    const count = await one<{ count: string }>(
      "SELECT count(*) FROM demo_sessions WHERE created_at>now()-interval '1 hour'",
      [],
      tx,
    );
    if (Number(count?.count) >= 200) throw new DemoError("The public demo is busy. Please try again later.", 429);
    const state = createDemoState(crypto.randomUUID(), scenarioId);
    await tx.query("INSERT INTO demo_sessions(session_id,state) VALUES ($1,$2::jsonb)", [
      state.sessionId,
      JSON.stringify(state),
    ]);
    return { state, revision: 0 };
  });
}

/** Row lock plus revision guards prevent two tabs from overwriting a planner decision.
 * Interpretation happens BEFORE this transaction; no database connection is held during AI calls.
 */
export async function mutateDemo(
  sessionId: string,
  revision: number,
  commandId: string,
  apply: (state: DemoState) => DemoState,
): Promise<DemoState> {
  return withTx(async (tx) => {
    const record = await one<DemoRecord>(
      "SELECT state,revision FROM demo_sessions WHERE session_id=$1 AND expires_at>now() FOR UPDATE",
      [sessionId],
      tx,
    );
    if (!record) throw new DemoError("This demo session expired. Refresh to start another.", 410);
    upgradeDemoState(record.state);
    if (record.state.seenCommands.includes(commandId)) return record.state;
    if (record.revision !== revision)
      throw new DemoError("The demo changed in another tab. Refresh and try again.", 409);
    if (record.revision >= 150) throw new DemoError("This session reached its demo action limit.", 429);
    const state = apply(record.state);
    state.seenCommands = [...record.state.seenCommands, commandId].slice(-160);
    await tx.query(
      "UPDATE demo_sessions SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE session_id=$1",
      [sessionId, JSON.stringify(state)],
    );
    return state;
  });
}
