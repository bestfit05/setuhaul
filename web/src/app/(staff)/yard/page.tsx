import Link from "next/link";
import { CircleDot, Clock3, Hourglass, Lock, Truck, Warehouse } from "lucide-react";
import { q } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/staff";
import { dockEventAction, recordCheckinAction } from "@/app/actions";
import { Btn, EmptyState, Flash, inputCls } from "@/components/ui";
import { loadBoard } from "@/features/operations/board-source";
import type { Board, YardTruck } from "@/features/operations/board";
import { BoardHeader, LoadChip, StatRow, boardHref, time } from "@/features/operations/components/board-chrome";

export const dynamic = "force-dynamic";

/** Yard & docks: what is physically happening right now, and who is next. */
export default async function Yard({ searchParams }: PageProps<"/yard">) {
  const sp = await searchParams;
  const viewer = await requireWorkspaceAccess();
  // The yard is about the present moment, so it always shows the operational today.
  const { board, hasSandbox } = await loadBoard(viewer, { ...sp, date: undefined });
  const live = board.source === "live";
  const canRecord = live && !viewer.isDemo && viewer.role !== "COORDINATOR";
  const back = boardHref("/yard", board, sp, {});
  const docks = canRecord
    ? await q<{ dock_id: string; dock_code: string; dock_type: string }>(
        `SELECT dock_id, dock_code, dock_type FROM docks WHERE facility_id = $1 ORDER BY dock_code`,
        [board.facility.id],
      )
    : [];
  const events = live
    ? await q(
        `SELECT e.event_type, e.event_start_ts, e.event_end_ts${viewer.isDemo ? "" : ", e.reason"}, d.dock_code
           FROM dock_status_events e JOIN docks d USING(dock_id) WHERE d.facility_id = $1 ORDER BY event_start_ts DESC LIMIT 12`,
        [board.facility.id],
      )
    : [];
  const { yard } = board;
  const overdue = yard.unloading.filter((t) => t.overdue).length;
  const free = yard.docks.filter((d) => d.state === "FREE").length;

  return (
    <div className="space-y-6">
      <Flash params={sp} />
      <BoardHeader
        board={board}
        path="/yard"
        sp={sp}
        hasSandbox={hasSandbox}
        showDay={false}
        title="Yard & docks"
        description={`Right now, ${time(board.now)} IST: who is waiting, what is unloading and which docks are free.`}
      />

      <StatRow
        items={[
          { label: "Docks free", value: `${free}/${yard.docks.length}`, hint: "available this minute", tone: "teal" },
          {
            label: "Waiting in yard",
            value: yard.waiting.length,
            hint: "checked in, no dock yet",
            tone: yard.waiting.length ? "amber" : "blue",
          },
          {
            label: "Unloading",
            value: yard.unloading.length,
            hint: overdue ? `${overdue} past expected finish` : "all on schedule",
            tone: overdue ? "red" : "blue",
          },
          { label: "Arriving in 3 h", value: yard.arriving.length, hint: "by latest ETA" },
        ]}
      />

      <section className="ops-card">
        <header className="ops-card-head">
          <div>
            <h2>Dock status</h2>
            <p>Physical state now, and the next truck booked on each dock.</p>
          </div>
        </header>
        <div className="ops-dockgrid">
          {yard.docks.map((d) => (
            <div key={d.code} className="ops-dockcard" data-state={d.state}>
              <div className="flex items-center justify-between">
                <p className="ops-dock-code">{d.code}</p>
                <span className="ops-dockstate">
                  {d.state === "FREE" ? (
                    <CircleDot aria-hidden className="h-3.5 w-3.5" />
                  ) : d.state === "BLOCKED" ? (
                    <Lock aria-hidden className="h-3.5 w-3.5" />
                  ) : (
                    <Warehouse aria-hidden className="h-3.5 w-3.5" />
                  )}
                  {d.state === "FREE" ? "Free" : d.state === "BLOCKED" ? "Unavailable" : "Unloading"}
                </span>
              </div>
              <p className="ops-dock-type">{d.type.toLowerCase()}</p>
              <p className="ops-dock-now">
                {d.current ? <b>{d.current}</b> : <span className="text-slate-400">No truck</span>}
              </p>
              <p className="ops-dock-next">
                {d.next ? (
                  <>
                    Next: <b>{d.next.shipmentId}</b> at {time(d.next.start)}
                  </>
                ) : (
                  "Nothing else booked today"
                )}
              </p>
            </div>
          ))}
        </div>
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        <Column
          title="Arriving next"
          subtitle="On the road, by latest ETA."
          icon={Truck}
          empty="No trucks due in the next three hours."
        >
          {yard.arriving.map((t) => (
            <TruckCard
              key={t.shipmentId}
              t={t}
              board={board}
              sp={sp}
              label={`ETA ${time(t.since)}`}
              sub={t.dock ? `Booked ${t.dock} ${time(t.start)}` : "No dock booked"}
            >
              {canRecord && <RecordForm shipmentId={t.shipmentId} event="GATE_IN" back={back} label="Record gate-in" />}
            </TruckCard>
          ))}
        </Column>

        <Column
          title="Waiting in yard"
          subtitle="Checked in, waiting for a dock. Earliest first."
          icon={Hourglass}
          empty="The waiting area is clear."
        >
          {yard.waiting.map((t, i) => (
            <TruckCard
              key={t.shipmentId}
              t={t}
              board={board}
              sp={sp}
              position={i + 1}
              label={`In since ${time(t.since)}`}
              sub={
                t.dock ? `Planned ${t.dock} ${time(t.start)}${t.overdue ? " · slot passed" : ""}` : "No dock planned"
              }
              warn={t.overdue}
            >
              {canRecord && (
                <form action={recordCheckinAction} className="ops-inline-form">
                  <input type="hidden" name="shipment_id" value={t.shipmentId} />
                  <input type="hidden" name="event" value="DOCK_IN" />
                  <input type="hidden" name="back" value={back} />
                  <label className="sr-only" htmlFor={`dock-${t.shipmentId}`}>
                    Dock for {t.shipmentId}
                  </label>
                  <select id={`dock-${t.shipmentId}`} name="dock_id" required defaultValue="" className={inputCls}>
                    <option value="" disabled>
                      Choose dock
                    </option>
                    {docks.map((d) => (
                      <option key={d.dock_id} value={d.dock_id}>
                        {d.dock_code} · {d.dock_type.toLowerCase()}
                      </option>
                    ))}
                  </select>
                  <Btn size="sm">Dock in</Btn>
                </form>
              )}
            </TruckCard>
          ))}
        </Column>

        <Column
          title="Unloading now"
          subtitle="A dock stays busy until unloading is recorded complete."
          icon={Warehouse}
          empty="No unloading in progress."
        >
          {yard.unloading.map((t) => {
            const total = t.end && t.start ? t.end.getTime() - t.start.getTime() : 1;
            const done = t.start
              ? Math.min(100, Math.round(((board.now.getTime() - t.start.getTime()) / total) * 100))
              : 0;
            return (
              <TruckCard
                key={t.shipmentId}
                t={t}
                board={board}
                sp={sp}
                label={`Dock ${t.dock}`}
                sub={`${time(t.start)} → expected ${time(t.end)}`}
                warn={t.overdue}
              >
                <div className="ops-progress" aria-label={`${done}% of expected unload time`}>
                  <span style={{ width: `${done}%` }} data-overdue={t.overdue || undefined} />
                </div>
                {canRecord && (
                  <RecordForm shipmentId={t.shipmentId} event="UNLOAD_DONE" back={back} label="Unloading complete" />
                )}
              </TruckCard>
            );
          })}
        </Column>
      </div>

      {canRecord && (
        <section className="ops-card">
          <header className="ops-card-head">
            <div>
              <h2>Report a dock change</h2>
              <p>
                Breakdown, maintenance, block or reopening. Overlapping bookings are flagged; no truck is moved
                automatically.
              </p>
            </div>
          </header>
          <form action={dockEventAction} className="grid items-end gap-4 text-sm sm:grid-cols-2 xl:grid-cols-6">
            <input type="hidden" name="back" value={back} />
            <label className="font-medium text-slate-600">
              Dock
              <select name="dock_id" className={`${inputCls} mt-2`}>
                {docks.map((d) => (
                  <option key={d.dock_id} value={d.dock_id}>
                    {d.dock_code} · {d.dock_type.toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
            <label className="font-medium text-slate-600">
              What changed?
              <select name="event_type" className={`${inputCls} mt-2`}>
                <option value="BREAKDOWN">Breakdown</option>
                <option value="MAINTENANCE">Maintenance</option>
                <option value="MANUAL_BLOCK">Manual block</option>
                <option value="REOPENED">Reopened</option>
                <option value="CAPACITY_REDUCTION">Reduced capacity</option>
              </select>
            </label>
            <label className="font-medium text-slate-600">
              From · IST
              <input name="start" type="time" required defaultValue={time(board.now)} className={`${inputCls} mt-2`} />
            </label>
            <label className="font-medium text-slate-600">
              Until · IST
              <input name="end" type="time" className={`${inputCls} mt-2`} />
            </label>
            <label className="font-medium text-slate-600">
              Reason
              <input name="reason" required className={`${inputCls} mt-2`} placeholder="Dock leveller failure" />
            </label>
            <Btn>Save dock event</Btn>
          </form>
        </section>
      )}

      {live && events.length > 0 && (
        <section className="ops-card">
          <header className="ops-card-head">
            <div>
              <h2>Dock event history</h2>
              <p>Availability changes recorded at this facility.</p>
            </div>
          </header>
          <ul className="ops-list">
            {events.map((e, i) => (
              <li key={i} className="ops-list-row">
                <Clock3 aria-hidden className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1">
                  <b>{e.dock_code}</b> · {String(e.event_type).toLowerCase().replaceAll("_", " ")}
                  <span className="ops-list-sub">
                    {time(new Date(e.event_start_ts))} →{" "}
                    {e.event_end_ts ? time(new Date(e.event_end_ts)) : "until reopened"}
                    {e.reason ? ` · ${e.reason}` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {board.source === "sandbox" && (
        <p className="text-sm text-slate-500">
          Physical movements (gate-in, dock-in, unloading complete) are recorded by staff on the live board. The
          simulation changes plans and arrivals, which show up here and on the{" "}
          <Link href={boardHref("/schedule", board, sp, {})} className="font-medium text-indigo-600 underline">
            planner
          </Link>
          .
        </p>
      )}
    </div>
  );
}

function Column({
  title,
  subtitle,
  icon: Icon,
  empty,
  children,
}: {
  title: string;
  subtitle: string;
  icon: typeof Truck;
  empty: string;
  children: React.ReactNode[];
}) {
  return (
    <section className="ops-card">
      <header className="ops-card-head">
        <div className="flex items-start gap-3">
          <span className="ops-col-icon">
            <Icon aria-hidden className="h-4 w-4" />
          </span>
          <div>
            <h2>
              {title} <span className="ops-count">{children.length}</span>
            </h2>
            <p>{subtitle}</p>
          </div>
        </div>
      </header>
      {children.length === 0 ? <EmptyState icon={Icon} title={empty} /> : <ul className="space-y-3">{children}</ul>}
    </section>
  );
}

function TruckCard({
  t,
  board,
  sp,
  label,
  sub,
  position,
  warn,
  children,
}: {
  t: YardTruck;
  board: Board;
  sp: Record<string, string | string[] | undefined>;
  label: string;
  sub: string;
  position?: number;
  warn?: boolean;
  children?: React.ReactNode;
}) {
  const href =
    board.source === "live" ? `/shipments/${t.shipmentId}` : boardHref("/shipments", board, sp, { q: t.shipmentId });
  return (
    <li className="ops-truck" data-warn={warn || undefined}>
      <div className="flex items-start gap-3">
        {position && <span className="ops-truck-pos">{position}</span>}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={href} className="font-semibold text-[#0E1832] hover:underline">
              {t.shipmentId}
            </Link>
            <LoadChip load={t.load} />
            {t.priority !== "NORMAL" && (
              <span className={`ops-priority ops-priority-${t.priority.toLowerCase()}`}>
                {t.priority.toLowerCase()}
              </span>
            )}
          </div>
          <p className="ops-cell-sub">{t.driverName}</p>
        </div>
        <span className="ops-truck-label">{label}</span>
      </div>
      <p className="ops-truck-sub">{sub}</p>
      {children}
    </li>
  );
}

function RecordForm({
  shipmentId,
  event,
  back,
  label,
}: {
  shipmentId: string;
  event: string;
  back: string;
  label: string;
}) {
  return (
    <form action={recordCheckinAction} className="mt-3">
      <input type="hidden" name="shipment_id" value={shipmentId} />
      <input type="hidden" name="event" value={event} />
      <input type="hidden" name="back" value={back} />
      <Btn tone="ghost" size="sm" className="w-full">
        {label}
      </Btn>
    </form>
  );
}
