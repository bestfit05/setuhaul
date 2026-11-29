"use client";

import { useState } from "react";
import { ChevronDown, Users } from "lucide-react";
import type { DemoCommand, DemoDriver } from "../types";

const STATE: Record<DemoDriver["state"], { label: string; tone: string }> = {
  IDLE: { label: "Not started", tone: "idle" },
  TALKING: { label: "Talking", tone: "talking" },
  HELD: { label: "Slot held", tone: "held" },
  PROPOSED: { label: "Offer waiting", tone: "proposed" },
  BOOKED: { label: "Rebooked", tone: "booked" },
  ESCALATED: { label: "Needs a person", tone: "case" },
};
const FEATURED = 5;

/**
 * Play any driver. All drivers share one warehouse, so a slot one of them holds disappears for the others —
 * exactly what happens when several trucks are late at once.
 */
export function DriverSwitcher({
  drivers,
  busy,
  onCommand,
}: {
  drivers: DemoDriver[];
  busy: boolean;
  onCommand: (c: DemoCommand) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? drivers : drivers.slice(0, FEATURED);
  const touched = drivers.filter((d) => d.state !== "IDLE").length;

  return (
    <section aria-labelledby="drivers-heading" className="demo-drivers">
      <div className="demo-drivers-head">
        <h2 id="drivers-heading" className="demo-eyebrow">
          <Users aria-hidden className="mr-1.5 inline h-3.5 w-3.5" />
          Drivers on the road · tap one to play them
        </h2>
        <p className="text-xs text-slate-500">
          {touched} of {drivers.length} drivers active in your simulation
        </p>
      </div>
      <div className="demo-driver-list" role="group" aria-label="Drivers">
        {visible.map((driver) => {
          const state = STATE[driver.state];
          return (
            <button
              key={driver.driverId}
              type="button"
              disabled={busy || driver.active}
              aria-pressed={driver.active}
              onClick={() => onCommand({ action: "driver", driverId: driver.driverId })}
              className="demo-driver"
              data-active={driver.active || undefined}
            >
              <span className="demo-driver-avatar" aria-hidden>
                {driver.name
                  .split(" ")
                  .map((p) => p[0])
                  .join("")
                  .slice(0, 2)}
              </span>
              <span className="min-w-0 flex-1 text-left">
                <span className="demo-driver-name">{driver.name}</span>
                <span className="demo-driver-meta">
                  {driver.shipmentIds.join(" · ")} · ETA {driver.eta}
                </span>
              </span>
              <span className="demo-driver-state" data-tone={state.tone}>
                {driver.active ? "Playing" : state.label}
              </span>
            </button>
          );
        })}
        {drivers.length > FEATURED && (
          <button
            type="button"
            className="demo-driver-more"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
          >
            {showAll ? "Fewer drivers" : `+${drivers.length - FEATURED} more drivers`}
            <ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${showAll ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>
    </section>
  );
}
