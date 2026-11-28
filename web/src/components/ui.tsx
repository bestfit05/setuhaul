import Link from "next/link";
import {
  AlertTriangle, Ban, Bot, Check, CheckCircle2, Circle, Clock, Flag, Inbox, Send, Truck, User, X,
  type LucideIcon,
} from "lucide-react";
import { statusOf, type IconName, type Tone } from "./status";

const ICONS: Record<IconName, LucideIcon> = {
  clock: Clock, check: Check, x: X, alert: AlertTriangle, send: Send, user: User, bot: Bot, pause: Clock,
  dot: Circle, flag: Flag, truck: Truck, ban: Ban,
};

const TONE: Record<Tone, string> = {
  neutral: "bg-slate-100 text-slate-700 ring-slate-200",
  info: "bg-sky-50 text-sky-800 ring-sky-200",
  success: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  warning: "bg-amber-50 text-amber-900 ring-amber-200",
  danger: "bg-rose-50 text-rose-800 ring-rose-200",
  accent: "bg-violet-50 text-violet-800 ring-violet-200",
};

/** Status tag: plain label + icon + colour, never colour alone. Accepts raw codes (mapped) or free text with a tone. */
export function Badge({ children, tone }: { children: React.ReactNode; tone?: string }) {
  const raw = typeof children === "string" ? children : null;
  const s = raw && !tone ? statusOf(raw) : null;
  const aliases: Record<string, Tone> = { green: "success", red: "danger", amber: "warning", blue: "info", purple: "accent", slate: "neutral" };
  const t = (s?.tone ?? (tone ? aliases[tone] ?? tone : "neutral")) as Tone;
  const Icon = s ? ICONS[s.icon] : null;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium ring-1 ring-inset ${TONE[t] ?? TONE.neutral}`}>
      {Icon && <Icon aria-hidden className="h-3 w-3 shrink-0" strokeWidth={2.5} />}
      {s ? s.label : children}
    </span>
  );
}

export function Card({ title, subtitle, children, actions, padded = true }: {
  title?: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode; padded?: boolean;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white">
      {(title || subtitle || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            {title && <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-slate-900">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? "p-5" : ""}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.035em] text-slate-900 sm:text-[30px]">{title}</h1>
        {description && <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Table({ head, rows, empty, emptyAction, dense }: {
  head: string[]; rows: React.ReactNode[][]; empty?: string; emptyAction?: React.ReactNode; dense?: boolean;
}) {
  if (!rows.length) return <EmptyState title={empty ?? "Nothing here yet"} action={emptyAction} />;
  return (
    <div className="-mx-5 -my-5 overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-[#f8faf9]">
          <tr className="border-b border-slate-200 text-left text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">
            {head.map((h) => <th key={h} className="px-5 py-3 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => (
            <tr key={i} className="align-top transition-colors hover:bg-[#f8fbf9]">
              {r.map((c, j) => <td key={j} className={`px-5 ${dense ? "py-2" : "py-3"} ${j === 0 ? "font-medium text-slate-900" : "text-slate-700"}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyState({ title, body, action, icon: Icon = Inbox }: { title: string; body?: string; action?: React.ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      <div className="mb-3 rounded-xl bg-[#f0f5f2] p-3"><Icon aria-hidden className="h-5 w-5 text-slate-400" /></div>
      <p className="font-medium text-slate-800">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm leading-relaxed text-slate-500">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StatTile({ label, value, hint, href, tone = "neutral", icon: Icon }: {
  label: string; value: React.ReactNode; hint?: string; href?: string; tone?: Tone; icon?: LucideIcon;
}) {
  const accent = { neutral: "text-slate-400", info: "text-sky-500", success: "text-emerald-500", warning: "text-amber-500", danger: "text-rose-500", accent: "text-violet-500" }[tone];
  const body = (
    <div className="flex h-full flex-col rounded-2xl border border-slate-200/90 bg-white p-5 transition-colors hover:border-emerald-300">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">{label}</p>
        {Icon && <Icon aria-hidden className={`h-4 w-4 ${accent}`} />}
      </div>
      <p className="mt-4 text-[32px] font-semibold leading-none tabular-nums tracking-[-0.04em] text-slate-900">{value}</p>
      {hint && <p className="mt-2 text-xs text-slate-500">{hint}</p>}
    </div>
  );
  return href ? <Link href={href} className="block focus-visible:rounded-xl">{body}</Link> : body;
}

type BtnTone = "primary" | "danger" | "ghost" | "success" | "subtle";
export function Btn({ children, tone = "primary", size = "md", ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: BtnTone; size?: "sm" | "md" | "lg" }) {
  const cls: Record<BtnTone, string> = {
    primary: "bg-[#146c54] text-white hover:bg-[#105743]",
    success: "bg-[#146c54] text-white hover:bg-[#105743]",
    danger: "bg-white text-rose-700 ring-1 ring-inset ring-rose-200 hover:bg-rose-50",
    ghost: "bg-white text-slate-700 ring-1 ring-inset ring-slate-200 hover:bg-[#f5f8f6]",
    subtle: "text-slate-600 hover:bg-slate-100",
  };
  const sz = { sm: "px-2.5 py-1 text-xs", md: "px-3.5 py-2 text-sm", lg: "px-5 py-2.5 text-sm" }[size];
  return <button {...rest} className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:opacity-50 ${cls[tone]} ${sz} ${rest.className ?? ""}`}>{children}</button>;
}

export function Flash({ params }: { params: Record<string, string | string[] | undefined> }) {
  const ok = params.ok as string | undefined;
  const err = params.error as string | undefined;
  if (!ok && !err) return null;
  return (
    <div role={err ? "alert" : "status"} className={`mb-5 flex items-start gap-2 rounded-lg px-4 py-3 text-sm ring-1 ring-inset ${err ? "bg-rose-50 text-rose-800 ring-rose-200" : "bg-emerald-50 text-emerald-800 ring-emerald-200"}`}>
      {err ? <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />}
      <span>{err ?? ok}</span>
    </div>
  );
}

export function A({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="font-medium text-[#146c54] underline-offset-4 hover:underline">{children}</Link>;
}

export function FacilityPicker({ facilities, current, path }: { facilities: { facility_id: string; facility_name: string }[]; current: string; path: string }) {
  if (facilities.length < 2) return null;
  return (
    <nav aria-label="Facility" className="inline-flex flex-wrap gap-1 rounded-lg bg-[#eaf0ec] p-1">
      {facilities.map((f) => (
        <Link key={f.facility_id} href={`${path}?facility=${f.facility_id}`} aria-current={f.facility_id === current ? "page" : undefined}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${f.facility_id === current ? "bg-white text-[#146c54]" : "text-slate-600 hover:text-slate-900"}`}>
          {f.facility_name.replace("SetuHaul ", "").replace(" Distribution Centre", " DC")}
        </Link>
      ))}
    </nav>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputCls = "w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-[#25896b]";

