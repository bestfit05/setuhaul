import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck, MessageSquareWarning, ShieldAlert, UserRound } from "lucide-react";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { demoNow, hhmm } from "@/domain/clock";
import { actionLabel, REASON_LABEL } from "@/components/status";
import { Badge, Card, EmptyState, Flash, PageHeader, StatTile, relTime } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const f = staff.facilities;
  const now = await demoNow();

  const approvals = staff.isDemo ? [] : await q(`
    SELECT br.request_id, br.shipment_id, br.expires_at, s.priority_code, d.dock_code, br.service_start, br.service_end, dr.driver_name
      FROM booking_requests br JOIN shipments s USING(shipment_id) JOIN drivers dr ON dr.driver_id = s.driver_id
      LEFT JOIN docks d ON d.dock_id = br.dock_id
     WHERE br.status = 'PENDING_APPROVAL' AND br.expires_at > now() AND s.destination_facility_id = ANY($1)
     ORDER BY br.expires_at LIMIT 5`, [f]);
  const cases = staff.isDemo ? [] : await q(`
    SELECT case_id, reason_code, urgency, shipment_id, created_at, summary FROM escalation_cases
     WHERE status <> 'RESOLVED' AND (facility_id IS NULL OR facility_id = ANY($1))
     ORDER BY CASE urgency WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END, created_at LIMIT 5`, [f]);
  const failed = staff.isDemo ? [] : await q(`SELECT outbound_id, thread_id, status, created_at FROM outbound_messages WHERE status IN ('FAILED','BLOCKED','UNCERTAIN') ORDER BY created_at DESC LIMIT 3`);
  const [stats] = await q(`
    SELECT
      (SELECT COUNT(*)::int FROM shipments WHERE destination_facility_id = ANY($1) AND current_status IN ('IN_TRANSIT','AT_GATE')) AS on_road,
      (SELECT COUNT(*)::int FROM facility_checkins WHERE facility_id = ANY($1) AND queue_state IN ('WAITING_EARLY','WAITING_LATE','WAITING_DOCK_UNAVAILABLE','CALLED_TO_DOCK')) AS in_yard,
      (SELECT COUNT(*)::int FROM facility_checkins WHERE facility_id = ANY($1) AND dock_in_ts IS NOT NULL AND unload_end_ts IS NULL) AS on_dock`, [f]);
  const liveChats = staff.isDemo ? 0 : (await q(`SELECT COUNT(*)::int AS count FROM conversation_state cs JOIN chat_threads t USING(thread_id) WHERE t.thread_status NOT IN ('CLOSED','RESOLVED')`))[0].count;
  const docks = await q(`
    SELECT d.dock_code, d.dock_type, f.facility_id,
           COALESCE(SUM(EXTRACT(EPOCH FROM (upper(r.during) - lower(r.during)))) FILTER (WHERE r.status = 'ACTIVE'), 0) AS booked,
           (SELECT SUM(EXTRACT(EPOCH FROM (slot_end_ts - slot_start_ts))) FROM appointment_slots sl WHERE sl.dock_id = d.dock_id) AS total,
           EXISTS (SELECT 1 FROM dock_status_events e WHERE e.dock_id = d.dock_id AND e.event_type IN ('BREAKDOWN','MAINTENANCE')
                    AND e.event_start_ts <= $2 AND (e.event_end_ts IS NULL OR e.event_end_ts > $2)) AS down
      FROM docks d JOIN facilities f ON f.facility_id = d.facility_id LEFT JOIN reservations r ON r.dock_id = d.dock_id
     WHERE d.facility_id = ANY($1) GROUP BY d.dock_id, d.dock_code, d.dock_type, f.facility_id ORDER BY f.facility_id DESC, d.dock_code`, [f, now]);
  const recent = staff.isDemo ? [] : await q(`SELECT occurred_at, actor, action, entity_id FROM audit_events WHERE action NOT LIKE 'TOOL:%' ORDER BY audit_id DESC LIMIT 8`);

  const attention = approvals.length + cases.length + failed.length;
  const firstName = staff.name.split(" ")[0];

  return (
    <div className="space-y-8">
      <Flash params={sp} />
      {sp.denied && <Flash params={{ error: "That page needs a different role." }} />}
      <PageHeader title={staff.isDemo ? "Explore SetuHaul" : `Good to see you, ${firstName}`}
        description={staff.isDemo ? "Browse the warehouse snapshot, dock capacity and shipment history in this read-only demo." : attention ? `${attention} item${attention > 1 ? "s" : ""} need${attention > 1 ? "" : "s"} your attention.` : "You're all caught up. New driver requests will appear here."} />

      {staff.isDemo ? (
        <Card title="Explore the operations workspace">
          <p className="text-sm text-slate-600">Follow shipments from arrival to unloading, inspect dock availability, and compare the two facilities.</p>
          <nav aria-label="Explore the demo" className="mt-4 flex flex-wrap gap-3">
            {[["/schedule", "Dock timeline"], ["/shipments", "Shipments"], ["/yard", "Yard & docks"]].map(([href, label]) => (
              <Link key={href} href={href} className="inline-flex items-center gap-2 rounded-lg bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-100">
                {label}<ArrowRight aria-hidden className="h-4 w-4" />
              </Link>
            ))}
          </nav>
        </Card>
      ) : (
      <section aria-labelledby="attention">
        <h2 id="attention" className="mb-3 text-sm font-semibold text-slate-900">Needs your attention</h2>
        {!attention ? (
          <Card><EmptyState icon={CheckCircle2} title="Nothing waiting on you" body="Approvals, exceptions and failed messages show up here first." /></Card>
        ) : (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {approvals.map((a) => (
              <li key={a.request_id}>
                <Link href="/approvals" className="flex items-center gap-4 px-5 py-3.5 hover:bg-slate-50">
                  <span className="rounded-lg bg-amber-50 p-2 text-amber-600"><ClipboardCheck aria-hidden className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">Approve {a.dock_code} {hhmm(a.service_start)}–{hhmm(a.service_end)} for {a.driver_name}</p>
                    <p className="text-xs text-slate-500">{a.shipment_id} · hold ends {relTime(a.expires_at)}</p>
                  </div>
                  <Badge>{a.priority_code}</Badge>
                  <ArrowRight aria-hidden className="h-4 w-4 text-slate-400" />
                </Link>
              </li>
            ))}
            {cases.map((c) => (
              <li key={c.case_id}>
                <Link href={`/exceptions#${c.case_id}`} className="flex items-center gap-4 px-5 py-3.5 hover:bg-slate-50">
                  <span className="rounded-lg bg-rose-50 p-2 text-rose-600"><ShieldAlert aria-hidden className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">{REASON_LABEL[c.reason_code] ?? c.reason_code}{c.shipment_id ? ` · ${c.shipment_id}` : ""}</p>
                    <p className="truncate text-xs text-slate-500">{c.summary}</p>
                  </div>
                  <Badge>{c.urgency}</Badge>
                  <ArrowRight aria-hidden className="h-4 w-4 text-slate-400" />
                </Link>
              </li>
            ))}
            {failed.map((m) => (
              <li key={m.outbound_id}>
                <Link href={m.thread_id ? `/inbox/${m.thread_id}` : "/inbox"} className="flex items-center gap-4 px-5 py-3.5 hover:bg-slate-50">
                  <span className="rounded-lg bg-rose-50 p-2 text-rose-600"><MessageSquareWarning aria-hidden className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">A message to a driver wasn&apos;t delivered</p>
                    <p className="text-xs text-slate-500">{relTime(m.created_at)} · the booking itself is unaffected</p>
                  </div>
                  <Badge>{m.status}</Badge>
                  <ArrowRight aria-hidden className="h-4 w-4 text-slate-400" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      <section aria-label="Today at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Trucks on the road" value={stats.on_road} hint="heading to your docks" href="/shipments" tone="info" />
        <StatTile label="Waiting in the yard" value={stats.in_yard} hint="checked in, no dock yet" href="/yard" tone={stats.in_yard ? "warning" : "neutral"} />
        <StatTile label="Unloading now" value={stats.on_dock} hint="trucks on a dock" href="/yard" tone="success" />
        {staff.isDemo
          ? <StatTile label="Dock doors" value={docks.length} hint="across both demo facilities" href="/schedule" />
          : <StatTile label="Active conversations" value={liveChats} hint="with drivers" href="/inbox" icon={UserRound} />}
      </section>

      <div className={staff.isDemo ? "grid gap-6" : "grid gap-6 lg:grid-cols-5"}>
        <div className={staff.isDemo ? undefined : "lg:col-span-3"}>
          <Card title="Dock load today" subtitle="Share of each dock's slot time already booked or held" actions={<Link href="/schedule" className="text-sm font-medium text-indigo-700 hover:underline">Open timeline</Link>}>
            <ul className="space-y-3">
              {docks.map((d) => {
                const pct = d.total ? Math.round((100 * Number(d.booked)) / Number(d.total)) : 0;
                return (
                  <li key={`${d.facility_id}-${d.dock_code}`} className="flex items-center gap-3">
                    <span className="w-24 shrink-0 text-sm"><b className="text-slate-900">{d.dock_code}</b> <span className="text-slate-500">{d.dock_type.toLowerCase()}</span></span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${d.dock_code} ${pct}% booked`}>
                      <div className={`h-full rounded-full ${pct > 75 ? "bg-amber-500" : "bg-indigo-500"}`} style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-12 text-right text-sm tabular-nums text-slate-600">{pct}%</span>
                    {d.down ? <Badge tone="danger"><AlertTriangle aria-hidden className="h-3 w-3" /> Out of service</Badge> : <span className="w-[108px]" />}
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
        {!staff.isDemo && <div className="lg:col-span-2">
          <Card title="Recent activity" actions={<Link href="/audit" className="text-sm font-medium text-indigo-700 hover:underline">View all</Link>}>
            <ol className="space-y-3">
              {recent.map((r, i) => (
                <li key={i} className="flex gap-3">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-300" />
                  <div className="min-w-0">
                    <p className="text-sm text-slate-800">{actionLabel(r.action)}{r.entity_id ? <span className="text-slate-500"> · {r.entity_id}</span> : null}</p>
                    <p className="text-xs text-slate-500">{relTime(r.occurred_at)} · {String(r.actor).replace(/:.*$/, "")}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>}
      </div>
    </div>
  );
}
