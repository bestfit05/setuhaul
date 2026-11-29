import Link from "next/link";
import { Package, Search, Truck, Warehouse, Timer } from "lucide-react";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { hhmm } from "@/domain/clock";
import { A, Badge, Btn, Card, FacilityPicker, Flash, PageHeader, Table, inputCls } from "@/components/ui";
import { OperationalSummary, WorkspaceTabs } from "@/features/operations/workspace";

export const dynamic = "force-dynamic";
const single = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");
export default async function Shipments({ searchParams }: PageProps<"/shipments">) {
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const facilities = await q<{ facility_id: string; facility_name: string }>(
    `SELECT facility_id, facility_name FROM facilities WHERE facility_id = ANY($1) ORDER BY facility_id DESC`,
    [staff.facilities],
  );
  const fid = facilities.find((f) => f.facility_id === sp.facility)?.facility_id ?? facilities[0]?.facility_id;
  const rows = await q(
    `SELECT v.*, s.order_reference, d.driver_name,
    (SELECT status FROM booking_requests br WHERE br.shipment_id=v.shipment_id ORDER BY created_at DESC LIMIT 1) AS last_request
    FROM v_inbound_operational_state v JOIN shipments s USING(shipment_id) JOIN drivers d ON d.driver_id=v.driver_id
    WHERE v.destination_facility_id=$1 ORDER BY v.effective_eta_ts`,
    [fid],
  );
  const groups = [
    { id: "all", label: "All shipments", matches: () => true },
    { id: "arriving", label: "On the way", matches: (status: string) => ["IN_TRANSIT", "AT_GATE"].includes(status) },
    { id: "waiting", label: "Waiting", matches: (status: string) => status === "WAITING" },
    { id: "unloading", label: "Unloading", matches: (status: string) => status === "IN_DOCK" },
    { id: "closed", label: "Closed", matches: (status: string) => ["COMPLETED", "CANCELLED"].includes(status) },
  ];
  const status = groups.find((group) => group.id === single(sp.status)) ?? groups[0];
  const query = single(sp.q).trim().slice(0, 100);
  const filtered = rows.filter(
    (row) =>
      status.matches(row.current_status) &&
      (!query ||
        [row.shipment_id, row.order_reference, row.driver_name].some((value) =>
          String(value).toLowerCase().includes(query.toLowerCase()),
        )),
  );
  const path = (state: string) =>
    `/shipments?${new URLSearchParams({ facility: fid ?? "", status: state, ...(query ? { q: query } : {}) })}`;
  return (
    <div className="space-y-6">
      <Flash params={sp} />
      <PageHeader
        title="Shipments"
        description="Find a truck, check its arrival, and see its current unloading plan. All times are IST."
        actions={<FacilityPicker facilities={facilities} current={fid ?? ""} path="/shipments" />}
      />
      <OperationalSummary
        items={[
          { label: "Inbound shipments", value: rows.length, icon: Package },
          { label: "On the way", value: rows.filter((r) => groups[1].matches(r.current_status)).length, icon: Truck },
          {
            label: "Waiting for a dock",
            value: rows.filter((r) => groups[2].matches(r.current_status)).length,
            icon: Timer,
            tone: "amber",
          },
          {
            label: "Unloading now",
            value: rows.filter((r) => groups[3].matches(r.current_status)).length,
            icon: Warehouse,
            tone: "teal",
          },
        ]}
      />
      <Card>
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-[#0E1832]">Shipment directory</h2>
              <p className="mt-1 text-sm text-slate-500">
                Open a shipment to see its appointment, arrival history and next steps.
              </p>
            </div>
            <form action="/shipments" method="get" className="flex w-full gap-2 sm:w-auto">
              <input type="hidden" name="facility" value={fid} />
              <input type="hidden" name="status" value={status.id} />
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">Search shipments, orders or drivers</span>
                <Search aria-hidden className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  name="q"
                  defaultValue={query}
                  maxLength={100}
                  placeholder="Shipment, order or driver"
                  className={`${inputCls} pl-9 sm:min-w-64`}
                />
              </label>
              <Btn type="submit">Search</Btn>
            </form>
          </div>
          <WorkspaceTabs
            label="Shipment status"
            items={groups.map((group) => ({
              href: path(group.id),
              label: group.label,
              active: group.id === status.id,
              count: rows.filter((r) => group.matches(r.current_status)).length,
            }))}
          />
          <div className="flex items-center justify-between border-t border-slate-100 pt-4 text-sm text-slate-500">
            <p>
              {filtered.length} shipment{filtered.length === 1 ? "" : "s"}
              {query ? ` matching “${query}”` : " · ordered by arrival"}
            </p>
            {(query || status.id !== "all") && (
              <Link href={`/shipments?facility=${fid}`} className="font-medium text-[#315CFC] hover:underline">
                Clear filters
              </Link>
            )}
          </div>
        </div>
      </Card>
      <Card>
        <Table
          head={["Shipment & driver", "Progress", "Arrival · IST", "Unloading needs", "Current appointment"]}
          empty="No shipments match these filters."
          emptyAction={
            <Link href={`/shipments?facility=${fid}`} className="font-medium text-[#315CFC]">
              Show all shipments
            </Link>
          }
          rows={filtered.map((r) => [
            <div key="shipment" className="min-w-48">
              <div className="flex flex-wrap items-center gap-2">
                <A href={`/shipments/${r.shipment_id}`}>{r.shipment_id}</A>
                <Badge>{r.priority_code}</Badge>
              </div>
              <p className="mt-2 text-sm font-normal text-slate-600">{r.driver_name}</p>
              <p className="mt-1 text-xs font-normal text-slate-500">{r.order_reference}</p>
            </div>,
            <div key="progress" className="space-y-2">
              <Badge>{r.current_status}</Badge>
              {r.last_request && (
                <p className="text-sm text-slate-500">
                  Request: {String(r.last_request).toLowerCase().replaceAll("_", " ")}
                </p>
              )}
            </div>,
            <div key="arrival">
              <p className="text-lg font-semibold tabular-nums text-[#0E1832]">{hhmm(r.effective_eta_ts)}</p>
              <p className="mt-1 text-sm text-slate-500">{String(r.eta_confidence).toLowerCase()} confidence</p>
            </div>,
            <div key="need">
              <p className="capitalize">
                {r.required_dock_type.toLowerCase()}
                {r.temperature_control_required ? " · refrigerated" : ""}
              </p>
              <p className="mt-1 text-sm text-slate-500">{r.expected_unload_min} min unloading</p>
            </div>,
            r.appointment_id ? (
              <div key="appointment">
                <p className="font-semibold text-[#0E1832]">
                  {r.planned_dock_code} · {hhmm(r.slot_start_ts)}
                </p>
                {r.queue_state && r.queue_state !== "NOT_QUEUED" && (
                  <p className="mt-2 text-sm text-slate-500">
                    {String(r.queue_state).toLowerCase().replaceAll("_", " ")}
                  </p>
                )}
              </div>
            ) : (
              <span key="none" className="text-sm text-slate-500">
                No current appointment
              </span>
            ),
          ])}
        />
      </Card>
    </div>
  );
}
