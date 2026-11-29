"use client";

import { useState } from "react";
import {
  CalendarCheck2,
  CalendarPlus,
  Check,
  Clock3,
  FlaskConical,
  MessageSquare,
  ShieldAlert,
  Timer,
  Truck,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui";
import type { DemoCommand, DemoView } from "../types";
import { dockTime, panelInput, primaryButton, secondaryButton, successButton } from "./presentation";

interface PlannerPanelProps {
  view: DemoView;
  busy: boolean;
  onCommand: (command: DemoCommand) => Promise<boolean>;
}

/** The warehouse side of the same sandbox: approve or reject, take over, and stress-test the decision. */
export function PlannerPanel({ view, busy, onCommand }: PlannerPanelProps) {
  return (
    <div className="space-y-4">
      <ApprovalCard view={view} busy={busy} onCommand={onCommand} />
      {view.escalation && <EscalationCard escalation={view.escalation} />}
      <CoordinatorCard view={view} busy={busy} onCommand={onCommand} />
      <WhatIfCard view={view} busy={busy} onCommand={onCommand} />
    </div>
  );
}

const dayOf = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** Planner desk: every request waiting on the planner, across all drivers, plus cases that need a person. */
function ApprovalCard({ view, busy, onCommand }: PlannerPanelProps) {
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const tomorrow = (iso: string) => dayOf(iso) !== view.today;
  const offerable = view.cases.filter((c) => c.nextDay && !c.offered);
  const attention = view.queue.length + offerable.length;
  const bookingDay = view.booking && tomorrow(view.booking.start) ? dayOf(view.booking.start) : null;

  async function reject(event: React.FormEvent<HTMLFormElement>, requestId: string) {
    event.preventDefault();
    if (reason.trim() && (await onCommand({ action: "reject", requestId, reason: reason.trim() }))) {
      setReason("");
      setRejecting(null);
    }
  }

  return (
    <section className="demo-desk" data-attention={attention > 0 || undefined} aria-labelledby="planner-heading">
      <header className="demo-desk-header">
        <span className="demo-desk-icon">
          <CalendarCheck2 aria-hidden className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="planner-heading" className="demo-desk-title">
            Planner desk
          </h2>
          <p className="demo-desk-subtitle">Every driver’s request lands here · nothing books without you</p>
        </div>
        {attention > 0 && <span className="demo-pulse">{attention} waiting</span>}
      </header>

      <div className="space-y-3 p-5">
        {attention === 0 && (
          <div className="demo-desk-empty">
            <Clock3 aria-hidden className="h-5 w-5 text-slate-400" />
            <p>Nothing to decide. When any driver picks a slot, it appears here.</p>
          </div>
        )}

        {view.queue.map((item) => {
          const mine = item.driverId === view.driverId;
          const held = item.status === "PENDING_APPROVAL";
          return (
            <div key={item.requestId} className="demo-queue-item" data-mine={mine || undefined}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-slate-900">{item.driverName}</p>
                <span className="text-xs text-slate-500">{item.shipmentId}</span>
                {mine && <span className="demo-tag">Playing</span>}
                <span className="ml-auto">
                  <Badge tone={held ? "warning" : "accent"}>{held ? "Held" : "Offered to driver"}</Badge>
                </span>
              </div>
              <p className="mt-1.5 text-lg font-semibold tracking-tight text-slate-900">
                {dockTime(item.option.start)} – {dockTime(item.option.end)}
                <span className="ml-2 text-sm font-medium text-slate-500">
                  {item.option.dock_code}
                  {tomorrow(item.option.start) ? " · tomorrow" : ""}
                </span>
              </p>
              <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-amber-700">
                <Timer aria-hidden className="h-3.5 w-3.5" />
                {held ? "Held" : "Offer open"} until {dockTime(item.expiresAt)} IST
              </p>
              {held &&
                (rejecting === item.requestId ? (
                  <form onSubmit={(e) => void reject(e, item.requestId)} className="mt-3 flex gap-2">
                    <label htmlFor={`reject-${item.requestId}`} className="sr-only">
                      Reason for rejecting
                    </label>
                    <input
                      id={`reject-${item.requestId}`}
                      autoFocus
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={160}
                      placeholder="Reason, e.g. dock needed for a priority load"
                      required
                      disabled={busy}
                      className={panelInput}
                    />
                    <button type="submit" disabled={busy || !reason.trim()} className={`${secondaryButton} shrink-0`}>
                      <X aria-hidden className="h-4 w-4" />
                      Reject
                    </button>
                  </form>
                ) : (
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onCommand({ action: "approve", requestId: item.requestId })}
                      className={`${successButton} flex-1`}
                    >
                      <Check aria-hidden className="h-4 w-4" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRejecting(item.requestId)}
                      className={secondaryButton}
                    >
                      Reject…
                    </button>
                  </div>
                ))}
            </div>
          );
        })}

        {offerable.map((c) => (
          <div key={c.id} className="demo-queue-item" data-case>
            <div className="flex flex-wrap items-center gap-2">
              <ShieldAlert aria-hidden className="h-4 w-4 text-amber-600" />
              <p className="text-sm font-semibold text-slate-900">{c.driverName}</p>
              <span className="text-xs text-slate-500">{c.shipmentId}</span>
              <span className="ml-auto">
                <Badge tone="warning">No slot today</Badge>
              </span>
            </div>
            <p className="mt-1.5 text-sm text-slate-700">
              Earliest safe slot tomorrow:{" "}
              <b>
                {c.nextDay!.dock_code} {dockTime(c.nextDay!.start)}–{dockTime(c.nextDay!.end)}
              </b>
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onCommand({ action: "offerNextDay", driverId: c.driverId })}
              className={`${primaryButton} mt-3 w-full`}
            >
              <CalendarPlus aria-hidden className="h-4 w-4" />
              Offer tomorrow’s slot to {c.driverName.split(" ")[0]}
            </button>
          </div>
        ))}

        {view.booking && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
            <div>
              <p className="text-xs font-medium text-emerald-800">
                {view.drivers.find((d) => d.active)?.name ?? "Driver"} · current appointment
              </p>
              <p className="mt-0.5 text-sm font-semibold text-slate-900">
                {view.booking.dock} · {dockTime(view.booking.start)} – {dockTime(view.booking.end)}
                {bookingDay ? " · tomorrow" : ""}
              </p>
            </div>
            <Check aria-hidden className="h-5 w-5 text-emerald-600" />
          </div>
        )}
        <a className="demo-board-link" href={`/schedule?source=sandbox${bookingDay ? `&date=${bookingDay}` : ""}`}>
          See it on the Dock planner{bookingDay ? " (tomorrow)" : ""} →
        </a>
      </div>
    </section>
  );
}

