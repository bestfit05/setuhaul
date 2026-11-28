import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { demoNow, hhmm } from "@/domain/clock";
import { loadFacilityState } from "@/domain/feasibility";
import { Card, FacilityPicker, Flash, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

const START_H = 6, END_H = 22, SPAN = (END_H - START_H) * 60;
function pos(d: Date) {
  const ist = new Date(d.getTime() + 330 * 60_000);
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes() - START_H * 60;
  return Math.min(100, Math.max(0, (m / SPAN) * 100));
}

export default async function Schedule({ searchParams }: PageProps<"/schedule">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const facilities = await q<{ facility_id: string; facility_name: string }>(`SELECT facility_id, facility_name FROM facilities WHERE facility_id = ANY($1) ORDER BY facility_id DESC`, [staff.facilities]);
  const fid = facilities.find((f) => f.facility_id === sp.facility)?.facility_id ?? facilities[0]?.facility_id;
  if (!fid) return <p>No facility in your scope.</p>;
  const now = await demoNow();
  const st = await loadFacilityState(fid, now);
  const rsv = await q(`SELECT r.dock_id, r.kind, r.during, lower(r.during) s, upper(r.during) e, r.shipment_id, r.request_id, r.appointment_id, r.legacy_interval,
                              a.appointment_status, br.status AS request_status
                         FROM reservations r JOIN docks d ON d.dock_id = r.dock_id
                         LEFT JOIN appointments a ON a.appointment_id = r.appointment_id
                         LEFT JOIN booking_requests br ON br.request_id = r.request_id
                        WHERE d.facility_id = $1 AND r.status = 'ACTIVE' AND (r.expires_at IS NULL OR r.expires_at > now())`, [fid]);
  const hours = Array.from({ length: END_H - START_H + 1 }, (_, i) => START_H + i);
  return (
    <div className="space-y-4">
      <Flash params={sp} />
      <PageHeader title="Dock timeline" description="Every dock for Tuesday 4 August. Hover a block for details, or click it to open the shipment."
        actions={<FacilityPicker facilities={facilities} current={fid} path="/schedule" />} />
      <Card>
        <div className="mb-2 flex flex-wrap gap-3 text-xs">
          <span><span className="mr-1 inline-block h-3 w-3 rounded bg-emerald-600" />Confirmed booking</span>
          <span><span className="mr-1 inline-block h-3 w-3 rounded bg-amber-400" />Pending request / held</span>
          <span><span className="mr-1 inline-block h-3 w-3 rounded bg-purple-400" />Proposed to driver</span>
          <span><span className="mr-1 inline-block h-3 w-3 rounded bg-blue-500" />Truck on dock (actual)</span>
          <span><span className="mr-1 inline-block h-3 w-3 rounded bg-red-300" />Outage</span>
          <span><span className="mr-1 inline-block h-3 w-0.5 bg-red-600" />Demo now {hhmm(now)}</span>
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-[900px]">
            <div className="relative ml-24 h-5 text-[10px] text-slate-500">
              {hours.map((h) => <span key={h} className="absolute -translate-x-1/2" style={{ left: `${((h - START_H) * 60 / SPAN) * 100}%` }}>{String(h).padStart(2, "0")}:00</span>)}
            </div>
            {[...st.docks.values()].sort((a, b) => a.dock_code.localeCompare(b.dock_code)).map((d) => (
              <div key={d.dock_id} className="flex items-center border-t border-slate-100 py-1">
                <div className="w-24 shrink-0 text-sm"><b>{d.dock_code}</b> <span className="text-xs text-slate-500">{d.dock_type.toLowerCase()}</span></div>
                <div className="relative h-9 flex-1 rounded bg-slate-50" role="list" aria-label={`Dock ${d.dock_code}`}>
                  {(st.slotsByDock.get(d.dock_id) ?? []).map((s) => (
                    <div key={s.slot_id} className={`absolute top-0 h-full border-l ${s.status === "OPEN" ? "border-slate-200" : "border-slate-300 bg-slate-200/70"}`}
                      style={{ left: `${pos(s.start)}%`, width: `${pos(s.end) - pos(s.start)}%` }} title={`${s.slot_id} ${hhmm(s.start)} ${s.status}`} />
                  ))}
                  {(st.outages.get(d.dock_id) ?? []).map((o, i) => (
                    <div key={`o${i}`} role="listitem" className="absolute top-0 h-full bg-red-300/70" style={{ left: `${pos(o.start)}%`, width: `${pos(o.end) - pos(o.start)}%` }}
                      title={`${o.type} ${hhmm(o.start)}-${hhmm(o.end)}`} />
                  ))}
                  {rsv.filter((r) => r.dock_id === d.dock_id).map((r) => {
                    const color = r.kind === "BOOKING" ? "bg-emerald-600" : r.request_status === "PROPOSED_TO_DRIVER" ? "bg-purple-400" : "bg-amber-400";
                    return (
                      <a key={r.request_id ?? r.appointment_id} role="listitem" href={`/shipments/${r.shipment_id}`}
                        className={`absolute top-1 flex h-7 items-center overflow-hidden rounded px-1 text-[11px] font-medium text-white ${color}`}
                        style={{ left: `${pos(new Date(r.s))}%`, width: `${pos(new Date(r.e)) - pos(new Date(r.s))}%` }}
                        title={`${r.shipment_id} ${hhmm(r.s)}-${hhmm(r.e)} ${r.kind}${r.legacy_interval ? " (seed slot window)" : ""}`}>
                        {r.shipment_id.replace("SHP", "")}{r.appointment_status === "IN_PROGRESS" ? "*" : ""}
                      </a>
                    );
                  })}
                  {(st.occupancy.get(d.dock_id) ?? []).map((o) => (
                    <div key={o.shipment_id} className="absolute bottom-0 h-1.5 rounded bg-blue-500" style={{ left: `${pos(o.start)}%`, width: `${pos(o.end) - pos(o.start)}%` }}
                      title={`${o.shipment_id} physically on dock until ~${hhmm(o.end)}`} />
                  ))}
                  <div className="absolute top-0 h-full w-0.5 bg-red-600" style={{ left: `${pos(now)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </Card>
      <p className="text-xs text-slate-500">Seed bookings occupy their original slot window; new bookings occupy their true unload interval. Expired holds are not shown and never block capacity.</p>
    </div>
  );
}
