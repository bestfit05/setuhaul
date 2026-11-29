import {
  ArrowRight,
  CheckCircle2,
  Clock,
  MessageSquare,
  Snowflake,
  Weight,
  ClipboardCheck,
  Send,
  History,
} from "lucide-react";
import { q } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { findOptions, shipmentConstraints } from "@/domain/booking";
import { hhmm } from "@/domain/clock";
import { loadShipment } from "@/domain/shipment";
import { approveAction, proposeAction, rejectAction } from "@/app/actions";
import { A, Badge, Card, EmptyState, Flash, PageHeader, Table, inputCls, relTime } from "@/components/ui";
import { OperationalSummary, WorkspaceTabs } from "@/features/operations/workspace";
import { Submit } from "@/components/submit";

export const dynamic = "force-dynamic";

function Slot({
  label,
  dock,
  window,
  note,
  tone,
}: {
  label: string;
  dock: string;
  window: string;
  note?: string;
  tone: "old" | "new";
}) {
  return (
    <div
      className={`flex-1 rounded-lg p-3 ring-1 ring-inset ${tone === "new" ? "bg-indigo-50/60 ring-indigo-200" : "bg-slate-50 ring-slate-200"}`}
    >
      <p className="text-sm font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${tone === "new" ? "text-indigo-900" : "text-slate-700"}`}>
        {dock} <span className="font-medium">{window}</span>
      </p>
      {note && <p className="text-sm text-slate-500">{note}</p>}
    </div>
  );
}

