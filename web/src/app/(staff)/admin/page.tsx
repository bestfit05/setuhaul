import { one, q } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { demoNow, hhmm, istDate } from "@/domain/clock";
import { getSetting } from "@/domain/settings";
import { modelConfig, modelGate, monthSpendUsd } from "@/agent/model";
import { whatsappConfig } from "@/channels/whatsapp";
import { whatsappChannelReady, whatsappTransport } from "@/channels/transport";
import { twilioConfig } from "@/channels/twilio";
import { demoClockAction, disableIdentityAction, enrollDriverAction, runJobsAction, saveSettingsAction, saveStaffAction } from "@/app/actions";
import { Badge, Btn, Card, Flash, PageHeader, Table } from "@/components/ui";

export const dynamic = "force-dynamic";

const mask = (v: string) => (v ? `set (••••${v.slice(-4)})` : "not set");

export default async function Admin({ searchParams }: PageProps<"/admin">) {
  const sp = await searchParams;
  await requireStaff(["ADMIN"]);
  const [policy, cost, faults, now, gate] = await Promise.all([getSetting("booking_policy"), getSetting("cost_controls"),
    one(`SELECT value FROM app_settings WHERE key = 'fault_injection'`), demoNow(), modelGate()]);
  const staff = await q(`SELECT sr.*, u.email, ARRAY(SELECT facility_id FROM staff_facility_scopes s WHERE s.user_id = sr.user_id) AS facilities
                           FROM staff_roles sr JOIN "user" u ON u.id = sr.user_id ORDER BY sr.role, u.email`);
  const facilities = await q(`SELECT facility_id, facility_name FROM facilities ORDER BY facility_id`);
  const drivers = await q(`SELECT driver_id, driver_name FROM drivers ORDER BY driver_id`);
  const identities = await q(`SELECT ci.*, d.driver_name FROM channel_identities ci JOIN drivers d USING(driver_id) WHERE ci.channel = 'WHATSAPP' ORDER BY ci.created_at DESC`);
  const usage = await q(`SELECT counter_key, value FROM usage_counters WHERE period = CURRENT_DATE ORDER BY counter_key`);
  const failedIn = await q(`SELECT event_id, status, attempts, last_error, received_at FROM inbound_events WHERE status = 'FAILED' ORDER BY received_at DESC LIMIT 20`);
  const outboxStats = await q(`SELECT status, COUNT(*)::int n FROM outbound_messages GROUP BY status ORDER BY status`);
  const wa = whatsappConfig(), waReady = whatsappChannelReady(), transport = whatsappTransport(), tw = twilioConfig(), mc = modelConfig();
  const dbInfo = await one(`SELECT current_database() db, version() v`);
  const spend = await monthSpendUsd();
  return (
    <div className="space-y-4">
      <Flash params={sp} />
      <PageHeader title="Settings" description="Integrations, operating policy, cost limits, staff access and driver WhatsApp numbers." />

      <Card title="Integrations" subtitle="Status only. Secret values are never shown.">
        <Table head={["Integration", "Status", "Detail"]} rows={[
          ["Database", <Badge key="d" tone="green">connected</Badge>, `${dbInfo?.db} · ${String(dbInfo?.v).split(" ").slice(0, 2).join(" ")}`],
          ["AI agent", gate.allowed ? <Badge key="a" tone="green">active</Badge> : <Badge key="a" tone="amber">fallback only</Badge>,
            `provider ${mc.provider} · model ${mc.model} · credential ${mc.hasCredential ? "present" : "missing"}${gate.allowed ? "" : ` · blocked: ${gate.reason}`}`],
          ["WhatsApp inbound (webhook)", waReady.inbound ? <Badge key="w" tone="success">configured</Badge> : <Badge key="w" tone="danger">not configured</Badge>,
            transport === "twilio"
              ? `Twilio · auth token ${mask(tw.authToken)} · webhook ${tw.webhookUrl || "not set"}`
              : `Meta · verify token ${mask(wa.verifyToken)} · app secret ${mask(wa.appSecret)} · URL /api/whatsapp/webhook`],
          ["WhatsApp outbound", waReady.outbound ? <Badge key="o" tone="success">configured</Badge> : <Badge key="o" tone="danger">not configured</Badge>,
            transport === "twilio"
              ? `Twilio · account ${mask(tw.accountSid)} · sender ${tw.from}`
              : `Meta · env ${wa.env} · phone number id ${mask(wa.phoneNumberId)} · token ${mask(wa.accessToken)} · Graph ${wa.graphVersion}`],
          ["Outbox", "", outboxStats.map((o) => `${o.status}: ${o.n}`).join(" · ") || "empty"],
          ["Model spend this month (estimated)", spend + 0.3 >= cost.monthly_model_budget_usd ? <Badge key="b" tone="red">budget reached</Badge> : "",
            `$${spend.toFixed(3)} of $${cost.monthly_model_budget_usd.toFixed(2)} budget · the agent stops before the budget, then the guided fallback answers`],
          ["Usage today", "", usage.map((u) => `${u.counter_key}: ${u.value}`).join(" · ") || "none"],
        ]} />
        <form action={runJobsAction} className="mt-3"><input type="hidden" name="back" value="/admin" /><Btn tone="ghost">Run background jobs now</Btn></form>
      </Card>

      <Card title="Operational policy, cost controls and demo clock">
        <form action={saveSettingsAction} className="grid gap-3 text-sm md:grid-cols-3">
          <label>Request holds capacity for (real minutes)<input name="request_ttl_min" type="number" min={1} defaultValue={policy.request_ttl_min} className="mt-1 block w-24 rounded border px-2 py-1" /></label>
          <label>Planner proposal valid for (real minutes)<input name="proposal_ttl_min" type="number" min={1} defaultValue={policy.proposal_ttl_min} className="mt-1 block w-24 rounded border px-2 py-1" /></label>
          <p>Auto-confirm: <b>off</b> (MVP policy: every replacement needs planner approval)</p>
          <label className="flex items-center gap-2"><input type="checkbox" name="zero_cost_mode" defaultChecked={cost.zero_cost_mode} /> Zero-cost mode (blocks billable model calls unless MODEL_COST_ACKNOWLEDGED, and all template sends)</label>
          <label>Daily model-call cap<input name="daily_model_calls" type="number" defaultValue={cost.daily_model_calls} className="mt-1 block w-24 rounded border px-2 py-1" /></label>
          <label>Monthly model budget (USD)<input name="monthly_model_budget_usd" type="number" step="0.5" min={0} defaultValue={cost.monthly_model_budget_usd} className="mt-1 block w-24 rounded border px-2 py-1" /></label>
          <label>Daily WhatsApp send cap<input name="daily_whatsapp_sends" type="number" defaultValue={cost.daily_whatsapp_sends} className="mt-1 block w-24 rounded border px-2 py-1" /></label>
          <label className="flex items-center gap-2"><input type="checkbox" name="allow_template_sends" defaultChecked={cost.allow_template_sends} /> Allow template messages (may be billed by Meta)</label>
          <label>Fault injection: fail next N simulator sends<input name="fail_simulator_sends" type="number" min={0} defaultValue={faults?.value?.fail_simulator_sends ?? 0} className="mt-1 block w-24 rounded border px-2 py-1" /></label>
          <div className="md:col-span-3"><Btn>Save settings</Btn></div>
        </form>
        <form action={demoClockAction} className="mt-4 flex flex-wrap items-end gap-2 border-t pt-3 text-sm">
          <input type="hidden" name="back" value="/admin" />
          <span>Demo clock now <b>{istDate(now)} {hhmm(now)}</b></span>
          <label>Date <input name="date" type="date" defaultValue={istDate(now)} className="ml-1 rounded border px-1 py-1" /></label>
          <label>Time <input name="time" type="time" required defaultValue={hhmm(now)} className="ml-1 rounded border px-1 py-1" /></label>
          <label className="flex items-center gap-1"><input type="checkbox" name="running" /> keep running</label>
          <Btn tone="ghost">Set demo clock</Btn>
        </form>
      </Card>

      <Card title="Staff access">
        <Table head={["Name", "Email", "Role", "Facilities", "Active"]} rows={staff.map((s) => [s.display_name, s.email, <Badge key="r">{s.role}</Badge>, s.facilities.join(", "), s.active ? "yes" : "no"])} />
        <form action={saveStaffAction} className="mt-3 flex flex-wrap items-end gap-2 text-sm">
          <label>Name <input name="name" required className="ml-1 rounded border px-2 py-1" /></label>
          <label>Email <input name="email" type="email" required className="ml-1 rounded border px-2 py-1" /></label>
          <label>Password <input name="password" type="password" minLength={10} placeholder="new users / reset" className="ml-1 rounded border px-2 py-1" /></label>
          <label>Role <select name="role" className="ml-1 rounded border px-1 py-1"><option>PLANNER</option><option>COORDINATOR</option><option>ADMIN</option></select></label>
          <fieldset className="flex gap-2"><legend className="sr-only">Facilities</legend>{facilities.map((f) => <label key={f.facility_id} className="flex items-center gap-1"><input type="checkbox" name="facilities" value={f.facility_id} />{f.facility_id}</label>)}</fieldset>
          <Btn>Save user</Btn>
        </form>
      </Card>

      <Card title="Driver WhatsApp enrollment">
        <p className="mb-2 text-sm text-slate-600">Only enroll numbers the driver has explicitly agreed to use. Seed phone numbers are fictional and must not be messaged.</p>
        <Table head={["Driver", "Number", "Environment", "Opted in", "Active", ""]} empty="No WhatsApp identities enrolled yet."
          rows={identities.map((i) => [`${i.driver_name} (${i.driver_id})`, `••••${String(i.external_id).slice(-4)}`, i.environment, i.opted_in_at ? "yes" : "no", i.active ? "yes" : "no",
            i.active ? <form key="x" action={disableIdentityAction}><input type="hidden" name="identity_id" value={i.identity_id} /><Btn tone="ghost">Disable</Btn></form> : ""])} />
        <form action={enrollDriverAction} className="mt-3 flex flex-wrap items-end gap-2 text-sm">
          <label>Driver <select name="driver_id" className="ml-1 rounded border px-1 py-1">{drivers.map((d) => <option key={d.driver_id} value={d.driver_id}>{d.driver_id} {d.driver_name}</option>)}</select></label>
          <label>WhatsApp number (with country code) <input name="wa_id" required placeholder="91XXXXXXXXXX" className="ml-1 rounded border px-2 py-1" /></label>
          <label>Env <select name="environment" className="ml-1 rounded border px-1 py-1"><option>TEST</option><option>LIVE</option></select></label>
          <label className="flex items-center gap-1"><input type="checkbox" name="consent" value="yes" required /> Driver agreed to receive messages</label>
          <Btn>Enroll</Btn>
        </form>
      </Card>

      <Card title="Failed inbound events">
        <Table head={["Event", "Attempts", "Error", "Received"]} empty="None." rows={failedIn.map((e) => [e.event_id, e.attempts, <span key="e" className="text-xs">{e.last_error}</span>, new Date(e.received_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })])} />
        <p className="mt-2 text-xs text-slate-500">Failed events retry automatically with backoff (up to 5 attempts). <a className="text-blue-700" href="/api/export">Export data (JSON)</a></p>
      </Card>
    </div>
  );
}
