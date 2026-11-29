import Link from "next/link";
import {
  AlertTriangle,
  Ban,
  Bot,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Flag,
  Inbox,
  Send,
  Truck,
  User,
  X,
  type LucideIcon,
} from "lucide-react";
import { statusOf, type IconName, type Tone } from "./status";

const ICONS: Record<IconName, LucideIcon> = {
  clock: Clock,
  check: Check,
  x: X,
  alert: AlertTriangle,
  send: Send,
  user: User,
  bot: Bot,
  pause: Clock,
  dot: Circle,
  flag: Flag,
  truck: Truck,
  ban: Ban,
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
  const aliases: Record<string, Tone> = {
    green: "success",
    red: "danger",
    amber: "warning",
    blue: "info",
    purple: "accent",
    slate: "neutral",
  };
  const t = (s?.tone ?? (tone ? (aliases[tone] ?? tone) : "neutral")) as Tone;
  const Icon = s ? ICONS[s.icon] : null;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-[13px] font-medium ring-1 ring-inset ${TONE[t] ?? TONE.neutral}`}
    >
      {Icon && <Icon aria-hidden className="h-3 w-3 shrink-0" strokeWidth={2.5} />}
      {s ? s.label : children}
    </span>
  );
}

export function Card({
  title,
  subtitle,
  children,
  actions,
  padded = true,
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  padded?: boolean;
}) {
  return (
    <section className="app-card">
      {(title || subtitle || actions) && (
        <header className="app-card-header">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? "app-card-body" : ""}>{children}</div>
    </section>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="app-page-header">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Table({
  head,
  rows,
  empty,
  emptyAction,
  dense,
}: {
  head: string[];
  rows: React.ReactNode[][];
  empty?: string;
  emptyAction?: React.ReactNode;
  dense?: boolean;
}) {
  if (!rows.length) return <EmptyState title={empty ?? "Nothing here yet"} action={emptyAction} />;
  return (
    <div className="app-table-scroll">
      <table className="app-table" data-dense={dense}>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
  icon: Icon = Inbox,
}: {
  title: string;
  body?: string;
  action?: React.ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      <div className="mb-4 rounded-2xl bg-indigo-50 p-4">
        <Icon aria-hidden className="h-6 w-6 text-indigo-500" />
      </div>
      <p className="font-medium text-slate-800">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm leading-relaxed text-slate-500">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StatTile({
  label,
  value,
  hint,
  href,
  tone = "neutral",
  icon: Icon,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  href?: string;
  tone?: Tone;
  icon?: LucideIcon;
}) {
  const accent = {
    neutral: "text-slate-400",
    info: "text-sky-500",
    success: "text-emerald-500",
    warning: "text-amber-500",
    danger: "text-rose-500",
    accent: "text-violet-500",
  }[tone];
  const body = (
    <div className="app-stat h-full">
      <div className="flex items-center justify-between">
        <p className="app-stat-label">{label}</p>
        {Icon && <Icon aria-hidden className={`h-4 w-4 ${accent}`} />}
      </div>
      <p className="app-stat-value">{value}</p>
      {hint && <p className="app-stat-hint">{hint}</p>}
    </div>
  );
  return href ? (
    <Link href={href} className="block focus-visible:rounded-xl">
      {body}
    </Link>
  ) : (
    body
  );
}

type BtnTone = "primary" | "danger" | "ghost" | "success" | "subtle";
export function Btn({
  children,
  tone = "primary",
  size = "md",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: BtnTone; size?: "sm" | "md" | "lg" }) {
  const cls: Record<BtnTone, string> = {
    primary: "app-btn-primary",
    success: "app-btn-success",
    danger: "app-btn-danger",
    ghost: "app-btn-ghost",
    subtle: "app-btn-subtle",
  };
  const sz = { sm: "!min-h-10 !px-3 !py-2 !text-[13px]", md: "", lg: "!min-h-12 !px-5 !text-[15px]" }[size];
  return (
    <button {...rest} className={`app-btn ${cls[tone]} ${sz} ${rest.className ?? ""}`}>
      {children}
    </button>
  );
}

export function Flash({ params }: { params: Record<string, string | string[] | undefined> }) {
  const ok = params.ok as string | undefined;
  const err = params.error as string | undefined;
  if (!ok && !err) return null;
  return (
    <div
      role={err ? "alert" : "status"}
      className={`mb-5 flex items-start gap-2 rounded-lg px-4 py-3 text-sm ring-1 ring-inset ${err ? "bg-rose-50 text-rose-800 ring-rose-200" : "bg-emerald-50 text-emerald-800 ring-emerald-200"}`}
    >
      {err ? (
        <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      ) : (
        <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      )}
      <span>{err ?? ok}</span>
    </div>
  );
}

export function A({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="font-semibold text-indigo-600 underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

export function FacilityPicker({
  facilities,
  current,
  path,
}: {
  facilities: { facility_id: string; facility_name: string }[];
  current: string;
  path: string;
}) {
  if (facilities.length < 2) return null;
  return (
    <nav
      aria-label="Facility"
      className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1.5"
    >
      {facilities.map((f) => (
        <Link
          key={f.facility_id}
          href={`${path}?facility=${f.facility_id}`}
          aria-current={f.facility_id === current ? "page" : undefined}
          className={`rounded-lg px-3.5 py-2.5 text-sm font-semibold transition ${f.facility_id === current ? "bg-indigo-50 text-indigo-700" : "text-slate-500 hover:text-slate-900"}`}
        >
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

export const inputCls = "app-input";

export function Dl({ items, cols = 4 }: { items: [string, React.ReactNode][]; cols?: number }) {
  const grid = { 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-4" }[cols] ?? "md:grid-cols-4";
  return (
    <dl className={`grid grid-cols-2 gap-x-6 gap-y-3 ${grid}`}>
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[13px] font-medium text-slate-500">{k}</dt>
          <dd className="mt-1 text-[15px] font-semibold text-slate-900">{v}</dd>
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
  const s =
    abs < 1
      ? "now"
      : abs < 60
        ? `${abs} min`
        : abs < 1440
          ? `${Math.floor(abs / 60)} h ${abs % 60} min`
          : `${Math.floor(abs / 1440)} d`;
  if (s === "now") return "just now";
  return diff >= 0 ? `in ${s}` : `${s} ago`;
}

export function initials(name: string) {
  return name
    .replace(/\(.*\)/, "")
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function Avatar({ name, tone = "slate" }: { name: string; tone?: "slate" | "indigo" | "emerald" }) {
  const c = {
    slate: "bg-slate-200 text-slate-700",
    indigo: "bg-indigo-100 text-indigo-700",
    emerald: "bg-emerald-100 text-emerald-700",
  }[tone];
  return (
    <span
      aria-hidden
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${c}`}
    >
      {initials(name)}
    </span>
  );
}