export function Dl({ items, cols = 4 }: { items: [string, React.ReactNode][]; cols?: number }) {
  const grid = { 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-4" }[cols] ?? "md:grid-cols-4";
  return (
    <dl className={`grid grid-cols-2 gap-x-6 gap-y-3 ${grid}`}>
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">{k}</dt>
          <dd className="mt-0.5 text-sm text-slate-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "in 24 min" / "12 min ago" for real-time instants. */
export function relTime(d: Date | string | null | undefined) {
  if (!d) return "";
  const diff = Math.round((new Date(d).getTime() - Date.now()) / 60000);
  const abs = Math.abs(diff);
  const s = abs < 1 ? "now" : abs < 60 ? `${abs} min` : abs < 1440 ? `${Math.floor(abs / 60)} h ${abs % 60} min` : `${Math.floor(abs / 1440)} d`;
  if (s === "now") return "just now";
  return diff >= 0 ? `in ${s}` : `${s} ago`;
}

export function initials(name: string) {
  return name.replace(/\(.*\)/, "").trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
}

export function Avatar({ name, tone = "slate" }: { name: string; tone?: "slate" | "indigo" | "emerald" }) {
  const c = { slate: "bg-slate-200 text-slate-700", indigo: "bg-indigo-100 text-indigo-700", emerald: "bg-emerald-100 text-emerald-700" }[tone];
  return <span aria-hidden className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${c}`}>{initials(name)}</span>;
}
