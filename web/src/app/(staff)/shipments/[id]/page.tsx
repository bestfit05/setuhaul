import { notFound } from "next/navigation";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { hhmm } from "@/domain/clock";
import { findOptions, shipmentConstraints } from "@/domain/booking";
import { loadShipment, shipmentView } from "@/domain/shipment";
import { proposeAction, recordCheckinAction } from "@/app/actions";
import { A, Badge, Btn, Card, Flash, PageHeader, Table } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function ShipmentDetail({ params, searchParams }: PageProps<"/shipments/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const s = await loadShipment(id);
  if (!s) notFound();
  if (!staff.facilities.includes(s.facility_id)) return <p role="alert">This shipment is outside your facility scope.</p>;
  const v = shipmentView(s);
  const appts = await q(`SELECT a.appointment_id, a.appointment_status, a.is_current, a.booking_source, a.replaced_appointment_id,
                          ${staff.isDemo ? "NULL::text AS cancellation_reason" : "a.cancellation_reason"}, d.dock_code, sl.slot_start_ts, sl.slot_end_ts FROM appointments a JOIN appointment_slots sl USING(slot_id) JOIN docks d ON d.dock_id = sl.dock_id
                          WHERE a.shipment_id = $1 ORDER BY a.booked_at`, [id]);
  const etas = await q(`SELECT declared_eta_ts, source_type, confidence_code${staff.isDemo ? "" : ", delay_reason_code, note"} FROM eta_updates WHERE shipment_id = $1 ORDER BY created_at`, [id]);
  const reqs = await q(`SELECT br.request_id, br.request_type, br.status, br.service_start, br.service_end, d.dock_code
                          ${staff.isDemo ? "" : ", br.requested_by, br.decision_reason"}
                          FROM booking_requests br LEFT JOIN docks d ON d.dock_id = br.dock_id WHERE shipment_id = $1 ORDER BY created_at`, [id]);
  const threads = staff.isDemo ? [] : await q(`SELECT thread_id, thread_status, opened_at FROM chat_threads WHERE shipment_id = $1 ORDER BY opened_at`, [id]);
  const docks = staff.isDemo ? [] : await q(`SELECT dock_id, dock_code FROM docks WHERE facility_id = $1 ORDER BY dock_code`, [s.facility_id]);
  const opts = staff.isDemo ? [] : (await findOptions(id, { ...(await shipmentConstraints(id)), limit: 4 })).options;
  const canPlan = !staff.isDemo && staff.role !== "COORDINATOR";
  const backTo = `/shipments/${id}`;
  return (
    <div className="space-y-4">
      <Flash params={sp} />
      <PageHeader title={`${v.order_reference}`} description={<>{id} · {v.destination} · <Badge>{v.status}</Badge> <Badge>{v.priority}</Badge></>} />
      <Card title="Current state">
        <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          {Object.entries({ Destination: v.destination, Status: v.status, Priority: v.priority, "Dock need": `${v.required_dock_type}${v.temperature_control ? " (reefer)" : ""}`,
            Load: `${v.load_weight_kg} kg · ${v.expected_unload_min} min`, "Latest ETA": `${v.latest_eta} · ${v.eta_source} · ${v.eta_confidence}`,
            Appointment: v.current_appointment ? `${v.current_appointment.dock} ${v.current_appointment.window} (${v.current_appointment.status})` : "none",
            Yard: v.yard_state ?? "not arrived" }).map(([k, val]) => <div key={k}><dt className="text-slate-500">{k}</dt><dd>{String(val)}</dd></div>)}
        </dl>
      </Card>
      {canPlan && (
        <Card title="Record what happened (planner)">
          <div className="flex flex-wrap gap-3">
            <form action={recordCheckinAction}><input type="hidden" name="shipment_id" value={id} /><input type="hidden" name="event" value="GATE_IN" /><input type="hidden" name="back" value={backTo} /><Btn tone="ghost">Gate-in now</Btn></form>
            <form action={recordCheckinAction} className="flex gap-1"><input type="hidden" name="shipment_id" value={id} /><input type="hidden" name="event" value="DOCK_IN" /><input type="hidden" name="back" value={backTo} />
              <select name="dock_id" aria-label="Dock" className="rounded border border-slate-300 px-1 text-sm">{docks.map((d) => <option key={d.dock_id} value={d.dock_id}>{d.dock_code}</option>)}</select>
              <Btn tone="ghost">Dock-in now</Btn></form>
            <form action={recordCheckinAction}><input type="hidden" name="shipment_id" value={id} /><input type="hidden" name="event" value="UNLOAD_DONE" /><input type="hidden" name="back" value={backTo} /><Btn tone="ghost">Unloading complete</Btn></form>
          </div>
          {opts.length > 0 && (
            <form action={proposeAction} className="mt-3 flex items-end gap-2">
              <input type="hidden" name="shipment_id" value={id} /><input type="hidden" name="back" value={backTo} />
              <label className="text-sm">Propose a slot to the driver
                <select name="slot_id" className="ml-1 rounded border border-slate-300 px-2 py-1">{opts.map((o) => <option key={o.slot_id} value={o.slot_id}>{o.label} · {o.why}</option>)}</select>
              </label>
              <Btn tone="ghost">Send proposal</Btn>
            </form>
          )}
        </Card>
      )}
      <Card title="Appointment history">
        <Table head={["Appointment", "Status", "Current", "Slot", "Source", "Replaces", ...(staff.isDemo ? [] : ["Reason"])]}
          rows={appts.map((a) => [a.appointment_id, <Badge key="s">{a.appointment_status}</Badge>, a.is_current ? "yes" : "no", `${a.dock_code} ${hhmm(a.slot_start_ts)}`, a.booking_source, a.replaced_appointment_id ?? "", ...(staff.isDemo ? [] : [a.cancellation_reason ?? ""])])} />
      </Card>
      <Card title="Booking requests">
        <Table head={["Request", "Type", "Status", "Slot", ...(staff.isDemo ? [] : ["By", "Decision"])]}
          rows={reqs.map((r) => [r.request_id, r.request_type, <Badge key="s">{r.status}</Badge>, r.dock_code ? `${r.dock_code} ${hhmm(r.service_start)}–${hhmm(r.service_end)}` : "", ...(staff.isDemo ? [] : [r.requested_by, r.decision_reason ?? ""])])} />
      </Card>
      <Card title="ETA updates">
        <Table head={["Declared", "Source", "Confidence", ...(staff.isDemo ? [] : ["Reason", "Note"])]} rows={etas.map((e) => [hhmm(e.declared_eta_ts), e.source_type, e.confidence_code, ...(staff.isDemo ? [] : [e.delay_reason_code ?? "", e.note ?? ""])])} />
      </Card>
      {!staff.isDemo && <Card title="Conversations">
        <Table head={["Thread", "Status", "Opened"]} rows={threads.map((t) => [<A key="t" href={`/inbox/${t.thread_id}`}>{t.thread_id}</A>, <Badge key="s">{t.thread_status}</Badge>, hhmm(t.opened_at)])} />
      </Card>}
    </div>
  );
}
