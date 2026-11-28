import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { demoNow, hhmm } from "@/domain/clock";
import { dockEventAction, recordCheckinAction } from "@/app/actions";
import { A, Badge, Btn, Card, FacilityPicker, Flash, PageHeader, Table } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Yard({ searchParams }: PageProps<"/yard">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const facilities = await q<{ facility_id: string; facility_name: string }>(`SELECT facility_id, facility_name FROM facilities WHERE facility_id = ANY($1) ORDER BY facility_id DESC`, [staff.facilities]);
  const fid = facilities.find((f) => f.facility_id === sp.facility)?.facility_id ?? facilities[0]?.facility_id;
  const back = `/yard?facility=${fid}`;
  const now = await demoNow();
  const queue = await q(`SELECT * FROM v_current_facility_queue WHERE facility_id = $1 ORDER BY queue_position NULLS LAST, gate_in_ts`, [fid]);
  const inDock = await q(`SELECT c.*, d.dock_code, s.expected_unload_min FROM facility_checkins c JOIN docks d ON d.dock_id = c.actual_dock_id JOIN shipments s USING(shipment_id)
                           WHERE c.facility_id = $1 AND c.dock_in_ts IS NOT NULL AND c.unload_end_ts IS NULL`, [fid]);
  const events = await q(`SELECT e.event_type, e.event_start_ts, e.event_end_ts${staff.isDemo ? "" : ", e.reason"}, d.dock_code FROM dock_status_events e JOIN docks d USING(dock_id) WHERE d.facility_id = $1 ORDER BY event_start_ts DESC`, [fid]);
  const docks = staff.isDemo ? [] : await q(`SELECT dock_id, dock_code, dock_type FROM docks WHERE facility_id = $1 ORDER BY dock_code`, [fid]);
  const canPlan = !staff.isDemo && staff.role !== "COORDINATOR";
  return (
    <div className="space-y-4">
      <Flash params={sp} />
      <PageHeader title="Yard & docks" description={staff.isDemo ? "View waiting trucks, unloading progress and dock availability." : "Who is waiting, who is unloading, and dock outages. Record arrivals here so the plan stays accurate."}
        actions={<FacilityPicker facilities={facilities} current={fid} path="/yard" />} />
      <Card title="Waiting in the yard">
        <Table head={["#", "Shipment", "Priority", "Arrived", "State", "Need", "Action"]} empty="No trucks waiting."
          rows={queue.map((r) => [r.queue_position ?? "", <A key="s" href={`/shipments/${r.shipment_id}`}>{r.shipment_id}</A>, <Badge key="p">{r.priority_code}</Badge>,
            `${hhmm(r.gate_in_ts)} (${(r.arrival_state ?? "").toLowerCase()})`, r.queue_state, `${r.required_dock_type} ${r.expected_unload_min}m`,
            canPlan ? <form key="f" action={recordCheckinAction} className="flex gap-1"><input type="hidden" name="shipment_id" value={r.shipment_id} /><input type="hidden" name="event" value="DOCK_IN" /><input type="hidden" name="back" value={back} />
              <select name="dock_id" aria-label="Dock" className="rounded border px-1 text-sm">{docks.map((d) => <option key={d.dock_id} value={d.dock_id}>{d.dock_code}</option>)}</select><Btn tone="ghost">Dock-in</Btn></form> : ""])} />
      </Card>
      <Card title="On a dock now">
        <Table head={["Dock", "Shipment", "Unloading since", "Expected", "Action"]} empty="No trucks on docks."
          rows={inDock.map((r) => {
            const expectedEnd = new Date(new Date(r.unload_start_ts ?? r.dock_in_ts).getTime() + r.expected_unload_min * 60_000);
            return [r.dock_code, <A key="s" href={`/shipments/${r.shipment_id}`}>{r.shipment_id}</A>, hhmm(r.unload_start_ts ?? r.dock_in_ts),
              <span key="e">{hhmm(expectedEnd)} {expectedEnd < now && <Badge tone="red">overrun</Badge>}</span>,
              canPlan ? <form key="f" action={recordCheckinAction}><input type="hidden" name="shipment_id" value={r.shipment_id} /><input type="hidden" name="event" value="UNLOAD_DONE" /><input type="hidden" name="back" value={back} /><Btn tone="ghost">Unloading complete</Btn></form> : ""];
          })} />
      </Card>
      {canPlan && (
        <Card title="Log a breakdown, maintenance or block">
          <form action={dockEventAction} className="flex flex-wrap items-end gap-2 text-sm">
            <input type="hidden" name="back" value={back} />
            <label>Dock <select name="dock_id" className="ml-1 rounded border px-1 py-1">{docks.map((d) => <option key={d.dock_id} value={d.dock_id}>{d.dock_code} ({d.dock_type.toLowerCase()})</option>)}</select></label>
            <label>Type <select name="event_type" className="ml-1 rounded border px-1 py-1"><option>BREAKDOWN</option><option>MAINTENANCE</option><option>MANUAL_BLOCK</option><option>REOPENED</option><option>CAPACITY_REDUCTION</option></select></label>
            <label>From <input name="start" type="time" required defaultValue={hhmm(now)} className="ml-1 rounded border px-1 py-1" /></label>
            <label>Until <input name="end" type="time" className="ml-1 rounded border px-1 py-1" /></label>
            <label>Reason <input name="reason" required className="ml-1 rounded border px-2 py-1" placeholder="Dock leveller failure" /></label>
            <Btn>Log event</Btn>
          </form>
          <p className="mt-2 text-xs text-slate-500">Commitments that overlap the outage become exception cases for re-planning; nothing is moved automatically.</p>
        </Card>
      )}
      <Card title="Dock events">
        <Table head={["Dock", "Type", "From", "Until", ...(staff.isDemo ? [] : ["Reason"])]} rows={events.map((e) => [e.dock_code, <Badge key="t" tone={e.event_type === "REOPENED" ? "green" : "red"}>{e.event_type}</Badge>, hhmm(e.event_start_ts), e.event_end_ts ? hhmm(e.event_end_ts) : "open-ended", ...(staff.isDemo ? [] : [e.reason])])} />
      </Card>
    </div>
  );
}
