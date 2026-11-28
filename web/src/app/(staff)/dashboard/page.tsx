import Link from "next/link";
import { AlertTriangle, Bot, CalendarCheck2, CheckCircle2, ClipboardCheck, Cpu, FlaskConical, MessageSquareWarning, ShieldAlert, Truck, UserRound } from "lucide-react";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { demoNow, hhmm } from "@/domain/clock";
import { actionLabel, REASON_LABEL } from "@/components/status";
import { Badge, Card, EmptyState, Flash, PageHeader, StatTile, relTime } from "@/components/ui";

export const dynamic = "force-dynamic";

interface OverviewStats { on_road: number; in_yard: number; on_dock: number }
interface Approval { request_id: string; shipment_id: string; expires_at: Date; priority_code: string; dock_code: string; service_start: Date; service_end: Date; driver_name: string }
interface CaseSummary { case_id: string; reason_code: string; urgency: string; shipment_id: string | null; created_at: Date; summary: string }
interface FailedMessage { outbound_id: string; thread_id: string | null; status: string; created_at: Date }
interface DockLoad { dock_code: string; dock_type: string; facility_id: string; facility_name: string; booked: string; total: string | null; down: boolean }
interface Activity { occurred_at: Date; actor: string; action: string; entity_id: string | null }

/** Dashboard read model. Private dispatch records are never queried for public visitors. */
async function loadOverview(facilities: string[], now: Date, isDemo: boolean) {
  const [stats, docks, approvals, cases, failed, chats, recent] = await Promise.all([
    q<OverviewStats>(`SELECT
      (SELECT COUNT(*)::int FROM shipments WHERE destination_facility_id = ANY($1) AND current_status IN ('IN_TRANSIT','AT_GATE')) AS on_road,
      (SELECT COUNT(*)::int FROM facility_checkins WHERE facility_id = ANY($1) AND queue_state IN ('WAITING_EARLY','WAITING_LATE','WAITING_DOCK_UNAVAILABLE','CALLED_TO_DOCK')) AS in_yard,
      (SELECT COUNT(*)::int FROM facility_checkins WHERE facility_id = ANY($1) AND dock_in_ts IS NOT NULL AND unload_end_ts IS NULL) AS on_dock`, [facilities]),
    q<DockLoad>(`SELECT d.dock_code, d.dock_type, f.facility_id, f.facility_name,
      COALESCE(SUM(EXTRACT(EPOCH FROM (upper(r.during) - lower(r.during)))) FILTER (WHERE r.status = 'ACTIVE'), 0) AS booked,
      (SELECT SUM(EXTRACT(EPOCH FROM (slot_end_ts - slot_start_ts))) FROM appointment_slots sl WHERE sl.dock_id = d.dock_id) AS total,
      EXISTS (SELECT 1 FROM dock_status_events e WHERE e.dock_id = d.dock_id AND e.event_type IN ('BREAKDOWN','MAINTENANCE')
        AND e.event_start_ts <= $2 AND (e.event_end_ts IS NULL OR e.event_end_ts > $2)) AS down
      FROM docks d JOIN facilities f ON f.facility_id = d.facility_id LEFT JOIN reservations r ON r.dock_id = d.dock_id
      WHERE d.facility_id = ANY($1) GROUP BY d.dock_id, f.facility_id, f.facility_name ORDER BY f.facility_id DESC, d.dock_code`, [facilities, now]),
    isDemo ? Promise.resolve<Approval[]>([]) : q<Approval>(`SELECT br.request_id, br.shipment_id, br.expires_at, s.priority_code, d.dock_code, br.service_start, br.service_end, dr.driver_name
      FROM booking_requests br JOIN shipments s USING(shipment_id) JOIN drivers dr ON dr.driver_id = s.driver_id LEFT JOIN docks d ON d.dock_id = br.dock_id
      WHERE br.status = 'PENDING_APPROVAL' AND br.expires_at > now() AND s.destination_facility_id = ANY($1) ORDER BY br.expires_at LIMIT 5`, [facilities]),
    isDemo ? Promise.resolve<CaseSummary[]>([]) : q<CaseSummary>(`SELECT case_id, reason_code, urgency, shipment_id, created_at, summary FROM escalation_cases
      WHERE status <> 'RESOLVED' AND (facility_id IS NULL OR facility_id = ANY($1))
      ORDER BY CASE urgency WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END, created_at LIMIT 5`, [facilities]),
    isDemo ? Promise.resolve<FailedMessage[]>([]) : q<FailedMessage>(`SELECT outbound_id, thread_id, status, created_at FROM outbound_messages WHERE status IN ('FAILED','BLOCKED','UNCERTAIN') ORDER BY created_at DESC LIMIT 3`),
    isDemo ? Promise.resolve([{ count: 0 }]) : q<{ count: number }>(`SELECT COUNT(*)::int AS count FROM conversation_state cs JOIN chat_threads t USING(thread_id) WHERE t.thread_status NOT IN ('CLOSED','RESOLVED')`),
    isDemo ? Promise.resolve<Activity[]>([]) : q<Activity>(`SELECT occurred_at, actor, action, entity_id FROM audit_events WHERE action NOT LIKE 'TOOL:%' ORDER BY audit_id DESC LIMIT 8`),
  ]);
  return { stats: stats[0], docks, approvals, cases, failed, liveChats: chats[0].count, recent };
}

