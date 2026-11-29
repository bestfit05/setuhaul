"use client";
import type { CSSProperties } from "react";
import { useState } from "react";
import type { EnginePlannerView } from "../contracts";
import styles from "./planner.module.css";

const time = (value: string) =>
  new Date(value).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** Bars depict actual fixture intervals. Empty space is not advertised as validated availability. */
export function DockTimeline({
  view,
  selectedId,
  onSelect,
  disabled,
}: {
  view: EnginePlannerView;
  selectedId: string;
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  const [wholeDay, setWholeDay] = useState(false);
  if (!view.timeline) return null;
  const { opening, closing, docks } = view.timeline;
  const open = new Date(opening).getTime(),
    close = new Date(closing).getTime();
  const ready = view.earliest ? new Date(view.earliest).getTime() : open;
  const roundedReady = Math.floor((ready + 330 * 60000) / 3600000) * 3600000 - 330 * 60000;
  const start = wholeDay ? open : Math.min(close - 3600000, Math.max(open, roundedReady - 3600000));
  const end = wholeDay ? close : Math.min(close, start + 6 * 3600000),
    duration = end - start;
  const position = (from: string, to: string): CSSProperties => ({
    left: `${Math.max(0, ((new Date(from).getTime() - start) / duration) * 100)}%`,
    width: `${Math.max(0, ((Math.min(new Date(to).getTime(), end) - Math.max(new Date(from).getTime(), start)) / duration) * 100)}%`,
  });
  const hours = Math.round(duration / 3600000);
  const tickHours = hours <= 8 ? 1 : 2;
  const ticks = Array.from({ length: Math.floor(hours / tickHours) + 1 }, (_, index) =>
    new Date(start + index * tickHours * 3600000).toISOString(),
  );
  return (
    <div className={styles.timelineView}>
      <div className={styles.timelineRange}>
        <strong>
          {time(new Date(start).toISOString())}–{time(new Date(end).toISOString())} IST
        </strong>
        <div>
          <button type="button" aria-pressed={!wholeDay} onClick={() => setWholeDay(false)}>
            Around arrival
          </button>
          <button type="button" aria-pressed={wholeDay} onClick={() => setWholeDay(true)}>
            Whole day
          </button>
        </div>
      </div>
      <div className={styles.timelineLegend}>
        <span>
          <i data-kind="suggested" />
          Suggested slot
        </span>
        <span>
          <i data-kind="booked" />
          Booked / held
        </span>
        <span>
          <i data-kind="outage" />
          Unavailable
        </span>
        <span>
          <i data-kind="occupied" />
          Unloading
        </span>
      </div>
      <div className={styles.timelineScroll}>
        <div className={styles.timelineCanvas}>
          <div className={styles.timelineAxis}>
            <span>Dock · IST</span>
            <div>
              {ticks.map((tick, index) => (
                <span key={tick} style={{ left: `${((index * tickHours) / hours) * 100}%` }}>
                  {time(tick)}
                </span>
              ))}
            </div>
          </div>
          {docks.map((dock) => (
            <div className={`${styles.dockRow} ${!dock.compatible ? styles.incompatible : ""}`} key={dock.id}>
              <div className={styles.dockLabel}>
                <strong>{dock.code}</strong>
                <span>{dock.type.toLowerCase()}</span>
              </div>
              <div className={styles.dockTrack}>
                {ticks.map((tick, index) => (
                  <i
                    key={tick}
                    className={styles.hourLine}
                    style={{ left: `${((index * tickHours) / hours) * 100}%` }}
                  />
                ))}
                {dock.events
                  .filter((event) => new Date(event.end).getTime() > start && new Date(event.start).getTime() < end)
                  .map((event) => (
                    <div
                      key={event.id}
                      className={styles.resourceEvent}
                      data-kind={event.kind}
                      style={position(event.start, event.end)}
                      title={`${dock.code}: ${event.label}, ${time(event.start)}–${time(event.end)} IST`}
                    >
                      <span>
                        {event.kind === "closed"
                          ? "Closed"
                          : event.kind === "outage"
                            ? "Blocked"
                            : event.kind === "occupied"
                              ? "In dock"
                              : "Booked"}
                      </span>
                    </div>
                  ))}
                {view.options
                  .filter(
                    (option) =>
                      option.dock_id === dock.id &&
                      new Date(option.end).getTime() > start &&
                      new Date(option.start).getTime() < end,
                  )
                  .map((option) => (
                    <button
                      key={option.option_id}
                      type="button"
                      className={styles.timelineOption}
                      aria-label={`Compare ${dock.code} ${time(option.start)} to ${time(option.end)} IST`}
                      aria-pressed={option.option_id === selectedId}
                      disabled={disabled}
                      style={position(option.start, option.end)}
                      onClick={() => onSelect(option.option_id)}
                      title={`${time(option.start)}–${time(option.end)} · ${option.why}`}
                    >
                      <span>{time(option.start)}</span>
                    </button>
                  ))}
                {view.earliest &&
                  new Date(view.earliest).getTime() >= start &&
                  new Date(view.earliest).getTime() <= end && (
                    <span
                      className={styles.readyLine}
                      style={{ left: `${((new Date(view.earliest).getTime() - start) / duration) * 100}%` }}
                      aria-hidden
                    />
                  )}
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className={styles.timelineHint}>
        Select a blue suggestion to compare it. Only suggested intervals have passed all shipment checks. Unloading and
        capacity are shown for the demo snapshot.
      </p>
    </div>
  );
}
