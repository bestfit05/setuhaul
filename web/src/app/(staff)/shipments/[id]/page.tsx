import Link from "next/link";
import { Check, Clock3, Truck, Warehouse } from "lucide-react";
import { notFound } from "next/navigation";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { hhmm } from "@/domain/clock";
import { findOptions, shipmentConstraints } from "@/domain/booking";
import { loadShipment, shipmentView } from "@/domain/shipment";
import { proposeAction, recordCheckinAction } from "@/app/actions";
import { A, Badge, Btn, Card, Flash, PageHeader, Table, inputCls } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function ShipmentDetail({ params, searchParams }: PageProps<"/shipments/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireWorkspaceAccess();
  const s = await loadShipment(id);
  if (!s) notFound();
  if (!staff.facilities.includes(s.facility_id))
    return <p role="alert">This shipment is outside your facility scope.</p>;
  const v = shipmentView(s);
  const appts = await q(
    `SELECT a.appointment_id, a.appointment_status, a.is_current, a.booking_source, a.replaced_appointment_id,
                          ${staff.isDemo ? "NULL::text AS cancellation_reason" : "a.cancellation_reason"}, d.dock_code, sl.slot_start_ts, sl.slot_end_ts FROM appointments a JOIN appointment_slots sl USING(slot_id) JOIN docks d ON d.dock_id = sl.dock_id
                          WHERE a.shipment_id = $1 ORDER BY a.booked_at`,
    [id],
  );
  const etas = await q(
    `SELECT declared_eta_ts, source_type, confidence_code${staff.isDemo ? "" : ", delay_reason_code, note"} FROM eta_updates WHERE shipment_id = $1 ORDER BY created_at`,
    [id],
  );
  const reqs = await q(
    `SELECT br.request_id, br.request_type, br.status, br.service_start, br.service_end, d.dock_code
                          ${staff.isDemo ? "" : ", br.requested_by, br.decision_reason"}
                          FROM booking_requests br LEFT JOIN docks d ON d.dock_id = br.dock_id WHERE shipment_id = $1 ORDER BY created_at`,
    [id],
  );
  const threads = staff.isDemo
    ? []
    : await q(
        `SELECT thread_id, thread_status, opened_at FROM chat_threads WHERE shipment_id = $1 ORDER BY opened_at`,
        [id],
      );
  const docks = staff.isDemo
    ? []
    : await q(`SELECT dock_id, dock_code FROM docks WHERE facility_id = $1 ORDER BY dock_code`, [s.facility_id]);
  const inProgress = s.status === "IN_DOCK" || !!(s.checkin?.dock_in_ts && !s.checkin.unload_end_ts);
  const closed = ["CANCELLED", "COMPLETED"].includes(s.status);
  const opts =
    staff.isDemo || inProgress || closed
      ? []
      : (await findOptions(id, { ...(await shipmentConstraints(id)), limit: 4 })).options;
  const canPlan = !staff.isDemo && staff.role !== "COORDINATOR";
  const backTo = `/shipments/${id}`;
  const pending = reqs.some((request) => ["PENDING_APPROVAL", "PROPOSED_TO_DRIVER"].includes(request.status));
  const progress = [
    {
      label: "Arrive at the gate",
      value: s.checkin?.gate_in_ts ? `${hhmm(s.checkin.gate_in_ts)} IST` : "Not recorded",
      done: !!s.checkin?.gate_in_ts,
      icon: Truck,
    },
    {
      label: "Start unloading",
      value: s.checkin?.dock_in_ts ? `${hhmm(s.checkin.dock_in_ts)} IST` : "Waiting for dock-in",
      done: !!s.checkin?.dock_in_ts,
      icon: Warehouse,
    },
    {
      label: "Complete unloading",
      value: s.checkin?.unload_end_ts ? `${hhmm(s.checkin.unload_end_ts)} IST` : "Not completed",
      done: !!s.checkin?.unload_end_ts,
      icon: Check,
    },
  ];
  return (
    <div className="space-y-6">
      <Link
        href="/shipments"
        className="inline-flex min-h-10 items-center text-sm font-medium text-[#315CFC] hover:underline"
      >
        Back to shipments
      </Link>
      <Flash params={sp} />
      <PageHeader
        title={v.order_reference}
        description={
          <>
            {id} · {v.destination}
          </>
        }
        actions={
          <>
            <Badge>{v.status}</Badge>
            <Badge>{v.priority}</Badge>
          </>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card title="Shipment essentials" subtitle="The facts used to plan this unload.">
          <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            {Object.entries({
              "Required dock": `${v.required_dock_type.toLowerCase()}${v.temperature_control ? " · refrigerated" : ""}`,
              "Load & unloading": `${Number(v.load_weight_kg).toLocaleString("en-IN")} kg · ${v.expected_unload_min} min`,
              "Latest arrival estimate": v.latest_eta,
              "ETA confidence": `${String(v.eta_confidence).toLowerCase()} · ${String(v.eta_source).toLowerCase().replaceAll("_", " ")}`,
              "Yard status": v.yard_state ? String(v.yard_state).toLowerCase().replaceAll("_", " ") : "Not arrived",
              Destination: v.destination,
            }).map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm text-slate-500">{label}</dt>
                <dd className="mt-2 text-base font-semibold capitalize text-[#0E1832]">{String(value)}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <section className="flex flex-col justify-center rounded-2xl border border-blue-100 bg-blue-50/60 p-6 sm:p-7">
          <div className="mb-5 flex items-center gap-3">
            <span className="rounded-xl bg-white p-3 text-[#315CFC]">
              <Clock3 aria-hidden className="h-5 w-5" />
            </span>
            <h2 className="text-lg font-semibold text-[#0E1832]">Current appointment</h2>
          </div>
          {v.current_appointment ? (
            <>
              <p className="text-2xl font-semibold tracking-tight text-[#0E1832]">
                {v.current_appointment.dock} · {v.current_appointment.window}
              </p>
              <div className="mt-4">
                <Badge>{v.current_appointment.status}</Badge>
              </div>
              <p className="mt-5 text-sm leading-relaxed text-slate-600">
                A proposed replacement does not remove this appointment. It changes only after planner approval.
              </p>
            </>
          ) : (
            <>
              <p className="text-xl font-semibold text-[#0E1832]">No appointment assigned</p>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Review the shipment’s status and booking history before planning a new unload.
              </p>
            </>
          )}
        </section>
      </div>
      <Card title="Physical progress" subtitle="Recorded events, not estimated milestones.">
        <ol className="grid gap-5 sm:grid-cols-3">
          {progress.map(({ label, value, done, icon: Icon }) => (
            <li
              key={label}
              className={`flex items-center gap-4 rounded-xl border p-4 ${done ? "border-teal-100 bg-teal-50/50" : "border-slate-200 bg-slate-50/50"}`}
            >
              <span className={`rounded-lg p-2.5 ${done ? "bg-teal-100 text-teal-700" : "bg-white text-slate-400"}`}>
                <Icon aria-hidden className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-medium text-[#0E1832]">{label}</p>
                <p className="mt-1 text-sm text-slate-500">{value}</p>
              </div>
            </li>
          ))}
        </ol>
      </Card>
      {canPlan && !closed && (
        <Card
          title="Next operational action"
          subtitle={
            inProgress
              ? "The truck is physically on a dock. Keep that work fixed until completion."
              : pending
                ? "Resolve the pending booking decision before assigning a dock."
                : "Record only the event that has actually happened."
          }
        >
          <div className="flex flex-wrap items-end gap-4">
            {!s.checkin?.gate_in_ts && (
              <form action={recordCheckinAction}>
                <input type="hidden" name="shipment_id" value={id} />
                <input type="hidden" name="event" value="GATE_IN" />
                <input type="hidden" name="back" value={backTo} />
                <Btn>Record gate arrival</Btn>
              </form>
            )}
            {!!s.checkin?.gate_in_ts && !s.checkin?.dock_in_ts && (
              <form action={recordCheckinAction} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="shipment_id" value={id} />
                <input type="hidden" name="event" value="DOCK_IN" />
                <input type="hidden" name="back" value={backTo} />
                <label className="text-sm font-medium text-slate-600">
                  Choose the actual dock
                  <select name="dock_id" required defaultValue="" disabled={pending} className={`${inputCls} mt-2`}>
                    <option value="" disabled>
                      Choose a dock
                    </option>
                    {docks.map((dock) => (
                      <option key={dock.dock_id} value={dock.dock_id}>
                        {dock.dock_code}
                      </option>
                    ))}
                  </select>
                </label>
                <Btn disabled={pending || s.appointment?.status !== "CONFIRMED"}>Record dock-in</Btn>
              </form>
            )}
            {inProgress && (
              <form action={recordCheckinAction}>
                <input type="hidden" name="shipment_id" value={id} />
                <input type="hidden" name="event" value="UNLOAD_DONE" />
                <input type="hidden" name="back" value={backTo} />
                <Btn>Record unloading complete</Btn>
              </form>
            )}
            {pending && <A href="/approvals">Review pending decision</A>}
          </div>
          {opts.length > 0 && (
            <details className="mt-5 rounded-xl border border-slate-200 p-4">
              <summary className="cursor-pointer text-sm font-semibold text-[#315CFC]">
                Suggest a different slot
              </summary>
              <form action={proposeAction} className="mt-4 flex flex-wrap items-end gap-3">
                <input type="hidden" name="shipment_id" value={id} />
                <input type="hidden" name="back" value={backTo} />
                <label className="min-w-0 flex-1 text-sm font-medium text-slate-600">
                  Feasible alternatives
                  <select name="slot_id" className={`${inputCls} mt-2`}>
                    {opts.map((option) => (
                      <option key={option.slot_id} value={option.slot_id}>
                        {option.label} · {option.why}
                      </option>
                    ))}
                  </select>
                </label>
                <Btn tone="ghost">Send proposal</Btn>
              </form>
              <p className="mt-3 text-sm text-slate-500">
                The driver must accept a planner proposal before it becomes a booking.
              </p>
            </details>
          )}
        </Card>
      )}
      {staff.isDemo && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-600">Want to try changing a booking? Use your isolated demo workspace.</p>
          <Link
            href="/simulator"
            className="inline-flex min-h-11 items-center rounded-xl bg-[#315CFC] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2549d8]"
          >
            Open guided demo
          </Link>
        </div>
      )}
      <Card title="Appointment history" subtitle="Previous and current commitments are kept for traceability.">
        <Table
          head={[
            "Appointment",
            "Status",
            "Current",
            "Dock & time · IST",
            "Source",
            "Replaces",
            ...(staff.isDemo ? [] : ["Reason"]),
          ]}
          rows={appts.map((appointment) => [
            appointment.appointment_id,
            <Badge key="status">{appointment.appointment_status}</Badge>,
            appointment.is_current ? "Current" : "Previous",
            `${appointment.dock_code} · ${hhmm(appointment.slot_start_ts)}`,
            String(appointment.booking_source).toLowerCase().replaceAll("_", " "),
            appointment.replaced_appointment_id ?? "—",
            ...(staff.isDemo ? [] : [appointment.cancellation_reason ?? "—"]),
          ])}
        />
      </Card>
      <details className="rounded-2xl border border-slate-200 bg-white p-5">
        <summary className="cursor-pointer text-base font-semibold text-[#0E1832]">
          Booking requests <span className="ml-2 text-sm font-normal text-slate-500">{reqs.length} records</span>
        </summary>
        <div className="mt-7 px-5">
          <Table
            head={[
              "Request",
              "Type",
              "Status",
              "Requested interval · IST",
              ...(staff.isDemo ? [] : ["Requested by", "Decision"]),
            ]}
            rows={reqs.map((request) => [
              request.request_id,
              String(request.request_type).toLowerCase(),
              <Badge key="status">{request.status}</Badge>,
              request.dock_code
                ? `${request.dock_code} · ${hhmm(request.service_start)}–${hhmm(request.service_end)}`
                : "—",
              ...(staff.isDemo ? [] : [request.requested_by, request.decision_reason ?? "—"]),
            ])}
          />
        </div>
      </details>
      <details className="rounded-2xl border border-slate-200 bg-white p-5">
        <summary className="cursor-pointer text-base font-semibold text-[#0E1832]">
          Arrival estimate history{" "}
          <span className="ml-2 text-sm font-normal text-slate-500">{etas.length} updates</span>
        </summary>
        <div className="mt-7 px-5">
          <Table
            head={["Arrival · IST", "Source", "Confidence", ...(staff.isDemo ? [] : ["Reason", "Note"])]}
            rows={etas.map((eta) => [
              hhmm(eta.declared_eta_ts),
              String(eta.source_type).toLowerCase().replaceAll("_", " "),
              String(eta.confidence_code).toLowerCase(),
              ...(staff.isDemo ? [] : [eta.delay_reason_code ?? "—", eta.note ?? "—"]),
            ])}
          />
        </div>
      </details>
      {!staff.isDemo && (
        <Card title="Driver conversations">
          <Table
            head={["Conversation", "Status", "Opened · IST"]}
            rows={threads.map((thread) => [
              <A key="thread" href={`/inbox/${thread.thread_id}`}>
                {thread.thread_id}
              </A>,
              <Badge key="status">{thread.thread_status}</Badge>,
              hhmm(thread.opened_at),
            ])}
          />
        </Card>
      )}
    </div>
  );
}
