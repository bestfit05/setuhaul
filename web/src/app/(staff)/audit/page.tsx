import { q } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { Card, PageHeader, Table, relTime } from "@/components/ui";
import { ShieldCheck } from "lucide-react";
import { actionLabel } from "@/components/status";

export const dynamic = "force-dynamic";

export default async function Audit({ searchParams }: PageProps<"/audit">) {
  const sp = await searchParams;
  await requireStaff();
  const pageValue = Number(sp.page ?? 0);
  const page = Number.isFinite(pageValue) ? Math.max(0, Math.min(10000, Math.floor(pageValue))) : 0;
  const includeTools = sp.tools === "1";
  const rows = await q(
    `SELECT * FROM audit_events WHERE ($1 OR action NOT LIKE 'TOOL:%') ORDER BY audit_id DESC LIMIT 50 OFFSET $2`,
    [includeTools, page * 50],
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title="Activity log"
        description="Review what happened, who acted, and the reason. Assistant details stay out of the way until you need them."
        actions={
          <a
            className="text-sm font-medium text-[#315CFC] hover:underline"
            href={`/audit?tools=${includeTools ? 0 : 1}`}
          >
            {includeTools ? "Hide" : "Show"} assistant steps
          </a>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm text-slate-600">
        <span className="inline-flex items-center gap-2">
          <ShieldCheck aria-hidden className="h-4 w-4 text-[#315CFC]" />
          Changes are retained for accountability
        </span>
        <span>
          Page {page + 1} · {rows.length} records shown
        </span>
      </div>
      <Card>
        <Table
          head={["What happened", "Who", "Record", "Reason", "When"]}
          empty="No activity yet"
          dense
          rows={rows.map((r) => [
            <div key="w">
              <p>{actionLabel(r.action)}</p>
              {(r.before_state || r.after_state) && (
                <details className="mt-0.5 text-sm font-normal text-slate-500">
                  <summary className="cursor-pointer">Details</summary>
                  <code className="mt-1 block max-w-xl whitespace-pre-wrap break-all">
                    {r.before_state ? `before ${JSON.stringify(r.before_state)}\n` : ""}
                    {r.after_state ? `after ${JSON.stringify(r.after_state)}` : ""}
                  </code>
                </details>
              )}
            </div>,
            <span key="a" className="text-slate-600">
              {String(r.actor).replace(/:(.{12}).*$/, ":$1…")}
            </span>,
            <span key="e" className="text-slate-600">
              {r.entity_id ?? ""}
            </span>,
            r.reason ?? "",
            <span
              key="t"
              title={new Date(r.occurred_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
              className="whitespace-nowrap text-slate-500"
            >
              {relTime(r.occurred_at)}
            </span>,
          ])}
        />
        <div className="mt-8 flex gap-4 text-sm">
          {page > 0 && (
            <a
              className="font-medium text-[#315CFC] hover:underline"
              href={`/audit?page=${page - 1}&tools=${includeTools ? 1 : 0}`}
            >
              ← Newer
            </a>
          )}
          {rows.length === 50 && (
            <a
              className="font-medium text-[#315CFC] hover:underline"
              href={`/audit?page=${page + 1}&tools=${includeTools ? 1 : 0}`}
            >
              Older →
            </a>
          )}
        </div>
      </Card>
    </div>
  );
}
