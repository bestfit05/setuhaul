import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, FlaskConical, Radio } from "lucide-react";
import { addDays } from "@/engine";
import type { Board, BoardShipment, Risk } from "../board";

type Params = Record<string, string | string[] | undefined>;

/** Build a link to the same board with some parameters changed (facility, date, source, …). */
export function boardHref(path: string, board: Board, sp: Params, change: Record<string, string | null>): string {
  const params = new URLSearchParams();
  params.set("facility", board.facility.id);
  if (board.day !== board.today) params.set("date", board.day);
  if (typeof sp.source === "string") params.set("source", sp.source);
  for (const [key, value] of Object.entries(sp))
    if (typeof value === "string" && !["facility", "date", "source"].includes(key)) params.set(key, value);
  for (const [key, value] of Object.entries(change)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  return `${path}?${params}`;
}

export const time = (d: Date | null | undefined) =>
  d
    ? d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false })
    : "—";

export function dayLabel(day: string, today: string): { relative: string; full: string } {
  const date = new Date(`${day}T00:00:00+05:30`);
  const full = date.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  const relative =
    day === today
      ? "Today"
      : day === addDays(today, 1)
        ? "Tomorrow"
        : day === addDays(today, -1)
          ? "Yesterday"
          : date.toLocaleDateString("en-IN", {
              weekday: "short",
              day: "numeric",
              month: "short",
              timeZone: "Asia/Kolkata",
            });
  return { relative, full };
}

/** Page title row: facility, data source and (optionally) the day navigator. */
export function BoardHeader({
  board,
  path,
  sp,
  title,
  description,
  hasSandbox,
  showDay = true,
}: {
  board: Board;
  path: string;
  sp: Params;
  title: string;
  description: string;
  hasSandbox: boolean;
  showDay?: boolean;
}) {
  const day = dayLabel(board.day, board.today);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="ops-eyebrow">{board.facility.name}</p>
          <h1 className="ops-title">{title}</h1>
          <p className="ops-subtitle">
            {showDay ? `${day.full} · ` : ""}
            {description}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {board.facilities.length > 1 && (
            <div className="ops-segment" role="group" aria-label="Facility">
              {board.facilities.map((f) => (
                <Link
                  key={f.id}
                  href={boardHref(path, board, sp, { facility: f.id })}
                  aria-current={f.id === board.facility.id ? "true" : undefined}
                >
                  {f.name.replace("SetuHaul ", "").replace(" Distribution Centre", "").replace(" DC", "")}
                </Link>
              ))}
            </div>
          )}
          {hasSandbox && (
            <div className="ops-segment" role="group" aria-label="Data source">
              <Link
                href={boardHref(path, board, sp, { source: "live" })}
                aria-current={board.source === "live" ? "true" : undefined}
              >
                <Radio aria-hidden className="h-3.5 w-3.5" />
                Live
              </Link>
              <Link
                href={boardHref(path, board, sp, { source: "sandbox" })}
                aria-current={board.source === "sandbox" ? "true" : undefined}
              >
                <FlaskConical aria-hidden className="h-3.5 w-3.5" />
                My simulation
              </Link>
            </div>
          )}
        </div>
      </div>
      {showDay && <DayNavigator board={board} path={path} sp={sp} />}
      {board.source === "sandbox" && (
        <div className="ops-sandbox-banner">
          <FlaskConical aria-hidden className="h-4 w-4 shrink-0" />
          <p>
            <b>Showing your simulation.</b> Every driver message, hold and approval from Demo studio appears here,
            exactly as real ones would on the live board.
          </p>
          <Link href="/simulator">Open Demo studio</Link>
        </div>
      )}
    </div>
  );
}

function DayNavigator({ board, path, sp }: { board: Board; path: string; sp: Params }) {
  const days = [-1, 0, 1, 2, 3, 4, 5].map((offset) => addDays(board.today, offset));
  return (
    <nav aria-label="Choose a day" className="ops-daybar">
      <Link
        className="ops-day-arrow"
        href={boardHref(path, board, sp, { date: addDays(board.day, -1) })}
        aria-label="Previous day"
      >
        <ChevronLeft aria-hidden className="h-4 w-4" />
      </Link>
      {days.map((d) => {
        const label = dayLabel(d, board.today);
        return (
          <Link
            key={d}
            href={boardHref(path, board, sp, { date: d === board.today ? null : d })}
            aria-current={d === board.day ? "date" : undefined}
            className="ops-day"
          >
            <span className="ops-day-rel">{label.relative}</span>
            <span className="ops-day-date">
              {new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                timeZone: "Asia/Kolkata",
              })}
            </span>
          </Link>
        );
      })}
      <Link
        className="ops-day-arrow"
        href={boardHref(path, board, sp, { date: addDays(board.day, 1) })}
        aria-label="Next day"
      >
        <ChevronRight aria-hidden className="h-4 w-4" />
      </Link>
      <form action={path} method="get" className="ops-day-pick">
        <input type="hidden" name="facility" value={board.facility.id} />
        {typeof sp.source === "string" && <input type="hidden" name="source" value={sp.source} />}
        <label className="sr-only" htmlFor="ops-date">
          Go to date
        </label>
        <CalendarDays aria-hidden className="h-4 w-4 text-slate-400" />
        <input id="ops-date" type="date" name="date" defaultValue={board.day} />
        <button type="submit">Go</button>
      </form>
    </nav>
  );
}

const RISK: Record<Risk, { label: string; tone: string }> = {
  ON_TIME: { label: "On time", tone: "ops-chip-green" },
  AT_RISK: { label: "Tight", tone: "ops-chip-amber" },
  LATE: { label: "Will miss slot", tone: "ops-chip-red" },
  NO_SLOT: { label: "No slot", tone: "ops-chip-red" },
  PENDING: { label: "Awaiting decision", tone: "ops-chip-violet" },
};

export function RiskChip({ shipment }: { shipment: BoardShipment }) {
  if (shipment.stage === "UNLOADING") return <span className="ops-chip ops-chip-teal">Unloading</span>;
  if (shipment.stage === "WAITING") return <span className="ops-chip ops-chip-amber">In yard</span>;
  if (shipment.stage === "DONE") return <span className="ops-chip ops-chip-grey">Done</span>;
  if (shipment.stage === "CANCELLED") return <span className="ops-chip ops-chip-grey">Cancelled</span>;
  if (!shipment.risk) return null;
  const label =
    shipment.risk === "PENDING" && shipment.request?.kind === "PROPOSED"
      ? "Awaiting driver"
      : RISK[shipment.risk].label;
  return <span className={`ops-chip ${RISK[shipment.risk].tone}`}>{label}</span>;
}

export function LoadChip({ load }: { load: BoardShipment["load"] }) {
  return <span className={`ops-load ops-load-${load.toLowerCase()}`}>{load}</span>;
}

export function ChangedTag() {
  return (
    <span className="ops-changed" title="Changed through the assistant or a planner decision">
      Updated
    </span>
  );
}

/** Big-number tiles for the top of each board. */
export function StatRow({
  items,
}: {
  items: {
    label: string;
    value: React.ReactNode;
    hint?: string;
    tone?: "blue" | "amber" | "red" | "teal" | "violet";
  }[];
}) {
  return (
    <dl className="ops-stats">
      {items.map((item) => (
        <div key={item.label} className="ops-stat" data-tone={item.tone ?? "blue"}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.hint && <p>{item.hint}</p>}
        </div>
      ))}
    </dl>
  );
}
