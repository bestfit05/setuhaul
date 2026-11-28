import { one, q, type Db } from "@/lib/db";

/**
 * Operational policy defaults (decision register). Stored in app_settings; editable by administrators.
 * Clocks:
 *   - demo clock: operational time in the 4 Aug 2026 snapshot (ETAs, slots, "is this slot in the past").
 *   - real clock: auth sessions, request/hold expiry, WhatsApp 24h window, retries, rate limits, usage periods.
 */
export const DEFAULT_SETTINGS = {
  demo_clock: { mode: "frozen", demo_anchor: "2026-08-04T09:40:00+05:30", real_anchor: null as string | null },
  booking_policy: {
    request_ttl_min: 30,          // real minutes a pending request holds capacity awaiting planner approval
    proposal_ttl_min: 30,         // real minutes a planner-proposed alternative waits for driver consent
    auto_confirm: false,          // MVP: a planner must approve every replacement
    eta_buffer_min: { HIGH: 30, MEDIUM: 45, LOW: 60 },
    max_options: 3,
  },
  cost_controls: {
    zero_cost_mode: true,         // block billable operations instead of pretending they succeeded
    daily_model_calls: 150,
    monthly_model_budget_usd: 4.5, // stays under Vercel AI Gateway's $5 monthly free credit
    daily_whatsapp_sends: 200,
    allow_template_sends: false,  // templates outside the service window may be billable
  },
  language: { default: "en", supported: ["en", "hi", "hinglish"] },
};

export type Settings = typeof DEFAULT_SETTINGS;

export async function getSetting<K extends keyof Settings>(key: K, db?: Db): Promise<Settings[K]> {
  const row = await one<{ value: Settings[K] }>("SELECT value FROM app_settings WHERE key = $1", [key], db);
  return { ...DEFAULT_SETTINGS[key], ...(row?.value ?? {}) } as Settings[K];
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K], actor: string, db?: Db) {
  await q(
    `INSERT INTO app_settings(key, value, updated_by) VALUES ($1,$2,$3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [key, JSON.stringify(value), actor],
    db,
  );
}
