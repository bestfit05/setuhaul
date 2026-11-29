import { Clock3, Hourglass, Truck, Warehouse } from "lucide-react";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { demoNow, hhmm } from "@/domain/clock";
import { dockEventAction, recordCheckinAction } from "@/app/actions";
import { A, Badge, Btn, Card, EmptyState, FacilityPicker, Flash, PageHeader, Table, inputCls } from "@/components/ui";
import { OperationalSummary, WorkspaceNote } from "@/features/operations/workspace";

export const dynamic = "force-dynamic";
export default async function Yard({ searchParams }: PageProps<"/yard">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const facilities = await q<{ facility_id: string; facility_name: string }>(
    `SELECT facility_id,facility_name FROM facilities WHERE facility_id=ANY($1) ORDER BY facility_id DESC`,
    [staff.facilities],
  );
  const fid = facilities.find((f) => f.facility_id === sp.facility)?.facility_id ?? facilities[0]?.facility_id;
  if (!fid)
    return <EmptyState title="No facility available" body="Ask an administrator to assign your facility access." />;
  const back = `/yard?facility=${fid}`;
  const now = await demoNow();
  const queue = await q(
    `SELECT v.*,d.driver_name FROM v_current_facility_queue v JOIN drivers d USING(driver_id) WHERE v.facility_id=$1 ORDER BY queue_position NULLS LAST,gate_in_ts`,
    [fid],
  );
  const inDock = await q(
    `SELECT c.*,d.dock_code,s.expected_unload_min,dr.driver_name FROM facility_checkins c JOIN docks d ON d.dock_id=c.actual_dock_id JOIN shipments s USING(shipment_id) JOIN drivers dr ON dr.driver_id=s.driver_id WHERE c.facility_id=$1 AND c.dock_in_ts IS NOT NULL AND c.unload_end_ts IS NULL`,
    [fid],
  );
  const events = await q(
    `SELECT e.event_type,e.event_start_ts,e.event_end_ts${staff.isDemo ? "" : ",e.reason"},d.dock_code FROM dock_status_events e JOIN docks d USING(dock_id) WHERE d.facility_id=$1 ORDER BY event_start_ts DESC`,
    [fid],
  );
  const docks = staff.isDemo
    ? []
    : await q(`SELECT dock_id,dock_code,dock_type FROM docks WHERE facility_id=$1 ORDER BY dock_code`, [fid]);
  const canPlan = !staff.isDemo && staff.role !== "COORDINATOR";
  const expectedEnd = (row: (typeof inDock)[number]) =>
    new Date(new Date(row.unload_start_ts ?? row.dock_in_ts).getTime() + row.expected_unload_min * 60_000);
  return (
    <div className="space-y-6">
      <Flash params={sp} />
      <PageHeader
        title="Yard & docks"
        description="Know who is next, what is unloading, and which docks need attention. Record each physical change to keep capacity accurate."
        actions={<FacilityPicker facilities={facilities} current={fid} path="/yard" />}
      />
      <OperationalSummary
        items={[
          { label: "Waiting trucks", value: queue.length, icon: Truck, tone: "amber" },
          { label: "Unloading now", value: inDock.length, icon: Warehouse, tone: "teal" },
          {
            label: "Past expected finish",
            value: inDock.filter((row) => expectedEnd(row) < now).length,
            icon: Hourglass,
            tone: "amber",
          },
          { label: "Operational time", value: `${hhmm(now)} IST`, icon: Clock3 },
        ]}
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card
          title="Waiting for a dock"
          subtitle="Ordered by the yard queue, earliest check-in first where no position is assigned."
        >
          {!queue.length ? (
            <EmptyState
              icon={Truck}
              title="The waiting area is clear"
              body="A truck appears here after its arrival is recorded."
            />
          ) : (
            <ol className="space-y-4">
              {queue.map((row, index) => (
                <li key={row.shipment_id} className="rounded-xl border border-slate-200 p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-sm font-semibold text-slate-600">
                      {row.queue_position ?? index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <A href={`/shipments/${row.shipment_id}`}>{row.shipment_id}</A>
                        <Badge>{row.priority_code}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-slate-500">{row.driver_name}</p>
                    </div>
                    <Badge>{row.queue_state}</Badge>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-sm">
                    <div>
                      <dt className="text-slate-500">Checked in</dt>
                      <dd className="mt-1 font-medium text-[#0E1832]">
                        {hhmm(row.gate_in_ts)} IST{" "}
                        <span className="font-normal text-slate-500">
                          · {String(row.arrival_state ?? "").toLowerCase()}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Needs</dt>
                      <dd className="mt-1 font-medium capitalize text-[#0E1832]">
                        {row.required_dock_type.toLowerCase()} · {row.expected_unload_min} min
                      </dd>
                    </div>
                  </dl>
                  {canPlan && (
                    <form
                      action={recordCheckinAction}
                      className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4"
                    >
                      <input type="hidden" name="shipment_id" value={row.shipment_id} />
                      <input type="hidden" name="event" value="DOCK_IN" />
                      <input type="hidden" name="back" value={back} />
                      <label className="min-w-36 flex-1">
                        <span className="sr-only">Choose a dock for {row.shipment_id}</span>
                        <select name="dock_id" required defaultValue="" className={inputCls}>
                          <option value="" disabled>
                            Choose a dock
                          </option>
                          {docks.map((dock) => (
                            <option key={dock.dock_id} value={dock.dock_id}>
                              {dock.dock_code} · {dock.dock_type.toLowerCase()}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Btn>Record dock-in</Btn>
                    </form>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card title="Unloading now" subtitle="A dock stays occupied until unloading is recorded as complete.">
          {!inDock.length ? (
            <EmptyState
              icon={Warehouse}
              title="No unloading in progress"
              body="A truck appears here once a safe dock assignment is recorded."
            />
          ) : (
            <ul className="space-y-4">
              {inDock.map((row) => {
                const end = expectedEnd(row),
                  overrun = end < now;
                return (
                  <li
                    key={row.shipment_id}
                    className={`rounded-xl border p-5 ${overrun ? "border-amber-200 bg-amber-50/40" : "border-teal-100 bg-teal-50/30"}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xl font-semibold text-[#0E1832]">Dock {row.dock_code}</p>
                      <Badge tone={overrun ? "warning" : "success"}>
                        {overrun ? "Past expected finish" : "Unloading"}
                      </Badge>
                    </div>
                    <p className="mt-3">
                      <A href={`/shipments/${row.shipment_id}`}>{row.shipment_id}</A>
                      <span className="ml-2 text-sm text-slate-500">{row.driver_name}</span>
                    </p>
                    <div className="mt-4 grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <p className="text-slate-500">Started</p>
                        <p className="mt-1 font-semibold text-[#0E1832]">
                          {hhmm(row.unload_start_ts ?? row.dock_in_ts)} IST
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Expected finish</p>
                        <p className="mt-1 font-semibold text-[#0E1832]">{hhmm(end)} IST</p>
                      </div>
                    </div>
                    {canPlan && (
                      <form action={recordCheckinAction} className="mt-5">
                        <input type="hidden" name="shipment_id" value={row.shipment_id} />
                        <input type="hidden" name="event" value="UNLOAD_DONE" />
                        <input type="hidden" name="back" value={back} />
                        <Btn tone="ghost" className="w-full">
                          Record unloading complete
                        </Btn>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
      {canPlan && (
        <Card title="Report a dock change" subtitle="Record a breakdown, planned maintenance, a block or a reopening.">
          <form action={dockEventAction} className="grid items-end gap-4 text-sm sm:grid-cols-2 xl:grid-cols-6">
            <input type="hidden" name="back" value={back} />
            <label className="font-medium text-slate-600">
              Dock
              <select name="dock_id" className={`${inputCls} mt-2`}>
                {docks.map((dock) => (
                  <option key={dock.dock_id} value={dock.dock_id}>
                    {dock.dock_code} · {dock.dock_type.toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
            <label className="font-medium text-slate-600">
              What changed?
              <select name="event_type" className={`${inputCls} mt-2`}>
                <option value="BREAKDOWN">Breakdown</option>
                <option value="MAINTENANCE">Maintenance</option>
                <option value="MANUAL_BLOCK">Manual block</option>
                <option value="REOPENED">Reopened</option>
                <option value="CAPACITY_REDUCTION">Reduced capacity</option>
              </select>
            </label>
            <label className="font-medium text-slate-600">
              From · IST
              <input name="start" type="time" required defaultValue={hhmm(now)} className={`${inputCls} mt-2`} />
            </label>
            <label className="font-medium text-slate-600">
              Until · IST
              <input name="end" type="time" className={`${inputCls} mt-2`} />
            </label>
            <label className="font-medium text-slate-600">
              Reason
              <input name="reason" required className={`${inputCls} mt-2`} placeholder="Dock leveller failure" />
            </label>
            <Btn>Save dock event</Btn>
          </form>
          <p className="mt-4 text-sm text-slate-500">
            Overlapping commitments are flagged for review. No truck is moved automatically.
          </p>
        </Card>
      )}
      <Card title="Dock event history" subtitle="Availability changes recorded at this facility.">
        <Table
          head={["Dock", "Change", "From · IST", "Until · IST", ...(staff.isDemo ? [] : ["Reason"])]}
          empty="No dock changes have been recorded."
          rows={events.map((event) => [
            event.dock_code,
            <Badge key="status" tone={event.event_type === "REOPENED" ? "success" : "warning"}>
              {String(event.event_type).toLowerCase().replaceAll("_", " ")}
            </Badge>,
            hhmm(event.event_start_ts),
            event.event_end_ts ? hhmm(event.event_end_ts) : "Until reopened",
            ...(staff.isDemo ? [] : [event.reason]),
          ])}
        />
      </Card>
      <WorkspaceNote title="Physical progress comes first.">
        An overrun still occupies its dock. A planner must record completion before that dock is treated as free.
      </WorkspaceNote>
    </div>
  );
}
