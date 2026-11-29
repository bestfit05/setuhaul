import Link from "next/link";
import { ArrowRight, MessageCircle, Search } from "lucide-react";
import { requireWorkspaceAccess } from "@/lib/staff";
import { EmptyState } from "@/components/ui";
import { loadBoard } from "@/features/operations/board-source";
import type { BoardShipment, Stage } from "@/features/operations/board";
import {
  BoardHeader,
  ChangedTag,
  LoadChip,
  RiskChip,
  StatRow,
  boardHref,
  dayLabel,
  time,
} from "@/features/operations/components/board-chrome";

export const dynamic = "force-dynamic";

const GROUPS: { id: string; label: string; stages: Stage[] }[] = [
  { id: "all", label: "All", stages: ["ON_THE_WAY", "WAITING", "UNLOADING", "DONE", "CANCELLED"] },
  { id: "arriving", label: "On the way", stages: ["ON_THE_WAY"] },
  { id: "yard", label: "In the yard", stages: ["WAITING"] },
  { id: "unloading", label: "Unloading", stages: ["UNLOADING"] },
  { id: "closed", label: "Done", stages: ["DONE", "CANCELLED"] },
];
const single = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/** Shipment board: every truck for the day, its arrival, its plan and whether that plan still works. */
export default async function Shipments({ searchParams }: PageProps<"/shipments">) {
  const sp = await searchParams;
  const viewer = await requireWorkspaceAccess();
  const { board, hasSandbox } = await loadBoard(viewer, sp);
  const group = GROUPS.find((g) => g.id === single(sp.status)) ?? GROUPS[0];
  const query = single(sp.q).trim().toLowerCase().slice(0, 60);
  const visible = board.shipments.filter(
    (s) =>
      group.stages.includes(s.stage) &&
      (!query || [s.id, s.order, s.driverName].some((v) => v.toLowerCase().includes(query))),
  );
  const count = (stages: Stage[]) => board.shipments.filter((s) => stages.includes(s.stage)).length;
  const onTheWay = board.shipments.filter((s) => s.stage === "ON_THE_WAY");
  const detailHref = (id: string) =>
    board.source === "live" ? `/shipments/${id}` : boardHref("/schedule", board, sp, { q: null, status: null });

  return (
    <div className="space-y-6">
      <BoardHeader
        board={board}
        path="/shipments"
        sp={sp}
        hasSandbox={hasSandbox}
        title="Shipments"
        description="Every truck, when it really arrives, and whether its dock plan still works."
      />

      <StatRow
        items={[
          {
            label: "On the way",
            value: onTheWay.length,
            hint: `${onTheWay.filter((s) => s.etaFromDriver).length} updated by drivers`,
          },
          {
            label: "Will miss or tight",
            value: board.summary.atRisk,
            hint: "ETA + buffer vs booked slot",
            tone: board.summary.atRisk ? "red" : "blue",
          },
          {
            label: "No slot yet",
            value: board.summary.noSlot,
            hint: "need options or a planner",
            tone: board.summary.noSlot ? "amber" : "blue",
          },
          {
            label: "Plans updated",
            value: board.summary.changed,
            hint: "through the assistant or a planner",
            tone: "teal",
          },
        ]}
      />

      <section className="ops-card">
        <header className="ops-card-head">
          <nav aria-label="Filter by stage" className="ops-tabs">
            {GROUPS.map((g) => (
              <Link
                key={g.id}
                href={boardHref("/shipments", board, sp, { status: g.id === "all" ? null : g.id })}
                aria-current={g.id === group.id ? "page" : undefined}
              >
                {g.label}
                <span>{count(g.stages)}</span>
              </Link>
            ))}
          </nav>
          <form action="/shipments" method="get" className="ops-search">
            <input type="hidden" name="facility" value={board.facility.id} />
            {board.day !== board.today && <input type="hidden" name="date" value={board.day} />}
            {typeof sp.source === "string" && <input type="hidden" name="source" value={sp.source} />}
            {group.id !== "all" && <input type="hidden" name="status" value={group.id} />}
            <Search aria-hidden className="h-4 w-4 text-slate-400" />
            <label htmlFor="shipment-search" className="sr-only">
              Search shipments
            </label>
            <input id="shipment-search" name="q" defaultValue={query} placeholder="Shipment, order or driver" />
          </form>
        </header>

        {visible.length === 0 ? (
          <EmptyState
            title={
              board.isToday
                ? "No shipments match"
                : `Nothing booked ${dayLabel(board.day, board.today).relative.toLowerCase()}`
            }
            body={
              board.isToday
                ? "Try another stage or clear the search."
                : "Trucks appear here when they are booked or held on this day."
            }
          />
        ) : (
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Truck</th>
                  <th scope="col">Load</th>
                  <th scope="col">Arrival</th>
                  <th scope="col">Dock plan</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => (
                  <Row
                    key={s.id}
                    s={s}
                    today={board.today}
                    href={detailHref(s.id)}
                    highlight={!!query && s.id.toLowerCase() === query}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Row({ s, today, href, highlight }: { s: BoardShipment; today: string; href: string; highlight: boolean }) {
  const planDay = s.appointment && s.appointment.day !== today ? dayLabel(s.appointment.day, today).relative : null;
  return (
    <tr data-highlight={highlight || undefined}>
      <td>
        <div className="flex items-center gap-2">
          <b className="text-[#0E1832]">{s.id}</b>
          {s.priority !== "NORMAL" && (
            <span className={`ops-priority ops-priority-${s.priority.toLowerCase()}`}>{s.priority.toLowerCase()}</span>
          )}
          {s.changed && <ChangedTag />}
        </div>
        <p className="ops-cell-sub">
          {s.driverName} · {s.order}
        </p>
      </td>
      <td>
        <LoadChip load={s.load} />
        <p className="ops-cell-sub">
          {(s.weightKg / 1000).toFixed(1)} t · {s.unloadMin} min
        </p>
      </td>
      <td>
        <p className="font-semibold tabular-nums text-[#0E1832]">
          {time(s.eta)}
          {s.etaFromDriver && (
            <MessageCircle aria-label="Reported by the driver" className="ml-1.5 inline h-3.5 w-3.5 text-emerald-600" />
          )}
        </p>
        <p className="ops-cell-sub">
          ready {time(s.readyAt)} · {s.etaConfidence.toLowerCase()} confidence
        </p>
      </td>
      <td>
        {s.request ? (
          <>
            <p className="font-semibold text-violet-800">
              {s.request.dock} · {time(s.request.start)}–{time(s.request.end)}
            </p>
            <p className="ops-cell-sub">
              {s.request.kind === "PROPOSED" ? "offered to driver" : "held for approval"}
              {s.appointment ? ` · was ${s.appointment.dock} ${time(s.appointment.start)}` : ""}
            </p>
          </>
        ) : s.appointment ? (
          <>
            <p className="font-semibold text-[#0E1832]">
              {s.appointment.dock} · {time(s.appointment.start)}–{time(s.appointment.end)}
            </p>
            <p className="ops-cell-sub">{planDay ? `${planDay}` : "today"}</p>
          </>
        ) : (
          <p className="text-slate-400">No dock booked</p>
        )}
      </td>
      <td>
        <RiskChip shipment={s} />
      </td>
      <td className="text-right">
        <Link href={href} className="ops-row-link" aria-label={`Open ${s.id}`}>
          <ArrowRight aria-hidden className="h-4 w-4" />
        </Link>
      </td>
    </tr>
  );
}