function EscalationCard({ escalation }: { escalation: NonNullable<DemoView["escalation"]> }) {
  return (
    <section className="app-card border-amber-200" aria-labelledby="escalation-heading">
      <div className="p-5">
        <div className="flex items-center gap-2">
          <ShieldAlert aria-hidden className="h-4 w-4 text-amber-600" />
          <h2 id="escalation-heading" className="text-[15px] font-semibold text-slate-900">
            Case opened for a coordinator
          </h2>
        </div>
        <p className="mt-2 text-sm font-medium text-slate-800">{escalation.reason}</p>
        <p className="mt-1 text-sm leading-relaxed text-slate-600">{escalation.summary}</p>
        {escalation.constraints.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-slate-600">
            {escalation.constraints.map((constraint, index) => (
              <li key={`${constraint}-${index}`} className="border-l-2 border-amber-200 pl-2.5">
                {constraint}
              </li>
            ))}
          </ul>
        )}
        {escalation.rejectedReasons.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="font-medium text-slate-700">Why no slot was safe</summary>
            <ul className="mt-2 space-y-1.5 text-slate-600">
              {escalation.rejectedReasons.map((reason, index) => (
                <li key={`${reason}-${index}`}>• {reason}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}

function CoordinatorCard({ view, busy, onCommand }: PlannerPanelProps) {
  const [reply, setReply] = useState("");
  const human = view.mode === "HUMAN";

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reply.trim() && (await onCommand({ action: "operatorReply", text: reply.trim() }))) setReply("");
  }

  return (
    <section className="app-card" aria-labelledby="coordinator-heading">
      <div className="p-5">
        <div className="flex items-center gap-2">
          <UserRound aria-hidden className="h-4 w-4 text-indigo-500" />
          <h2 id="coordinator-heading" className="text-[15px] font-semibold text-slate-900">
            Human takeover
          </h2>
          {human && (
            <span className="ml-auto">
              <Badge tone="warning">Assistant paused</Badge>
            </span>
          )}
        </div>
        {human ? (
          <div className="mt-3 space-y-2">
            <form onSubmit={send} className="flex gap-2">
              <label htmlFor="coordinator-reply" className="sr-only">
                Reply as the coordinator
              </label>
              <input
                id="coordinator-reply"
                value={reply}
                onChange={(event) => setReply(event.target.value)}
                disabled={busy}
                maxLength={1000}
                placeholder="Reply to the driver…"
                required
                className={panelInput}
              />
              <button type="submit" disabled={busy || !reply.trim()} className={`${primaryButton} shrink-0`}>
                <MessageSquare aria-hidden className="h-4 w-4" />
                Send
              </button>
            </form>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onCommand({ action: "resume" })}
              className={`${secondaryButton} w-full`}
            >
              Hand back to assistant
            </button>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm leading-relaxed text-slate-600">
              A person can step in at any time; the assistant then stays quiet.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onCommand({ action: "takeover" })}
              className={secondaryButton}
            >
              Take over
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function WhatIfCard({ view, busy, onCommand }: PlannerPanelProps) {
  const hasOptions = !!view.analysis?.options.length;
  const pending = view.request?.status === "PENDING_APPROVAL";
  const tests = [
    { label: "Another truck grabs a slot", icon: Truck, command: { action: "compete" } as const, enabled: hasOptions },
    {
      label: "A dock breaks down",
      icon: Wrench,
      command: { action: "outage" } as const,
      enabled: hasOptions || pending,
    },
    { label: "The hold times out", icon: Timer, command: { action: "expire" } as const, enabled: pending },
  ];
  return (
    <section className="demo-whatif" aria-labelledby="whatif-heading">
      <div className="flex items-center gap-2">
        <FlaskConical aria-hidden className="h-4 w-4 text-indigo-500" />
        <h2 id="whatif-heading" className="text-[15px] font-semibold text-slate-900">
          What if something goes wrong?
        </h2>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        Try these after the driver picks a slot, then approve. The system refuses anything unsafe.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {tests.map(({ label, icon: Icon, command, enabled }) => (
          <button
            key={label}
            type="button"
            disabled={busy || !enabled}
            onClick={() => void onCommand(command)}
            className="demo-whatif-btn"
          >
            <Icon aria-hidden className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
