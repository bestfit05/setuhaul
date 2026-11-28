import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { hhmm } from "@/domain/clock";
import { A, Badge, Card, FacilityPicker, Flash, PageHeader, Table } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Shipments({ searchParams }: PageProps<"/shipments">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const facilities = await q<{ facility_id: string; facility_name: string }>(`SELECT facility_id, facility_name FROM facilities WHERE facility_id = ANY($1) ORDER BY facility_id DESC`, [staff.facilities]);
  const fid = facilities.find((f) => f.facility_id === sp.facility)?.facility_id ?? facilities[0]?.facility_id;
  const rows = await q(`SELECT v.*, s.order_reference, d.driver_name,
                               (SELECT status FROM booking_requests br WHERE br.shipment_id = v.shipment_id ORDER BY created_at DESC LIMIT 1) AS last_request
                          FROM v_inbound_operational_state v JOIN shipments s USING(shipment_id) JOIN drivers d ON d.driver_id = v.driver_id
                         WHERE v.destination_facility_id = $1 ORDER BY v.effective_eta_ts`, [fid]);
  return (
    <div className="space-y-4">
      <Flash params={sp} />
      <PageHeader title="Shipments" description={staff.isDemo ? "Explore trucks heading to this facility, their expected arrivals and appointment history." : "Every truck heading to this facility, earliest arrival first. Click a shipment for its full history and actions."}
        actions={<FacilityPicker facilities={facilities} current={fid} path="/shipments" />} />
      <Card>
        <Table head={["Shipment", "Driver", "Priority", "Status", "Dock needed", "Arrives", "Booking", "Yard", "Latest request"]}
          rows={rows.map((r) => [<A key="s" href={`/shipments/${r.shipment_id}`}>{r.shipment_id}</A>, r.driver_name, <Badge key="p">{r.priority_code}</Badge>,
            <Badge key="st">{r.current_status}</Badge>, `${r.required_dock_type.toLowerCase()}${r.temperature_control_required ? " · refrigerated" : ""} · ${r.expected_unload_min} min`,
            <span key="e">{hhmm(r.effective_eta_ts)} <span className="text-xs text-slate-500">{r.eta_confidence.toLowerCase()}</span></span>,
            r.appointment_id ? `${r.planned_dock_code} ${hhmm(r.slot_start_ts)}` : <span key="n" className="text-slate-400">none</span>,
            r.queue_state && r.queue_state !== "NOT_QUEUED" ? <Badge key="q">{r.queue_state}</Badge> : <span key="y" className="text-slate-400">—</span>,
            r.last_request ? <Badge key="r">{r.last_request}</Badge> : <span key="l" className="text-slate-400">—</span>])} />
      </Card>
    </div>
  );
}
