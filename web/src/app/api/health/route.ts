import { one } from "@/lib/db";
import { modelConfig, modelGate } from "@/agent/model";
import { whatsappChannelReady, whatsappTransport } from "@/channels/transport";

export const dynamic = "force-dynamic";

/** Liveness and configuration status. Never returns secret values or identifiers. */
export async function GET() {
  const started = Date.now();
  let db: "ok" | "error" = "ok";
  let migrations: string | null = null;
  try {
    migrations = (await one<{ v: string }>(`SELECT max(version) v FROM schema_migrations`))?.v ?? null;
  } catch {
    db = "error";
  }
  const gate =
    db === "ok"
      ? await modelGate().catch(() => ({ allowed: false, reason: "UNKNOWN" }))
      : { allowed: false, reason: "DB" };
  const wa = { transport: whatsappTransport(), ...whatsappChannelReady() };
  const body = {
    status: db === "ok" ? "ok" : "degraded",
    database: db,
    migrations,
    agent: { provider: modelConfig().provider, active: gate.allowed, reason: "reason" in gate ? gate.reason : null },
    whatsapp: wa,
    latency_ms: Date.now() - started,
  };
  return Response.json(body, { status: db === "ok" ? 200 : 503 });
}
