import Link from "next/link";
import {
  AlertTriangle,
  CalendarCheck2,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  FlaskConical,
  MessageSquareWarning,
  ShieldAlert,
  Truck,
  UserRound,
  Warehouse,
  Clock3,
  Play,
  Layers3,
} from "lucide-react";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { demoNow, hhmm } from "@/domain/clock";
import { OperationalSummary } from "@/features/operations/workspace";
import { actionLabel, REASON_LABEL } from "@/components/status";
import { Badge, Card, EmptyState, Flash, PageHeader, relTime } from "@/components/ui";

export const dynamic = "force-dynamic";

interface OverviewStats {
  on_road: number;
  in_yard: number;
  on_dock: number;
}
interface Approval {
  request_id: string;
  shipment_id: string;
  expires_at: Date;
  priority_code: string;
  dock_code: string;
  service_start: Date;
  service_end: Date;
  driver_name: string;
}
interface CaseSummary {
  case_id: string;
  reason_code: string;
  urgency: string;
  shipment_id: string | null;
  created_at: Date;
  summary: string;
}
interface FailedMessage {
  outbound_id: string;
  thread_id: string | null;
  status: string;
  created_at: Date;
}
interface DockLoad {
  dock_code: string;
  dock_type: string;
  facility_id: string;
  facility_name: string;
  booked: string;
  total: string | null;
  down: boolean;
}
interface Activity {
  occurred_at: Date;
  actor: string;
  action: string;
  entity_id: string | null;
}

/** Dashboard read model. Private dispatch records are never queried for public visitors. */
async function loadOverview(facilities: string[], now: Date, isDemo: boolean) {
  const [stats, docks, approvals, cases, failed, chats, recent] = await Promise.all([
    q<OverviewStats>(
      `SELECT
      (SELECT COUNT(*)::int FROM shipments WHERE destination_facility_id = ANY($1) AND current_status IN ('IN_TRANSIT','AT_GATE')) AS on_road,
      (SELECT COUNT(*)::int FROM facility_checkins WHERE facility_id = ANY($1) AND queue_state IN ('WAITING_EARLY','WAITING_LATE','WAITING_DOCK_UNAVAILABLE','CALLED_TO_DOCK')) AS in_yard,
      (SELECT COUNT(*)::int FROM facility_checkins WHERE facility_id = ANY($1) AND dock_in_ts IS NOT NULL AND unload_end_ts IS NULL) AS on_dock`,
      [facilities],
    ),
    q<DockLoad>(
      `SELECT d.dock_code, d.dock_type, f.facility_id, f.facility_name,
      COALESCE(SUM(EXTRACT(EPOCH FROM (upper(r.during) - lower(r.during)))) FILTER (WHERE r.status = 'ACTIVE' AND (r.expires_at IS NULL OR r.expires_at > now())), 0) AS booked,
      (SELECT SUM(EXTRACT(EPOCH FROM (slot_end_ts - slot_start_ts))) FROM appointment_slots sl WHERE sl.dock_id = d.dock_id) AS total,
      EXISTS (SELECT 1 FROM dock_status_events e WHERE e.dock_id = d.dock_id AND e.event_type IN ('BREAKDOWN','MAINTENANCE')
        AND e.event_start_ts <= $2 AND (e.event_end_ts IS NULL OR e.event_end_ts > $2)) AS down
      FROM docks d JOIN facilities f ON f.facility_id = d.facility_id LEFT JOIN reservations r ON r.dock_id = d.dock_id
      WHERE d.facility_id = ANY($1) GROUP BY d.dock_id, f.facility_id, f.facility_name ORDER BY f.facility_id DESC, d.dock_code`,
      [facilities, now],
    ),
    isDemo
      ? Promise.resolve<Approval[]>([])
      : q<Approval>(
          `SELECT br.request_id, br.shipment_id, br.expires_at, s.priority_code, d.dock_code, br.service_start, br.service_end, dr.driver_name
      FROM booking_requests br JOIN shipments s USING(shipment_id) JOIN drivers dr ON dr.driver_id = s.driver_id LEFT JOIN docks d ON d.dock_id = br.dock_id
      WHERE br.status = 'PENDING_APPROVAL' AND br.expires_at > now() AND s.destination_facility_id = ANY($1) ORDER BY br.expires_at LIMIT 5`,
          [facilities],
        ),
    isDemo
      ? Promise.resolve<CaseSummary[]>([])
      : q<CaseSummary>(
          `SELECT case_id, reason_code, urgency, shipment_id, created_at, summary FROM escalation_cases
      WHERE status <> 'RESOLVED' AND (facility_id IS NULL OR facility_id = ANY($1))
      ORDER BY CASE urgency WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END, created_at LIMIT 5`,
          [facilities],
        ),
    isDemo
      ? Promise.resolve<FailedMessage[]>([])
      : q<FailedMessage>(
          `SELECT outbound_id, thread_id, status, created_at FROM outbound_messages WHERE status IN ('FAILED','BLOCKED','UNCERTAIN') ORDER BY created_at DESC LIMIT 3`,
        ),
    isDemo
      ? Promise.resolve([{ count: 0 }])
      : q<{ count: number }>(
          `SELECT COUNT(*)::int AS count FROM conversation_state cs JOIN chat_threads t USING(thread_id) WHERE t.thread_status NOT IN ('CLOSED','RESOLVED')`,
        ),
    isDemo
      ? Promise.resolve<Activity[]>([])
      : q<Activity>(
          `SELECT occurred_at, actor, action, entity_id FROM audit_events WHERE action NOT LIKE 'TOOL:%' ORDER BY audit_id DESC LIMIT 8`,
        ),
  ]);
  return { stats: stats[0], docks, approvals, cases, failed, liveChats: chats[0].count, recent };
}

