import Link from "next/link";
import { CalendarClock, Clock3, TriangleAlert, Warehouse } from "lucide-react";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { demoNow, hhmm } from "@/domain/clock";
import { loadFacilityState } from "@/domain/feasibility";
import { Card, EmptyState, FacilityPicker, Flash, PageHeader } from "@/components/ui";
import { OperationalSummary, WorkspaceNote, WorkspaceTabs } from "@/features/operations/workspace";

export const dynamic = "force-dynamic";
const VIEWS = [
  { id: "day", label: "Full day", start: 6, end: 22 },
  { id: "morning", label: "Morning", start: 6, end: 14 },
  { id: "afternoon", label: "Afternoon", start: 12, end: 22 },
];
export default async function Schedule({ searchParams }: PageProps<"/schedule">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const facilities = await q<{ facility_id: string; facility_name: string }>(
    `SELECT facility_id,facility_name FROM facilities WHERE facility_id=ANY($1) ORDER BY facility_id DESC`,
    [staff.facilities],
  );
  const fid = facilities.find((f) => f.facility_id === sp.facility)?.facility_id ?? facilities[0]?.facility_id;
  if (!fid)
    return <EmptyState title="No facility available" body="Ask an administrator to assign your facility access." />;
  const now = await demoNow();
  const state = await loadFacilityState(fid, now);
  const reservations = await q(
    `SELECT r.dock_id,r.kind,lower(r.during) s,upper(r.during) e,r.shipment_id,r.request_id,r.appointment_id,r.legacy_interval,
    a.appointment_status,br.status AS request_status FROM reservations r JOIN docks d ON d.dock_id=r.dock_id
    LEFT JOIN appointments a ON a.appointment_id=r.appointment_id LEFT JOIN booking_requests br ON br.request_id=r.request_id
    WHERE d.facility_id=$1 AND r.status='ACTIVE' AND (r.expires_at IS NULL OR r.expires_at>now()) ORDER BY lower(r.during)`,
    [fid],
  );
  const view = VIEWS.find((item) => item.id === sp.view) ?? VIEWS[0];
  const span = (view.end - view.start) * 60;
  const pos = (value: Date | string) => {
    const ist = new Date(new Date(value).getTime() + 330 * 60_000);
    return Math.max(0, Math.min(100, ((ist.getUTCHours() * 60 + ist.getUTCMinutes() - view.start * 60) / span) * 100));
  };
  const hours = Array.from({ length: view.end - view.start + 1 }, (_, i) => view.start + i);
  const outages = [...state.outages.values()].flat();
  const activeOutages = outages.filter((outage) => outage.start <= now && outage.end > now);
  const docks = [...state.docks.values()].sort((a, b) => a.dock_code.localeCompare(b.dock_code));
  const link = (id: string) => `/schedule?${new URLSearchParams({ facility: fid, view: id })}`;
  return (
    <div className="space-y-6">
      <Flash params={sp} />
      <PageHeader
        title="Dock schedule"
        description="See where each truck belongs, spot unavailable time, and open a booking to investigate. Tuesday, 4 August 2026 · IST."
        actions={<FacilityPicker facilities={facilities} current={fid} path="/schedule" />}
      />
      <OperationalSummary
        items={[
          { label: "Dock doors", value: docks.length, icon: Warehouse },
          { label: "Bookings & holds", value: reservations.length, icon: CalendarClock },
          {
            label: "Unavailable now",
            value: activeOutages.length,
            icon: TriangleAlert,
            tone: activeOutages.length ? "amber" : "teal",
          },
          { label: "Operational time", value: `${hhmm(now)} IST`, icon: Clock3 },
        ]}
      />
      <Card
        title="Dock board"
        subtitle="Select a truck block to open its shipment."
        actions={
          <WorkspaceTabs
            label="Timeline hours"
            items={VIEWS.map((item) => ({ href: link(item.id), label: item.label, active: view.id === item.id }))}
          />
        }
      >
        <div className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-3 text-sm text-slate-600">
          {[
            ["bg-[#315CFC]", "Confirmed"],
            ["bg-amber-400", "Held for approval"],
            ["bg-violet-400", "Awaiting driver"],
            ["bg-rose-100 ring-1 ring-rose-300", "Dock unavailable"],
          ].map(([color, label]) => (
            <span key={label} className="inline-flex items-center gap-2">
              <span aria-hidden className={`h-3 w-3 rounded ${color}`} />
              {label}
            </span>
          ))}
          <span className="ml-auto inline-flex items-center gap-2 font-medium text-rose-700">
            <span aria-hidden className="h-4 w-0.5 bg-rose-500" />
            Now {hhmm(now)}
          </span>
        </div>
        <div
          className="overflow-x-auto rounded-xl border border-slate-200"
          tabIndex={0}
          role="region"
          aria-label="Scrollable dock timeline"
        >
          <div className={view.id === "day" ? "min-w-[1180px]" : "min-w-[900px]"}>
            <div className="flex border-b border-slate-200 bg-slate-50">
              <div className="w-36 shrink-0 p-4 text-sm font-semibold text-slate-600">Dock / load type</div>
              <div className="relative mr-6 h-14 flex-1">
                {hours.map((hour) => (
                  <span
                    key={hour}
                    className="absolute top-4 -translate-x-1/2 text-sm font-medium tabular-nums text-slate-500"
                    style={{ left: `${((hour - view.start) / (view.end - view.start)) * 100}%` }}
                  >
                    {String(hour).padStart(2, "0")}:00
                  </span>
                ))}
              </div>
            </div>
            {docks.map((dock) => (
              <div key={dock.dock_id} className="flex min-h-28 border-b border-slate-100 last:border-b-0">
                <div className="flex w-36 shrink-0 flex-col justify-center border-r border-slate-100 bg-white px-4">
                  <p className="text-lg font-semibold text-[#0E1832]">{dock.dock_code}</p>
                  <p className="mt-1 text-sm capitalize text-slate-500">{dock.dock_type.toLowerCase()}</p>
                </div>
                <div
                  className="relative mr-6 flex-1 bg-[#FCFDFF]"
                  role="list"
                  aria-label={`${dock.dock_code} appointments`}
                >
                  {hours.map((hour) => (
                    <div
                      key={hour}
                      aria-hidden
                      className="absolute inset-y-0 border-l border-slate-100"
                      style={{ left: `${((hour - view.start) / (view.end - view.start)) * 100}%` }}
                    />
                  ))}
                  {(state.slotsByDock.get(dock.dock_id) ?? [])
                    .filter((slot) => slot.status !== "OPEN")
                    .map((slot) => (
                      <div
                        key={slot.slot_id}
                        className="absolute inset-y-0 bg-slate-100"
                        style={{
                          left: `${pos(slot.start)}%`,
                          width: `${Math.max(0, pos(slot.end) - pos(slot.start))}%`,
                        }}
                        aria-label={`${hhmm(slot.start)} to ${hhmm(slot.end)} unavailable`}
                      />
                    ))}
                  {(state.outages.get(dock.dock_id) ?? []).map((outage, index) => (
                    <div
                      key={index}
                      className="absolute inset-y-2 flex items-end overflow-hidden rounded-lg border border-dashed border-rose-300 bg-rose-50 px-2 pb-1 text-xs font-medium text-rose-700"
                      style={{
                        left: `${pos(outage.start)}%`,
                        width: `${Math.max(0, pos(outage.end) - pos(outage.start))}%`,
                      }}
                      title={`${outage.type.toLowerCase()} · ${hhmm(outage.start)}–${hhmm(outage.end)}`}
                    >
                      <span className="truncate">Unavailable</span>
                    </div>
                  ))}
                  {reservations
                    .filter((r) => r.dock_id === dock.dock_id && pos(r.e) > pos(r.s))
                    .map((r) => {
                      const booking = r.kind === "BOOKING";
                      const proposed = r.request_status === "PROPOSED_TO_DRIVER";
                      return (
                        <Link
                          key={r.request_id ?? r.appointment_id}
                          href={`/shipments/${r.shipment_id}`}
                          role="listitem"
                          aria-label={`${r.shipment_id}, ${dock.dock_code}, ${hhmm(r.s)} to ${hhmm(r.e)}, ${booking ? "confirmed booking" : proposed ? "awaiting driver" : "held for approval"}`}
                          className={`absolute top-4 z-10 flex h-16 flex-col justify-center overflow-hidden rounded-lg border px-2.5 shadow-sm transition-[box-shadow,transform] hover:-translate-y-0.5 hover:shadow-md motion-reduce:transform-none ${booking ? "border-[#315CFC] bg-[#315CFC] text-white" : proposed ? "border-violet-200 bg-violet-100 text-violet-950" : "border-amber-200 bg-amber-100 text-amber-950"}`}
                          style={{ left: `${pos(r.s)}%`, width: `${Math.max(0, pos(r.e) - pos(r.s))}%` }}
                        >
                          <span className="truncate text-sm font-semibold">{r.shipment_id}</span>
                          <span className="mt-1 whitespace-nowrap text-xs opacity-90">
                            {hhmm(r.s)}–{hhmm(r.e)}
                          </span>
                          {r.appointment_status === "IN_PROGRESS" && (
                            <span className="sr-only">Unloading in progress</span>
                          )}
                        </Link>
                      );
                    })}
                  {(state.occupancy.get(dock.dock_id) ?? []).map((actual) => (
                    <div
                      key={actual.shipment_id}
                      aria-label={`${actual.shipment_id} physically unloading`}
                      className="absolute bottom-2 h-1.5 rounded-full bg-teal-500"
                      style={{
                        left: `${pos(actual.start)}%`,
                        width: `${Math.max(0, pos(actual.end) - pos(actual.start))}%`,
                      }}
                    />
                  ))}
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 z-20 w-px bg-rose-500"
                    style={{ left: `${pos(now)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
        <p className="mt-4 text-sm text-slate-500">
          Use Morning or Afternoon for a closer view. On smaller screens, scroll the board horizontally.
        </p>
      </Card>
      {outages.length > 0 && (
        <Card
          title="Unavailable dock time"
          subtitle="These intervals are excluded when the engine searches for safe capacity."
        >
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {docks.flatMap((dock) =>
              (state.outages.get(dock.dock_id) ?? []).map((outage, index) => (
                <div
                  key={`${dock.dock_id}-${index}`}
                  className="flex items-start gap-3 rounded-xl border border-rose-100 bg-rose-50/50 p-4"
                >
                  <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 text-rose-600" />
                  <div>
                    <p className="font-medium text-[#0E1832]">
                      {dock.dock_code} · {hhmm(outage.start)}–{hhmm(outage.end)}
                    </p>
                    <p className="mt-1 text-sm capitalize text-slate-600">
                      {outage.type.toLowerCase().replaceAll("_", " ")}
                    </p>
                  </div>
                </div>
              )),
            )}
          </div>
        </Card>
      )}
      <WorkspaceNote title="Suggestions and bookings are different.">
        The{" "}
        <Link href="/engine" className="font-medium text-[#315CFC] underline underline-offset-2">
          slot engine
        </Link>{" "}
        finds feasible options. Selection creates a temporary hold; a planner must approve before the booking changes.
      </WorkspaceNote>
    </div>
  );
}
