import { q } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { Card, PageHeader, Table, relTime } from "@/components/ui";
import { actionLabel } from "@/components/status";

export const dynamic = "force-dynamic";

export default async function Audit({ searchParams }: PageProps<"/audit">) {
  const sp = await searchParams;
  await requireStaff();
  const page = Math.max(0, Number(sp.page ?? 0));
  const includeTools = sp.tools === "1";
  const rows = await q(`SELECT * FROM audit_events WHERE ($1 OR action NOT LIKE 'TOOL:%') ORDER BY audit_id DESC LIMIT 50 OFFSET $2`, [includeTools, page * 50]);
  return (
    <div className="space-y-4">
      <PageHeader title="Activity log" description="Every change, who made it and why. Kept for accountability."
        actions={<a className="text-sm font-medium text-indigo-700 hover:underline" href={`/audit?tools=${includeTools ? 0 : 1}`}>{includeTools ? "Hide" : "Show"} assistant steps</a>} />
      <Card>
        <Table head={["What happened", "Who", "Record", "Reason", "When"]} empty="No activity yet" dense
          rows={rows.map((r) => [
            <div key="w"><p>{actionLabel(r.action)}</p>
              {(r.before_state || r.after_state) && (
                <details className="mt-0.5 text-xs font-normal text-slate-500"><summary className="cursor-pointer">Details</summary>
                  <code className="mt-1 block max-w-xl whitespace-pre-wrap break-all">{r.before_state ? `before ${JSON.stringify(r.before_state)}\n` : ""}{r.after_state ? `after ${JSON.stringify(r.after_state)}` : ""}</code>
                </details>)}
            </div>,
            <span key="a" className="text-slate-600">{String(r.actor).replace(/:(.{12}).*$/, ":$1…")}</span>,
            <span key="e" className="text-slate-600">{r.entity_id ?? ""}</span>, r.reason ?? "",
            <span key="t" title={new Date(r.occurred_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} className="whitespace-nowrap text-slate-500">{relTime(r.occurred_at)}</span>])} />
        <div className="mt-8 flex gap-4 text-sm">
          {page > 0 && <a className="font-medium text-indigo-700 hover:underline" href={`/audit?page=${page - 1}&tools=${includeTools ? 1 : 0}`}>← Newer</a>}
          {rows.length === 50 && <a className="font-medium text-indigo-700 hover:underline" href={`/audit?page=${page + 1}&tools=${includeTools ? 1 : 0}`}>Older →</a>}
        </div>
      </Card>
    </div>
  );
}