const FLOW = [
  { title: "Driver reports", detail: "English, Hindi or Hinglish", icon: Truck },
  { title: "AI understands", detail: "Clarifies only missing facts", icon: Bot },
  { title: "Engine validates", detail: "Checks rules and dock capacity", icon: Cpu },
  { title: "Planner approves", detail: "Confirms the feasible booking", icon: CalendarCheck2 },
] as const;

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const now = await demoNow();
  const { stats, docks, approvals, cases, failed, liveChats, recent } = await loadOverview(staff.facilities, now, staff.isDemo);
  const attention = approvals.length + cases.length + failed.length;
  const facilityIds = [...new Set(docks.map((dock) => dock.facility_id))];

  return (
    <div className="space-y-7">
      <Flash params={sp} />
      {sp.denied && <Flash params={{ error: "That page needs a different role." }} />}
      <PageHeader title="Operations overview"
        description={staff.isDemo ? "A clear view of the warehouse day. Explore the data, then try the full driver-to-planner journey." : attention ? `${attention} item${attention === 1 ? " needs" : "s need"} your attention across your facilities.` : "Your warehouse day, from inbound arrivals to confirmed dock time."}
        actions={!staff.isDemo && <Link href="/simulator" className="inline-flex items-center gap-2 rounded-lg bg-[#146c54] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#105743]"><FlaskConical aria-hidden className="h-4 w-4" />Open demo simulator</Link>} />

      {staff.isDemo && <section aria-labelledby="demo-introduction" className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white">
        <div className="flex flex-wrap items-start justify-between gap-6 p-6 sm:p-7">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#537562]"><FlaskConical aria-hidden className="h-3.5 w-3.5" />Interactive sandbox</span>
            <h2 id="demo-introduction" className="mt-3 text-[25px] font-semibold leading-tight tracking-[-0.03em] text-slate-900 sm:text-[28px]">See a delay become a dock booking.</h2>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-500">Play the driver and the planner in one workspace. Follow what the assistant understands, why a slot fits, and how a request becomes a confirmed appointment.</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/simulator" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#146c54] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#105743]"><FlaskConical aria-hidden className="h-4 w-4" />Open demo simulator</Link>
              <Link href="/engine" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-[#f5f8f6]"><Cpu aria-hidden className="h-4 w-4" />Inspect slot engine</Link>
            </div>
          </div>
          <Link href="/scenarios" className="inline-flex items-center gap-2 self-start rounded-lg bg-[#f3f6f4] px-3 py-2 text-xs font-medium text-[#537562] hover:bg-[#eaf1ed]">Explore the scenario catalog</Link>
        </div>
        <ol aria-label="Booking journey" className="grid grid-cols-2 border-t border-slate-100 bg-[#fafcfb] sm:grid-cols-4">
          {FLOW.map(({ title, detail, icon: Icon }) => <li key={title} className="flex gap-3 px-5 py-4 sm:px-6">
            <Icon aria-hidden strokeWidth={1.6} className="mt-0.5 h-[18px] w-[18px] shrink-0 text-[#537562]" />
            <div><p className="text-sm font-medium text-slate-800">{title}</p><p className="mt-1 text-xs leading-relaxed text-slate-500">{detail}</p></div>
          </li>)}
        </ol>
      </section>}

      <section aria-label="Warehouse snapshot" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Inbound trucks" value={stats.on_road} hint="On the road or at the gate" href="/shipments" icon={Truck} />
        <StatTile label="Waiting in yard" value={stats.in_yard} hint="Checked in, waiting for a dock" href="/yard" tone={stats.in_yard ? "warning" : "neutral"} />
        <StatTile label="Unloading now" value={stats.on_dock} hint="Currently occupying a dock" href="/yard" tone="success" />
        {staff.isDemo
          ? <StatTile label="Dock doors" value={docks.length} hint={`Across ${facilityIds.length} demo facilities`} href="/schedule" />
          : <StatTile label="Active conversations" value={liveChats} hint="Driver conversations in progress" href="/inbox" icon={UserRound} />}
      </section>

      {!staff.isDemo && <section aria-labelledby="attention-heading">
        <h2 id="attention-heading" className="mb-3 text-[15px] font-semibold text-slate-900">Needs attention</h2>
        {!attention ? <Card><EmptyState icon={CheckCircle2} title="Everything is up to date" body="New approvals, exceptions and delivery failures will appear here." /></Card> : <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/90 bg-white">
          {approvals.map((a) => <li key={a.request_id}><Link href="/approvals" className="flex items-center gap-4 px-5 py-4 hover:bg-[#f8fbf9]">
            <ClipboardCheck aria-hidden className="h-5 w-5 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1"><p className="text-sm font-medium text-slate-900">{a.driver_name} · {a.dock_code} {hhmm(a.service_start)}–{hhmm(a.service_end)}</p><p className="mt-0.5 text-xs text-slate-500">{a.shipment_id} · hold ends {relTime(a.expires_at)}</p></div>
            <Badge>{a.priority_code}</Badge>
          </Link></li>)}
          {cases.map((c) => <li key={c.case_id}><Link href={`/exceptions#${c.case_id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-[#f8fbf9]">
            <ShieldAlert aria-hidden className="h-5 w-5 shrink-0 text-rose-600" />
            <div className="min-w-0 flex-1"><p className="text-sm font-medium text-slate-900">{REASON_LABEL[c.reason_code] ?? c.reason_code}{c.shipment_id ? ` · ${c.shipment_id}` : ""}</p><p className="mt-0.5 truncate text-xs text-slate-500">{c.summary}</p></div>
            <Badge>{c.urgency}</Badge>
          </Link></li>)}
          {failed.map((m) => <li key={m.outbound_id}><Link href={m.thread_id ? `/inbox/${m.thread_id}` : "/inbox"} className="flex items-center gap-4 px-5 py-4 hover:bg-[#f8fbf9]">
            <MessageSquareWarning aria-hidden className="h-5 w-5 shrink-0 text-rose-600" />
            <div className="min-w-0 flex-1"><p className="text-sm font-medium text-slate-900">A driver notification needs attention</p><p className="mt-0.5 text-xs text-slate-500">{relTime(m.created_at)} · booking state is unchanged</p></div>
            <Badge>{m.status}</Badge>
          </Link></li>)}
        </ul>}
      </section>}

      <div className={staff.isDemo ? "grid gap-6" : "grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]"}>
        <Card title="Dock capacity" subtitle="Booked or held time as a share of each dock’s available slot time" actions={<Link href="/schedule" className="text-sm font-medium text-[#146c54] hover:underline">View timeline</Link>}>
          <div className="grid gap-7 xl:grid-cols-2">
            {facilityIds.map((facilityId) => {
              const facilityDocks = docks.filter((dock) => dock.facility_id === facilityId);
              return <section key={facilityId} aria-label={facilityDocks[0].facility_name}>
                <div className="mb-4 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-slate-800">{facilityDocks[0].facility_name.replace("SetuHaul ", "").replace(" Distribution Centre", " DC")}</h3><span className="text-xs text-slate-400">{facilityDocks.length} docks</span></div>
                <ul className="space-y-4">
                  {facilityDocks.map((dock) => {
                    const pct = dock.total ? Math.round(100 * Number(dock.booked) / Number(dock.total)) : 0;
                    return <li key={dock.dock_code}>
                      <div className="mb-2 flex items-center justify-between gap-3 text-xs"><span><b className="font-medium text-slate-800">{dock.dock_code}</b><span className="ml-2 text-slate-400">{dock.dock_type.toLowerCase()}</span></span><span className="flex items-center gap-2">{dock.down && <span className="inline-flex items-center gap-1 text-rose-600"><AlertTriangle aria-hidden className="h-3 w-3" />Outage</span>}<span className="w-8 text-right tabular-nums text-slate-500">{pct}%</span></span></div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[#edf2ee]" role="img" aria-label={`${dock.dock_code} ${pct}% booked`}><div className={`h-full rounded-full ${dock.down ? "bg-rose-300" : pct > 75 ? "bg-amber-400" : "bg-[#63a183]"}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></div>
                    </li>;
                  })}
                </ul>
              </section>;
            })}
          </div>
        </Card>
        {!staff.isDemo && <Card title="Recent activity" actions={<Link href="/audit" className="text-sm font-medium text-[#146c54] hover:underline">View all</Link>}>
          {!recent.length ? <p className="text-sm text-slate-500">Activity will appear as the team works.</p> : <ol className="space-y-5">{recent.map((entry, i) => <li key={i} className="border-l-2 border-[#d9e7df] pl-3"><p className="text-sm text-slate-800">{actionLabel(entry.action)}{entry.entity_id && <span className="text-slate-500"> · {entry.entity_id}</span>}</p><p className="mt-1 text-xs text-slate-400">{relTime(entry.occurred_at)} · {entry.actor.replace(/:.*$/, "")}</p></li>)}</ol>}
        </Card>}
      </div>
    </div>
  );
}
