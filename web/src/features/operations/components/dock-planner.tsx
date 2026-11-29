import Link from "next/link";
import type { Board, BoardBlock } from "../board";
import { time } from "./board-chrome";

const KIND_LABEL: Record<BoardBlock["kind"], string> = {
  BOOKED: "Confirmed",
  HELD: "Held, waiting for planner",
  PROPOSED: "Offered, waiting for driver",
};

/** Dock-by-time timeline for one day. Server-rendered; every block links to its shipment. */
export function DockPlanner({ board, shipmentHref }: { board: Board; shipmentHref: (id: string) => string }) {
  const { start, end } = board.hours;
  const span = (end - start) * 60;
  const pos = (d: Date) => {
    const minutes = ((d.getTime() + 330 * 60_000) / 60_000) % 1440;
    const dayOffset =
      d.getTime() < new Date(`${board.day}T00:00:00+05:30`).getTime()
        ? -1440
        : d.getTime() >= new Date(`${board.day}T00:00:00+05:30`).getTime() + 86_400_000
          ? 1440
          : 0;
    return Math.max(0, Math.min(100, ((minutes + dayOffset - start * 60) / span) * 100));
  };
  const width = (a: Date, b: Date) => Math.max(0, pos(b) - pos(a));
  const hours = Array.from({ length: end - start + 1 }, (_, i) => start + i);

  return (
    <div className="ops-planner" role="region" aria-label="Dock timeline" tabIndex={0}>
      <div className="ops-planner-inner">
        <div className="ops-planner-head">
          <div className="ops-planner-dockcol">Dock</div>
          <div className="ops-planner-hours">
            {hours.map((h) => (
              <span key={h} style={{ left: `${((h - start) / (end - start)) * 100}%` }}>
                {String(h).padStart(2, "0")}:00
              </span>
            ))}
          </div>
        </div>

        {board.docks.map((dock) => (
          <div key={dock.id} className="ops-planner-row">
            <div className="ops-planner-dockcol">
              <p className="ops-dock-code">{dock.code}</p>
              <p className="ops-dock-type">{dock.type.toLowerCase()}</p>
              <div className="ops-util" title={`${dock.utilisation}% of open time used`}>
                <span style={{ width: `${dock.utilisation}%` }} />
              </div>
            </div>
            <div className="ops-planner-lane" role="list" aria-label={`${dock.code} bookings`}>
              {hours.map((h) => (
                <i
                  key={h}
                  aria-hidden
                  className="ops-gridline"
                  style={{ left: `${((h - start) / (end - start)) * 100}%` }}
                />
              ))}
              {dock.slots
                .filter((s) => !s.open)
                .map((s) => (
                  <i
                    key={s.start.toISOString()}
                    aria-hidden
                    className="ops-closed"
                    style={{ left: `${pos(s.start)}%`, width: `${width(s.start, s.end)}%` }}
                  />
                ))}
              {dock.outages.map((o, i) => (
                <div
                  key={i}
                  className="ops-outage"
                  style={{ left: `${pos(o.start)}%`, width: `${width(o.start, o.end)}%` }}
                  title={`${o.type.toLowerCase().replaceAll("_", " ")} · ${time(o.start)}–${time(o.end)}`}
                >
                  <span>{o.type === "MAINTENANCE" ? "Maintenance" : "Unavailable"}</span>
                </div>
              ))}
              {dock.blocks.map((b) => (
                <Link
                  key={b.key}
                  role="listitem"
                  href={shipmentHref(b.shipmentId)}
                  className="ops-block"
                  data-kind={b.kind}
                  data-priority={b.priority}
                  style={{ left: `${pos(b.start)}%`, width: `${width(b.start, b.end)}%` }}
                  title={`${b.shipmentId} · ${b.driverName} · ${time(b.start)}–${time(b.end)} · ${KIND_LABEL[b.kind]}`}
                  aria-label={`${b.shipmentId}, ${b.driverName}, ${time(b.start)} to ${time(b.end)}, ${KIND_LABEL[b.kind]}${b.changed ? ", updated" : ""}`}
                >
                  <span className="ops-block-id">
                    {b.changed && <i className="ops-block-dot" aria-hidden />}
                    {b.shipmentId}
                  </span>
                  <span className="ops-block-meta">
                    {time(b.start)}–{time(b.end)} · {b.driverName.split(" ")[0]}
                  </span>
                </Link>
              ))}
              {dock.unloading.map((u) => (
                <i
                  key={u.shipmentId}
                  className="ops-unloading"
                  style={{ left: `${pos(u.start)}%`, width: `${width(u.start, u.end)}%` }}
                  title={`${u.shipmentId} physically unloading`}
                />
              ))}
              {board.isToday && <i aria-hidden className="ops-now" style={{ left: `${pos(board.now)}%` }} />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PlannerLegend({ board }: { board: Board }) {
  return (
    <div className="ops-legend">
      <span>
        <i data-kind="BOOKED" />
        Confirmed
      </span>
      <span>
        <i data-kind="HELD" />
        Held · planner to decide
      </span>
      <span>
        <i data-kind="PROPOSED" />
        Offered · driver to accept
      </span>
      <span>
        <i className="ops-legend-outage" />
        Unavailable
      </span>
      <span>
        <i className="ops-legend-unloading" />
        Unloading now
      </span>
      <span>
        <i className="ops-block-dot" />
        Updated
      </span>
      {board.isToday && <span className="ops-legend-now">Now {time(board.now)}</span>}
    </div>
  );
}