export default async function Approvals({ searchParams }: PageProps<"/approvals">) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const canDecide = staff.role === "PLANNER" || staff.role === "ADMIN";
  const reqs = await q(
    `
    SELECT br.*, d.dock_code, s.order_reference, s.priority_code, s.destination_facility_id, s.expected_unload_min,
           s.required_dock_type, s.load_weight_kg, s.temperature_control_required, dr.driver_name, (br.expires_at > now()) AS live
      FROM booking_requests br JOIN shipments s USING(shipment_id) JOIN drivers dr ON dr.driver_id = s.driver_id
      LEFT JOIN docks d ON d.dock_id = br.dock_id
     WHERE br.status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER') AND s.destination_facility_id = ANY($1)
     -- Documented allocation order (PRD §4): priority, on site, hard to place, tighter driver deadline, earliest request, id.
     ORDER BY CASE s.priority_code WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END,
              (SELECT CASE WHEN c.gate_in_ts IS NOT NULL AND c.gate_out_ts IS NULL THEN 0 ELSE 1 END FROM facility_checkins c WHERE c.shipment_id = s.shipment_id) NULLS LAST,
              CASE WHEN s.required_dock_type IN ('REEFER','HEAVY') OR s.temperature_control_required THEN 0 ELSE 1 END,
              (SELECT latest_acceptable_ts FROM driver_exceptions e WHERE e.shipment_id = s.shipment_id AND e.latest_acceptable_ts IS NOT NULL
                ORDER BY reported_at DESC LIMIT 1) NULLS LAST,
              br.created_at, br.request_id`,
    [staff.facilities],
  );
  const recent = await q(
    `
    SELECT br.request_id, br.shipment_id, br.status, br.decision_reason, br.decided_at, d.dock_code, br.service_start
      FROM booking_requests br JOIN shipments s USING(shipment_id) LEFT JOIN docks d ON d.dock_id = br.dock_id
     WHERE br.status NOT IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER') AND s.destination_facility_id = ANY($1)
     ORDER BY br.decided_at DESC NULLS LAST LIMIT 10`,
    [staff.facilities],
  );

  const filter = sp.show === "proposed" ? "proposed" : sp.show === "all" ? "all" : "pending";
  const visibleReqs = reqs.filter(
    (request) =>
      filter === "all" ||
      (filter === "pending" ? request.status === "PENDING_APPROVAL" : request.status === "PROPOSED_TO_DRIVER"),
  );
  const cards = await Promise.all(
    visibleReqs.map(async (r) => {
      const s = (await loadShipment(r.shipment_id))!;
      const alts =
        r.request_type === "RESCHEDULE" && canDecide
          ? (
              await findOptions(r.shipment_id, { ...(await shipmentConstraints(r.shipment_id)), limit: 4 })
            ).options.filter((a) => a.slot_id !== r.slot_id)
          : [];
      return { r, s, alts };
    }),
  );

  return (
    <div className="space-y-8">
      <Flash params={sp} />
      <PageHeader
        title="Booking approvals"
        description="Compare the current promise with the driver’s request. Approval always rechecks the dock before changing the appointment."
      />
      <OperationalSummary
        items={[
          {
            label: "Waiting for your decision",
            value: reqs.filter((request) => request.status === "PENDING_APPROVAL" && request.live).length,
            icon: ClipboardCheck,
            tone: "amber",
          },
          {
            label: "Awaiting driver acceptance",
            value: reqs.filter((request) => request.status === "PROPOSED_TO_DRIVER" && request.live).length,
            icon: Send,
          },
          { label: "Expired holds", value: reqs.filter((request) => !request.live).length, icon: Clock },
          { label: "Recent decisions shown", value: recent.length, icon: History, tone: "teal" },
        ]}
      />
      <WorkspaceTabs
        label="Approval queue"
        items={[
          {
            href: "/approvals",
            label: "Needs a decision",
            active: filter === "pending",
            count: reqs.filter((request) => request.status === "PENDING_APPROVAL").length,
          },
          {
            href: "/approvals?show=proposed",
            label: "Waiting for driver",
            active: filter === "proposed",
            count: reqs.filter((request) => request.status === "PROPOSED_TO_DRIVER").length,
          },
          { href: "/approvals?show=all", label: "All requests", active: filter === "all", count: reqs.length },
        ]}
      />

      {!cards.length && (
        <Card>
          <EmptyState
            icon={CheckCircle2}
            title="No requests in this queue"
            body="A driver’s selected replacement appears here for review. Browsing suggestions alone does not create a request."
          />
        </Card>
      )}

      <div className="space-y-4">
        {cards.map(({ r, s, alts }) => (
          <article
            key={r.request_id}
            className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
          >
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-6 py-5">
              <h2 className="text-lg font-semibold text-slate-900">{r.driver_name}</h2>
              <span className="text-sm text-slate-500">
                {r.order_reference} · {r.shipment_id}
              </span>
              <span className="flex-1" />
              <Badge>{r.priority_code}</Badge>
              <Badge>{r.status}</Badge>
              <span
                className={`inline-flex items-center gap-1 text-sm font-medium ${r.live ? "text-amber-700" : "text-rose-700"}`}
              >
                <Clock aria-hidden className="h-3.5 w-3.5" />{" "}
                {r.live ? `Hold ends ${relTime(r.expires_at)}` : "Hold expired"}
              </span>
            </header>

            <div className="grid gap-5 px-6 py-6 lg:grid-cols-[1fr_auto]">
              <div className="space-y-3">
                {r.request_type === "CANCEL" ? (
                  <Slot
                    label="Cancel booking"
                    dock={s.appointment?.dock_code ?? "—"}
                    tone="old"
                    window={s.appointment ? `${hhmm(s.appointment.start)}–${hhmm(s.appointment.end)}` : ""}
                    note={r.reason ?? undefined}
                  />
                ) : (
                  <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                    <Slot
                      label="Current booking"
                      tone="old"
                      dock={s.appointment?.dock_code ?? "None"}
                      window={s.appointment ? `${hhmm(s.appointment.start)}–${hhmm(s.appointment.end)}` : ""}
                      note={s.appointment ? "stays valid until you approve" : undefined}
                    />
                    <ArrowRight aria-hidden className="mx-auto h-5 w-5 shrink-0 rotate-90 text-slate-400 sm:rotate-0" />
                    <Slot
                      label="Requested"
                      tone="new"
                      dock={r.dock_code}
                      window={`${hhmm(r.service_start)}–${hhmm(r.service_end)}`}
                      note={`fits a ${r.expected_unload_min}-min unload`}
                    />
                  </div>
                )}
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
                  <span>
                    Arrives <b className="text-slate-900">{hhmm(s.effective_eta)}</b>{" "}
                    <span className="text-slate-500">
                      ({s.eta_confidence.toLowerCase()} confidence,{" "}
                      {s.eta_source === "DRIVER_DECLARED" ? "from driver" : "from plan"})
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Weight aria-hidden className="h-3.5 w-3.5" /> {Number(r.load_weight_kg).toLocaleString("en-IN")} kg
                    · {r.required_dock_type.toLowerCase()} dock
                  </span>
                  {r.temperature_control_required && (
                    <span className="inline-flex items-center gap-1 text-sky-700">
                      <Snowflake aria-hidden className="h-3.5 w-3.5" /> Refrigerated
                    </span>
                  )}
                  {r.thread_id && (
                    <A href={`/inbox/${r.thread_id}`}>
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare aria-hidden className="h-3.5 w-3.5" /> Conversation
                      </span>
                    </A>
                  )}
                </div>
              </div>

              {canDecide && r.status === "PENDING_APPROVAL" && (
                <div className="flex flex-col gap-2 lg:w-64">
                  <form action={approveAction}>
                    <input type="hidden" name="request_id" value={r.request_id} />
                    <>
                      {r.live ? (
                        <Submit tone="success" size="lg" className="w-full" pending="Rechecking capacity…">
                          Recheck & approve
                        </Submit>
                      ) : (
                        <p
                          role="status"
                          className="rounded-xl bg-amber-50 px-4 py-3 text-center text-sm font-medium text-amber-900"
                        >
                          Hold expired · refresh options before approval
                        </p>
                      )}
                    </>
                  </form>
                  <details className="group rounded-lg ring-1 ring-inset ring-slate-200 open:bg-slate-50">
                    <summary className="cursor-pointer list-none rounded-lg px-3 py-2 text-center text-sm font-medium text-rose-700 hover:bg-rose-50">
                      Reject…
                    </summary>
                    <form action={rejectAction} className="space-y-2 p-3 pt-1">
                      <input type="hidden" name="request_id" value={r.request_id} />
                      <label className="block text-sm font-medium text-slate-600">
                        Reason (sent to the driver)
                        <input
                          name="reason"
                          required
                          className={`${inputCls} mt-1`}
                          placeholder="No unloading crew at 12:00"
                        />
                      </label>
                      <Submit tone="danger" size="sm" className="w-full">
                        Reject request
                      </Submit>
                    </form>
                  </details>
                  {alts.length > 0 && (
                    <details className="rounded-lg ring-1 ring-inset ring-slate-200 open:bg-slate-50">
                      <summary className="cursor-pointer list-none rounded-lg px-3 py-2 text-center text-sm font-medium text-slate-700 hover:bg-slate-100">
                        Suggest another slot…
                      </summary>
                      <form action={proposeAction} className="space-y-2 p-3 pt-1">
                        <input type="hidden" name="shipment_id" value={r.shipment_id} />
                        <select name="slot_id" aria-label="Alternative slot" className={inputCls}>
                          {alts.map((a) => (
                            <option key={a.slot_id} value={a.slot_id}>
                              {a.label}
                            </option>
                          ))}
                        </select>
                        <Submit tone="ghost" size="sm" className="w-full">
                          Send to driver
                        </Submit>
                        <p className="text-sm text-slate-500">The driver must reply YES before it&apos;s booked.</p>
                      </form>
                    </details>
                  )}
                </div>
              )}
              {r.status === "PROPOSED_TO_DRIVER" && (
                <p className="self-center rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-800 lg:w-64">
                  Waiting for the driver to accept your suggestion.
                </p>
              )}
            </div>
          </article>
        ))}
      </div>

      <Card title="Recently decided">
        <Table
          head={["Shipment", "Outcome", "Slot", "Reason", "When"]}
          empty="No decisions yet"
          rows={recent.map((r) => [
            <A key="s" href={`/shipments/${r.shipment_id}`}>
              {r.shipment_id}
            </A>,
            <Badge key="b">{r.status}</Badge>,
            r.dock_code ? `${r.dock_code} ${hhmm(r.service_start)}` : "—",
            <span key="r" className="text-slate-500">
              {r.decision_reason ?? ""}
            </span>,
            relTime(r.decided_at),
          ])}
        />
      </Card>
    </div>
  );
}
