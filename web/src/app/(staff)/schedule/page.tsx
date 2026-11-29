import Link from "next/link";
import { AlertTriangle, ArrowRight, CalendarCheck2, CalendarX2 } from "lucide-react";
import { requireWorkspaceAccess } from "@/lib/staff";
import { EmptyState } from "@/components/ui";
import { loadBoard } from "@/features/operations/board-source";
import {
  BoardHeader,
  RiskChip,
  StatRow,
  boardHref,
  dayLabel,
  time,
} from "@/features/operations/components/board-chrome";
import { DockPlanner, PlannerLegend } from "@/features/operations/components/dock-planner";

export const dynamic = "force-dynamic";

/** Dock planner: any day, live or the visitor's simulation. */
export default async function Schedule({ searchParams }: PageProps<"/schedule">) {
  const sp = await searchParams;
  const viewer = await requireWorkspaceAccess();
  const { board, hasSandbox } = await loadBoard(viewer, sp);
  const day = dayLabel(board.day, board.today);
  const blocks = board.docks.flatMap((d) => d.blocks);
  const openMinutes = board.docks.reduce((m, d) => m + d.slots.filter((s) => s.open).length, 0);
  const utilisation = board.docks.length
    ? Math.round(board.docks.reduce((m, d) => m + d.utilisation, 0) / board.docks.length)
    : 0;
  const attention = board.shipments.filter(
    (s) => s.risk === "LATE" || s.risk === "AT_RISK" || s.risk === "NO_SLOT" || s.risk === "PENDING",
  );
  const shipmentHref = (id: string) =>
    board.source === "sandbox" ? boardHref("/shipments", board, sp, { q: id, date: null }) : `/shipments/${id}`;

  return (
    <div className="space-y-6">
      <BoardHeader
        board={board}
        path="/schedule"
        sp={sp}
        hasSandbox={hasSandbox}
        title="Dock planner"
        description="Who unloads where and when. Pick any day to see how bookings fill it."
      />

      <StatRow
        items={[
          { label: "Confirmed bookings", value: board.summary.booked, hint: `${day.relative.toLowerCase()}` },
          {
            label: "Waiting for a decision",
            value: board.summary.held + board.summary.proposed,
            hint: `${board.summary.held} held · ${board.summary.proposed} offered`,
            tone: board.summary.held + board.summary.proposed ? "violet" : "blue",
          },
          { label: "Dock time used", value: `${utilisation}%`, hint: `${openMinutes} open slots`, tone: "teal" },
          {
            label: "Need attention",
            value: attention.length,
            hint: "late, tight, no slot or pending",
            tone: attention.length ? "amber" : "blue",
          },
        ]}
      />

      <section className="ops-card">
        <header className="ops-card-head">
          <div>
            <h2>{day.relative === "Today" ? "Today’s docks" : `${day.relative}’s docks`}</h2>
            <p>Select a truck to open it. Holds and offers become confirmed only after a decision.</p>
          </div>
          <PlannerLegend board={board} />
        </header>
        {board.docks.every((d) => !d.slots.length) ? (
          <EmptyState
            icon={CalendarX2}
            title="No slots on this day"
            body="The docks have no opening pattern for this date."
          />
        ) : (
          <DockPlanner board={board} shipmentHref={shipmentHref} />
        )}
        {!board.isToday && blocks.length === 0 && (
          <p className="ops-empty-day">
            <CalendarCheck2 aria-hidden className="h-4 w-4" />
            Nothing booked yet. The calendar is open: when a truck can’t be unloaded today, a planner can move it here,
            and it appears on this day.
          </p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="ops-card">
          <header className="ops-card-head">
            <div>
              <h2>Needs attention</h2>
              <p>Trucks whose plan is at risk on this day.</p>
            </div>
          </header>
          {attention.length === 0 ? (
            <p className="ops-quiet">Every truck on this day has a plan that works.</p>
          ) : (
            <ul className="ops-list">
              {attention.slice(0, 8).map((s) => (
                <li key={s.id}>
                  <Link href={shipmentHref(s.id)} className="ops-list-row">
                    <span className="min-w-0 flex-1">
                      <b>{s.id}</b> <span className="text-slate-500">· {s.driverName}</span>
                      <span className="ops-list-sub">
                        ETA {time(s.eta)} → ready {time(s.readyAt)}
                        {s.appointment
                          ? ` · booked ${s.appointment.dock} ${time(s.appointment.start)}`
                          : " · no slot yet"}
                      </span>
                    </span>
                    <RiskChip shipment={s} />
                    <ArrowRight aria-hidden className="h-4 w-4 text-slate-300" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="ops-card">
          <header className="ops-card-head">
            <div>
              <h2>Unavailable dock time</h2>
              <p>Excluded automatically when the engine looks for safe slots.</p>
            </div>
          </header>
          {board.docks.every((d) => !d.outages.length) ? (
            <p className="ops-quiet">All docks are available on this day.</p>
          ) : (
            <ul className="ops-list">
              {board.docks.flatMap((d) =>
                d.outages.map((o, i) => (
                  <li key={`${d.id}-${i}`} className="ops-list-row">
                    <AlertTriangle aria-hidden className="h-4 w-4 shrink-0 text-rose-500" />
                    <span className="min-w-0 flex-1">
                      <b>{d.code}</b> · {time(o.start)}–{time(o.end)}
                      <span className="ops-list-sub">{o.type.toLowerCase().replaceAll("_", " ")}</span>
                    </span>
                  </li>
                )),
              )}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
