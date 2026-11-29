import Link from "next/link";
import { CalendarPlus, CheckCircle2, MessageSquare, ShieldAlert, UserRound, Clock3 } from "lucide-react";
import { q } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { caseAction, proposeAction } from "@/app/actions";
import { REASON_LABEL } from "@/components/status";
import { A, Badge, Card, Dl, EmptyState, Flash, PageHeader, inputCls, relTime } from "@/components/ui";
import { OperationalSummary } from "@/features/operations/workspace";
import { Submit } from "@/components/submit";

export const dynamic = "force-dynamic";

export default async function Exceptions({ searchParams }: PageProps<"/exceptions">) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const canPropose = staff.role === "PLANNER" || staff.role === "ADMIN";
  const show = sp.show === "resolved" ? "RESOLVED" : "OPEN";
  const cases = await q(
    `
    SELECT c.*, sr.display_name AS owner_name FROM escalation_cases c LEFT JOIN staff_roles sr ON sr.user_id = c.owner_user_id
     WHERE (c.facility_id IS NULL OR c.facility_id = ANY($1)) AND (($2 = 'OPEN' AND c.status <> 'RESOLVED') OR ($2 = 'RESOLVED' AND c.status = 'RESOLVED'))
     ORDER BY CASE c.urgency WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 ELSE 3 END, c.created_at`,
    [staff.facilities, show],
  );
  const staffList = await q(`SELECT user_id, display_name FROM staff_roles WHERE active ORDER BY display_name`);
  const tab = (href: string, label: string, active: boolean) => (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`rounded-md px-3 py-1.5 text-sm font-medium ${active ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
    >
      {label}
    </Link>
  );
  return (
    <div className="space-y-6">
      <Flash params={sp} />
      <PageHeader
        title="Exceptions"
        description="Review the full handoff, take ownership, and decide the next safe step without making the driver start again."
        actions={
          <nav className="inline-flex rounded-lg bg-slate-100 p-1">
            {tab("/exceptions", "Open", show === "OPEN")}
            {tab("/exceptions?show=resolved", "Resolved", show === "RESOLVED")}
          </nav>
        }
      />
      <OperationalSummary
        items={[
          {
            label: show === "OPEN" ? "Open cases" : "Resolved cases",
            value: cases.length,
            icon: ShieldAlert,
            tone: "amber",
          },
          {
            label: "High or critical priority",
            value: cases.filter((item) => ["HIGH", "CRITICAL"].includes(item.urgency)).length,
            icon: Clock3,
            tone: "amber",
          },
          { label: "Unassigned", value: cases.filter((item) => !item.owner_user_id).length, icon: UserRound },
          {
            label: "With driver conversation",
            value: cases.filter((item) => item.thread_id).length,
            icon: MessageSquare,
          },
        ]}
      />

      {!cases.length && (
        <Card>
          <EmptyState
            icon={CheckCircle2}
            title={show === "OPEN" ? "No open exceptions" : "No resolved cases yet"}
            body={
              show === "OPEN"
                ? "When a driver has no workable slot or asks for a person, the case appears here."
                : undefined
            }
          />
        </Card>
      )}

      {cases.map((c) => {
        const ctx = c.context ?? {};
        const ship = ctx.shipment;
        const nextDay = (ctx.options_considered ?? []).find((o: { kind?: string }) => o.kind === "NEXT_DAY") as
          { slot_id: string; dock: string; day: string; start: string; end: string } | undefined;
        return (
          <article
            key={c.case_id}
            id={c.case_id}
            className="scroll-mt-24 overflow-hidden rounded-2xl border border-slate-200 bg-white"
          >
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-6 py-5">
              <h2 className="text-lg font-semibold text-slate-900">{REASON_LABEL[c.reason_code] ?? c.reason_code}</h2>
              {ship && (
                <span className="text-sm text-slate-500">
                  {ship.order_reference} · {ship.shipment_id}
                </span>
              )}
              <span className="flex-1" />
              <Badge>{c.urgency}</Badge>
              <Badge>{c.status}</Badge>
              <span className="text-sm text-slate-500">opened {relTime(c.created_at)}</span>
            </header>
            <div className="grid gap-5 px-6 py-6 lg:grid-cols-[1fr_300px]">
              <div className="space-y-4">
                <p className="text-sm text-slate-800">{c.summary}</p>
                <Dl
                  cols={3}
                  items={[
                    [
                      "Load",
                      ship ? `${ship.required_dock_type.toLowerCase()} · ${ship.priority.toLowerCase()} priority` : "—",
                    ],
                    [
                      "Arrives",
                      ctx.eta ? `${ctx.eta.latest} (${String(ctx.eta.confidence).toLowerCase()} confidence)` : "—",
                    ],
                    ["Owner", c.owner_name ?? "Unassigned"],
                  ]}
                />
                {nextDay && c.status !== "RESOLVED" && (
                  <div className="flex flex-wrap items-center gap-4 rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-3">
                    <CalendarPlus aria-hidden className="h-5 w-5 shrink-0 text-indigo-600" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900">
                        Earliest safe slot tomorrow: {nextDay.dock} · {nextDay.start}–{nextDay.end}
                      </p>
                      <p className="text-sm text-slate-600">
                        {nextDay.day} · Nothing fits today. Proposing it asks the driver to confirm; it books only on
                        their YES.
                      </p>
                    </div>
                    {canPropose && ship && (
                      <form action={proposeAction}>
                        <input type="hidden" name="shipment_id" value={ship.shipment_id} />
                        <input type="hidden" name="slot_id" value={nextDay.slot_id} />
                        <input type="hidden" name="back" value="/exceptions" />
                        <Submit>Propose to driver</Submit>
                      </form>
                    )}
                  </div>
                )}
                {(ctx.why_automatic_options_failed ?? []).length > 0 && (
                  <details className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <summary className="cursor-pointer font-medium text-slate-700">Why no slot was offered</summary>
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-slate-600">
                      {ctx.why_automatic_options_failed.map((w: string) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {(ctx.original_messages ?? []).length > 0 && (
                  <details className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <summary className="cursor-pointer font-medium text-slate-700">Driver&apos;s messages</summary>
                    <ul className="mt-2 space-y-1 text-slate-600">
                      {ctx.original_messages.map((m: { sender_type: string; message_text: string }, i: number) => (
                        <li key={i}>
                          <span className="font-medium text-slate-800">
                            {m.sender_type === "DRIVER" ? "Driver" : "Reply"}:
                          </span>{" "}
                          {m.message_text}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              {c.status !== "RESOLVED" ? (
                <div className="space-y-2">
                  {c.thread_id && (
                    <Link
                      href={`/inbox/${c.thread_id}`}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#315CFC] px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-[#2549d8]"
                    >
                      <MessageSquare aria-hidden className="h-4 w-4" /> Open chat with driver
                    </Link>
                  )}
                  {!c.owner_user_id && (
                    <form action={caseAction}>
                      <input type="hidden" name="case_id" value={c.case_id} />
                      <input type="hidden" name="op" value="assign" />
                      <Submit tone="ghost" className="w-full">
                        Assign to me
                      </Submit>
                    </form>
                  )}
                  <details className="rounded-lg ring-1 ring-inset ring-slate-200 open:bg-slate-50">
                    <summary className="cursor-pointer list-none rounded-lg px-3 py-2 text-center text-sm font-medium text-emerald-700 hover:bg-emerald-50">
                      Mark resolved…
                    </summary>
                    <form action={caseAction} className="space-y-2 p-3 pt-1">
                      <input type="hidden" name="case_id" value={c.case_id} />
                      <input type="hidden" name="op" value="resolve" />
                      <input
                        name="resolution"
                        required
                        className={inputCls}
                        placeholder="How it was resolved"
                        aria-label="Resolution"
                      />
                      <input
                        name="next_action"
                        className={inputCls}
                        placeholder="Follow-up (optional)"
                        aria-label="Follow-up"
                      />
                      <Submit tone="success" size="sm" className="w-full">
                        Resolve case
                      </Submit>
                    </form>
                  </details>
                  <details className="rounded-lg ring-1 ring-inset ring-slate-200 open:bg-slate-50">
                    <summary className="cursor-pointer list-none rounded-lg px-3 py-2 text-center text-sm font-medium text-slate-700 hover:bg-slate-100">
                      Reassign…
                    </summary>
                    <form action={caseAction} className="space-y-2 p-3 pt-1">
                      <input type="hidden" name="case_id" value={c.case_id} />
                      <input type="hidden" name="op" value="reassign" />
                      <select name="owner" aria-label="New owner" className={inputCls}>
                        {staffList.map((s) => (
                          <option key={s.user_id} value={s.user_id}>
                            {s.display_name}
                          </option>
                        ))}
                      </select>
                      <input
                        name="next_action"
                        className={inputCls}
                        placeholder="Next action"
                        aria-label="Next action"
                      />
                      <Submit tone="ghost" size="sm" className="w-full">
                        Reassign
                      </Submit>
                    </form>
                  </details>
                  {c.next_action && <p className="pt-1 text-sm text-slate-500">Next: {c.next_action}</p>}
                </div>
              ) : (
                <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-inset ring-emerald-200">
                  <p className="font-medium">Resolved {relTime(c.resolved_at)}</p>
                  <p className="mt-1">{c.resolution}</p>
                  {c.thread_id && (
                    <p className="mt-2">
                      <A href={`/inbox/${c.thread_id}`}>View chat</A>
                    </p>
                  )}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
