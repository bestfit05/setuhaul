import Link from "next/link";
import { Badge, Btn, Card, PageHeader, Table, inputCls } from "@/components/ui";
import { requireWorkspaceAccess } from "@/lib/staff";
import { RULE_DEFINITIONS } from "@/engine/constraints";
import { formatIstTime } from "@/engine/time-policy";
import { DEMO_BUFFERS, DEMO_NOW, demoDriverName } from "@/features/demo/snapshot";
import { inspectDemoSlots, type EngineInspectorQuery } from "@/features/engine-inspector/model";

export const dynamic = "force-dynamic";

const IMPLEMENTATION_FLOW = [
  { title: "Interpret", body: "AI resolves language, intent and missing facts.", module: "src/agent/run.ts" },
  { title: "Validate", body: "Driver-scoped tools accept structured requests.", module: "src/agent/tools.ts" },
  { title: "Find capacity", body: "Hard rules filter and rank actual service intervals.", module: "src/engine/search.ts" },
  { title: "Hold & approve", body: "Transactions recheck capacity; a planner commits the booking.", module: "src/domain/booking.ts" },
  { title: "Notify", body: "The outbox sends the actual outcome and records delivery.", module: "src/jobs/worker.ts" },
];

export default async function EnginePage({ searchParams }: { searchParams: Promise<EngineInspectorQuery> }) {
  const access = await requireWorkspaceAccess();
  const inspection = inspectDemoSlots(await searchParams, access.facilities);
  const { shipment, result } = inspection;
  const rejectionCounts = result?.rejected ?? {};
  const rejectionRows = RULE_DEFINITIONS.filter((rule) => (rejectionCounts[rule.code] ?? 0) > 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Slot-allotment engine"
        description="Change the arrival time or driver deadline and inspect the same deterministic rules used for slot suggestions and booking rechecks."
        actions={<Link href="/simulator" className="rounded-lg bg-[#146c54] px-4 py-2 text-sm font-medium text-white hover:bg-[#105743]">Open driver simulator</Link>} />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600">
        <Badge tone="info">Classroom snapshot</Badge>
        <span>4 August 2026 · {formatIstTime(new Date(DEMO_NOW))} IST</span>
        <span>Recomputed on this request · no live bookings changed</span>
      </div>

      <Card title="Inspect a shipment" subtitle="This form runs the engine against the checked-in seed, not the live operational database.">
        <form action="/engine" method="get" className="grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(260px,1.6fr)_1fr_1fr_auto]">
          <label className="block text-sm font-medium text-slate-700">Shipment
            <select name="shipment" defaultValue={shipment?.shipment_id} className={`mt-1.5 ${inputCls}`} required>
              {inspection.shipments.map((item) => <option key={item.shipment_id} value={item.shipment_id}>{item.shipment_id} · {demoDriverName(item.driver_id)} · {item.facility_city}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700">Arrival ETA override · IST
            <input type="time" name="eta" defaultValue={inspection.etaInput} className={`mt-1.5 ${inputCls}`} />
          </label>
          <label className="block text-sm font-medium text-slate-700">Latest unloading finish · IST
            <input type="time" name="latestFinish" defaultValue={inspection.latestFinishInput} className={`mt-1.5 ${inputCls}`} />
          </label>
          <Btn type="submit" className="min-h-10">Run engine</Btn>
        </form>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-3 text-xs leading-relaxed text-slate-500">
          <p className="max-w-3xl">Leave overrides blank to use the selected fixture. {shipment && <>Using ETA {formatIstTime(shipment.effective_eta)} IST. </>}Arrival confidence and resource conditions remain from the fixture. For trucks already at the gate, physical arrival takes precedence over an ETA override.</p>
          {shipment && <Link href={`/engine?shipment=${shipment.shipment_id}`} className="font-medium text-[#146c54] hover:underline">Use seed times</Link>}
        </div>
      </Card>

      {inspection.error && <div role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">{inspection.error}</div>}

      {shipment && !inspection.error && (
        <dl className="grid gap-5 border-y border-slate-200 py-5 sm:grid-cols-2 xl:grid-cols-4">
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Shipment requirement</dt><dd className="mt-1.5 font-semibold text-slate-900">{shipment.required_dock_type.toLowerCase()} · {shipment.weight_kg.toLocaleString("en-IN")} kg</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Unloading duration</dt><dd className="mt-1.5 font-semibold text-slate-900">{shipment.unload_min} minutes</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Earliest dock-ready time</dt><dd className="mt-1.5 font-semibold text-slate-900">{result ? formatIstTime(new Date(result.earliest)) + " IST" : "Not eligible"}</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">ETA confidence buffer</dt><dd className="mt-1.5 font-semibold text-slate-900">{shipment.eta_confidence.toLowerCase()} · {DEMO_BUFFERS[shipment.eta_confidence]} minutes</dd></div>
        </dl>
      )}

      {inspection.closedStatus && <Card title="This shipment is closed"><p className="text-sm text-slate-600">{shipment?.shipment_id} is {inspection.closedStatus.toLowerCase()}. Closed shipments cannot receive a new slot; the booking service applies this status gate before searching capacity.</p></Card>}
      {inspection.inProgress && <Card title="This shipment is not eligible for rescheduling"><p className="text-sm text-slate-600">{shipment?.shipment_id} already has work in progress on a dock. That physical work remains fixed; replacement slot suggestions are disabled until unloading is complete. The booking service applies the same eligibility gate before changing capacity.</p></Card>}

      {result && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
          <Card title={result.options.length ? `${result.options.length} feasible options` : "No feasible slot"}
            subtitle={result.options.length ? "Ranked by earliest service, fewer covered slots, dock code and slot ID." : "The safe next step is a planner escalation, not an invented booking."}>
            {result.options.length ? <Table head={["Dock", "Service interval · IST", "Windows", "Why it fits"]}
              rows={result.options.map((option) => [
                <span key="dock" className="font-semibold text-[#146c54]">{option.dock_code}</span>,
                `${formatIstTime(new Date(option.start))}–${formatIstTime(new Date(option.end))}`,
                <span key="slots" title={option.slot_ids.join(", ")}>{option.slot_ids.length} slot{option.slot_ids.length === 1 ? "" : "s"}</span>,
                <span key="why" className="text-sm leading-relaxed">{option.why}</span>,
              ])} /> : <p className="text-sm leading-relaxed text-slate-600">All evaluated compatible intervals failed one or more hard rules. Review the reasons alongside this result, or open the simulator to see the driver-to-planner handoff.</p>}
            <p className={`${result.options.length ? "mt-8" : "mt-4"} text-xs leading-relaxed text-slate-500`}>These are suggestions only. Driver selection creates a temporary hold; planner approval revalidates before a transaction commits a replacement.</p>
          </Card>

          <Card title="Why other intervals fail" subtitle="Actual rule rejections from this engine run.">
            {rejectionRows.length ? <ul className="space-y-4">{rejectionRows.map((rule) => <li key={rule.code} className="flex items-start justify-between gap-4">
              <div><p className="text-sm font-medium text-slate-900">{rule.code} · {rule.title}</p><p className="mt-1 text-xs leading-relaxed text-slate-500">{rule.description}</p></div>
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-semibold tabular-nums text-slate-700">{rejectionCounts[rule.code]}</span>
            </li>)}</ul> : <p className="text-sm text-slate-600">No rejected candidate intervals were recorded for this query.</p>}
            <p className="mt-5 border-t border-slate-100 pt-4 text-xs leading-relaxed text-slate-500">Counts overlap when one candidate fails several rules. Dock-type prefilters and intervals already ending before arrival are excluded before candidate evaluation.</p>
          </Card>
        </div>
      )}

      <Card title="How the high-level flow maps to code" subtitle="The AI interprets a request. The engine validates capacity. A planner approves the actual commitment.">
        <ol className="grid gap-5 md:grid-cols-2 xl:grid-cols-5">{IMPLEMENTATION_FLOW.map((step, index) => <li key={step.title}>
          <p className="text-xs font-semibold text-[#146c54]">{String(index + 1).padStart(2, "0")}</p>
          <h3 className="mt-2 text-sm font-semibold text-slate-900">{step.title}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-500">{step.body}</p>
          <code className="mt-3 block break-all text-xs text-slate-600">{step.module}</code>
        </li>)}</ol>
        <p className="mt-5 border-t border-slate-100 pt-4 text-sm leading-relaxed text-slate-600">In the operational path, the repository loads current PostgreSQL state before search and approval. This inspector replaces only that input with a fresh classroom fixture; it executes the same pure rules and ranking. It does not invoke an AI model or create an appointment.</p>
      </Card>

      <Card title="The hard-rule catalog" subtitle="F1–F11 run in code; a language model cannot waive them.">
        <div className="grid gap-x-8 gap-y-5 md:grid-cols-2 xl:grid-cols-3">{RULE_DEFINITIONS.map((rule) => <div key={rule.code}>
          <p className="text-sm font-semibold text-slate-900"><span className="mr-2 text-[#146c54]">{rule.code}</span>{rule.title}</p>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">Reject when {rule.description}.</p>
        </div>)}</div>
      </Card>
    </div>
  );
}
