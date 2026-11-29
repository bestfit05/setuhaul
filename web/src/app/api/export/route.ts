import { q } from "@/lib/db";
import { currentStaff } from "@/lib/staff";

export const dynamic = "force-dynamic";

const TABLES = [
  "shipments",
  "appointments",
  "booking_requests",
  "reservations",
  "eta_updates",
  "driver_exceptions",
  "escalation_cases",
  "chat_threads",
  "chat_messages",
  "outbound_messages",
  "audit_events",
  "app_settings",
];

/** Admin-only JSON export of operational data (no auth tables, no secrets). */
export async function GET() {
  const s = await currentStaff();
  if (!s || s.role !== "ADMIN") return new Response("Forbidden", { status: 403 });
  const out: Record<string, unknown[]> = {};
  for (const t of TABLES) out[t] = await q(`SELECT * FROM ${t}`);
  return new Response(JSON.stringify({ exported_at: new Date().toISOString(), tables: out }, null, 1), {
    headers: {
      "content-type": "application/json",
      "content-disposition": `attachment; filename="setuhaul-export-${Date.now()}.json"`,
    },
  });
}