const FLOW = [
  { title: "Tell us what changed", detail: "A driver speaks naturally in English, Hindi or Hinglish.", icon: Truck },
  {
    title: "Find a safe option",
    detail: "AI extracts the request; the engine checks every hard constraint.",
    icon: Cpu,
  },
  {
    title: "Approve with confidence",
    detail: "A planner reviews the request before a booking changes.",
    icon: CalendarCheck2,
  },
] as const;

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const now = await demoNow();
  const { stats, docks, approvals, cases, failed, liveChats, recent } = await loadOverview(
    staff.facilities,
    now,
    staff.isDemo,
  );
  const attention = approvals.length + cases.length + failed.length;
  const facilityIds = [...new Set(docks.map((dock) => dock.facility_id))];
  return (
    <div className="space-y-7">
      <Flash params={sp} />
      {sp.denied && (
        <Flash params={{ error: "Your role does not have access to that page. Choose a workspace section below." }} />
      )}
      <PageHeader
        title="Operations overview"
        description={
          staff.isDemo
            ? "Explore a real scheduling decision, then see the warehouse day behind it."
            : `${hhmm(now)} IST · ${attention ? `${attention} priority items are shown below for review.` : "No pending items in your attention queue."}`
        }
        actions={
          !staff.isDemo && (
            <Link
              href="/schedule"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#315CFC] px-5 py-3 text-sm font-semibold text-white hover:bg-[#2549d8]"
            >
              <CalendarCheck2 aria-hidden className="h-4 w-4" />
              Open dock board
            </Link>
          )
        }
      />
      {staff.isDemo && (
        <section
          className="overflow-hidden rounded-[24px] bg-[#0E1832] text-white"
          aria-labelledby="overview-demo-title"
        >
          <div className="grid gap-8 p-6 sm:p-8 xl:grid-cols-[1.2fr_1fr] xl:p-10">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm font-medium text-blue-100">
                <FlaskConical aria-hidden className="h-4 w-4" />
                Interactive product demo
              </p>
              <h2
                id="overview-demo-title"
                className="mt-6 max-w-xl text-3xl font-semibold leading-tight tracking-tight sm:text-4xl"
              >
                One delayed truck.
                <br />
                <span className="text-[#A8BCFF]">A clear path forward.</span>
              </h2>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-300">
                See how a driver’s message becomes a feasible unloading slot, a planner’s decision, and a confirmed
                appointment.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link
                  href="/simulator?scenario=delay"
                  className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#315CFC] px-5 py-3 text-base font-semibold text-white transition-colors hover:bg-[#4870ff]"
                >
                  <Play aria-hidden className="h-4 w-4" fill="currentColor" />
                  Start guided demo
                </Link>
                <Link
                  href="/engine"
                  className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-white/20 px-5 py-3 text-base font-medium text-white transition-colors hover:bg-white/10"
                >
                  <Cpu aria-hidden className="h-4 w-4" />
                  Find a slot
                </Link>
              </div>
              <p className="mt-4 text-sm text-slate-400">
                Try every step safely. Demo changes stay in your own sandbox.
              </p>
            </div>
            <ol aria-label="How SetuHaul works" className="grid content-center gap-3">
              {FLOW.map(({ title, detail, icon: Icon }) => (
                <li key={title} className="flex gap-4 rounded-2xl border border-white/10 bg-white/[0.045] p-5">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#315CFC]/20 text-[#A8BCFF]">
                    <Icon aria-hidden className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-base font-semibold text-white">{title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-slate-300">{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}
      <OperationalSummary
        items={[
          { label: "Trucks on the way", value: stats.on_road, icon: Truck },
          { label: "Waiting in the yard", value: stats.in_yard, icon: Clock3, tone: "amber" },
          { label: "Unloading now", value: stats.on_dock, icon: Warehouse, tone: "teal" },
          staff.isDemo
            ? { label: "Dock doors", value: docks.length, detail: `${facilityIds.length} facilities`, icon: Layers3 }
            : { label: "Active conversations", value: liveChats, icon: UserRound },
        ]}
      />
      {!staff.isDemo && (
        <section aria-labelledby="attention-heading">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="attention-heading" className="text-xl font-semibold tracking-tight text-[#0E1832]">
              Your next decisions
            </h2>
            <span className="text-sm text-slate-500">Latest priority items</span>
          </div>
          {!attention ? (
            <Card>
              <EmptyState
                icon={CheckCircle2}
                title="You’re up to date"
                body="Approval requests, exceptions and delivery issues will appear here when they need a decision."
              />
            </Card>
          ) : (
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {approvals.map((item) => (
                <li key={item.request_id}>
                  <Link href="/approvals" className="flex items-center gap-4 p-5 transition-colors hover:bg-blue-50/50">
                    <span className="rounded-xl bg-amber-50 p-3 text-amber-700">
                      <ClipboardCheck aria-hidden className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#0E1832]">Review {item.driver_name}’s slot request</p>
                      <p className="mt-1 text-sm text-slate-500">
                        {item.shipment_id} · {item.dock_code} {hhmm(item.service_start)}–{hhmm(item.service_end)} · hold
                        ends {relTime(item.expires_at)}
                      </p>
                    </div>
                    <Badge>{item.priority_code}</Badge>
                  </Link>
                </li>
              ))}
              {cases.map((item) => (
                <li key={item.case_id}>
                  <Link
                    href={`/exceptions#${item.case_id}`}
                    className="flex items-center gap-4 p-5 transition-colors hover:bg-blue-50/50"
                  >
                    <span className="rounded-xl bg-rose-50 p-3 text-rose-600">
                      <ShieldAlert aria-hidden className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#0E1832]">
                        {REASON_LABEL[item.reason_code] ?? item.reason_code}
                        {item.shipment_id ? ` · ${item.shipment_id}` : ""}
                      </p>
                      <p className="mt-1 truncate text-sm text-slate-500">{item.summary}</p>
                    </div>
                    <Badge>{item.urgency}</Badge>
                  </Link>
                </li>
              ))}
              {failed.map((item) => (
                <li key={item.outbound_id}>
                  <Link
                    href={item.thread_id ? `/inbox/${item.thread_id}` : "/inbox"}
                    className="flex items-center gap-4 p-5 transition-colors hover:bg-blue-50/50"
                  >
                    <span className="rounded-xl bg-rose-50 p-3 text-rose-600">
                      <MessageSquareWarning aria-hidden className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#0E1832]">Check a driver notification</p>
                      <p className="mt-1 text-sm text-slate-500">
                        {relTime(item.created_at)} · appointment state is unchanged
                      </p>
                    </div>
                    <Badge>{item.status}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <div className={staff.isDemo ? "grid gap-6" : "grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]"}>
        <Card
          title="How the dock day is filling up"
          subtitle="Booked or held time as a share of each dock’s slot time."
          actions={
            <Link
              href="/schedule"
              className="rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-[#315CFC] hover:bg-blue-100"
            >
              Open dock board
            </Link>
          }
        >
          <div className="grid gap-8 xl:grid-cols-2">
            {facilityIds.map((facilityId) => {
              const facilityDocks = docks.filter((dock) => dock.facility_id === facilityId);
              return (
                <section key={facilityId} aria-label={facilityDocks[0].facility_name}>
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold text-[#0E1832]">
                      {facilityDocks[0].facility_name.replace("SetuHaul ", "").replace(" Distribution Centre", " DC")}
                    </h3>
                    <span className="text-sm text-slate-500">{facilityDocks.length} doors</span>
                  </div>
                  <ul className="space-y-5">
                    {facilityDocks.map((dock) => {
                      const percentage = dock.total ? Math.round((100 * Number(dock.booked)) / Number(dock.total)) : 0;
                      return (
                        <li key={dock.dock_code}>
                          <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                            <span>
                              <strong className="font-semibold text-[#0E1832]">{dock.dock_code}</strong>
                              <span className="ml-2 capitalize text-slate-500">{dock.dock_type.toLowerCase()}</span>
                            </span>
                            <span className="inline-flex items-center gap-2">
                              {dock.down && (
                                <span className="inline-flex items-center gap-1 text-rose-700">
                                  <AlertTriangle aria-hidden className="h-4 w-4" />
                                  Unavailable
                                </span>
                              )}
                              <span className="font-medium tabular-nums text-slate-600">{percentage}%</span>
                            </span>
                          </div>
                          <div
                            className="h-2 overflow-hidden rounded-full bg-slate-100"
                            role="img"
                            aria-label={`${dock.dock_code}: ${percentage}% booked or held`}
                          >
                            <div
                              className={`h-full rounded-full ${dock.down ? "bg-rose-400" : percentage > 75 ? "bg-amber-400" : "bg-[#315CFC]"}`}
                              style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </Card>
        {!staff.isDemo && (
          <Card
            title="Recent team activity"
            actions={
              <Link href="/audit" className="text-sm font-semibold text-[#315CFC] hover:underline">
                View all
              </Link>
            }
          >
            {!recent.length ? (
              <EmptyState title="No recent activity" body="Changes made by your team will appear here." />
            ) : (
              <ol className="space-y-5">
                {recent.map((entry, index) => (
                  <li key={index} className="border-l-2 border-blue-100 pl-4">
                    <p className="text-sm font-medium text-[#0E1832]">
                      {actionLabel(entry.action)}
                      {entry.entity_id && <span className="font-normal text-slate-500"> · {entry.entity_id}</span>}
                    </p>
                    <p className="mt-2 text-sm text-slate-500">
                      {relTime(entry.occurred_at)} · {entry.actor.replace(/:.*$/, "")}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        )}
      </div>
      {staff.isDemo && (
        <div className="grid gap-4 md:grid-cols-2">
          <Link
            href="/shipments"
            className="group rounded-2xl border border-slate-200 bg-white p-6 transition-[border-color,box-shadow] hover:border-blue-200 hover:shadow-md"
          >
            <Truck aria-hidden className="h-6 w-6 text-[#315CFC]" />
            <h2 className="mt-4 text-lg font-semibold text-[#0E1832]">Explore the operations data</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              Find shipments, inspect arrivals and follow each appointment’s history.
            </p>
          </Link>
          <Link
            href="/scenarios"
            className="group rounded-2xl border border-slate-200 bg-white p-6 transition-[border-color,box-shadow] hover:border-blue-200 hover:shadow-md"
          >
            <ClipboardCheck aria-hidden className="h-6 w-6 text-[#315CFC]" />
            <h2 className="mt-4 text-lg font-semibold text-[#0E1832]">See what the product covers</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              Review the requirements, try an exception, and understand the remaining gaps.
            </p>
          </Link>
        </div>
      )}
    </div>
  );
}
