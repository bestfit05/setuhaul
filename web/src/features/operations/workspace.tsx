import Link from "next/link";
import { CheckCircle2, type LucideIcon } from "lucide-react";

/** Shared operational wayfinding. These components only present data supplied by page read models. */
export function OperationalSummary({
  items,
}: {
  items: {
    label: string;
    value: React.ReactNode;
    detail?: string;
    icon: LucideIcon;
    tone?: "blue" | "amber" | "teal";
  }[];
}) {
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 xl:grid-cols-4">
      {items.map(({ label, value, detail, icon: Icon, tone = "blue" }) => (
        <div key={label} className="flex items-center gap-3 bg-white p-4 sm:gap-4 sm:p-5">
          <span
            className={`hidden h-11 sm:flex w-11 shrink-0 items-center justify-center rounded-xl ${tone === "amber" ? "bg-amber-50 text-amber-700" : tone === "teal" ? "bg-teal-50 text-teal-700" : "bg-blue-50 text-[#315CFC]"}`}
          >
            <Icon aria-hidden className="h-5 w-5" />
          </span>
          <div>
            <dt className="text-sm text-slate-500">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tracking-tight text-[#0E1832]">{value}</dd>
            {detail && <p className="mt-1 text-sm text-slate-500">{detail}</p>}
          </div>
        </div>
      ))}
    </dl>
  );
}
export function WorkspaceNote({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/70 p-4 text-sm leading-relaxed text-slate-600">
      <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-[#315CFC]" />
      <p>
        <strong className="font-semibold text-[#0E1832]">{title}</strong> {children}
      </p>
    </div>
  );
}
export function WorkspaceTabs({
  label,
  items,
}: {
  label: string;
  items: { href: string; label: string; active: boolean; count?: number }[];
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors ${item.active ? "border-[#315CFC] bg-[#315CFC] text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-200 hover:bg-blue-50"}`}
        >
          {item.label}
          {item.count !== undefined && (
            <span className={`rounded-md px-1.5 py-0.5 text-xs ${item.active ? "bg-white/20" : "bg-slate-100"}`}>
              {item.count}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
