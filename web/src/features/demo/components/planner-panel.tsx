"use client";

import { useState } from "react";
import {
  CalendarCheck2,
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

function ApprovalCard({ view, busy, onCommand }: PlannerPanelProps) {
  const [reason, setReason] = useState("");
  const request = view.request;
  const pending = request?.status === "PENDING_APPROVAL";

  async function reject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      request &&
      reason.trim() &&
      (await onCommand({ action: "reject", requestId: request.id, reason: reason.trim() }))
    )
      setReason("");
  }

  return (
    <section className="demo-desk" data-attention={pending || undefined} aria-labelledby="planner-heading">
      <header className="demo-desk-header">
        <span className="demo-desk-icon">
          <CalendarCheck2 aria-hidden className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="planner-heading" className="demo-desk-title">
            Planner desk
          </h2>
          <p className="demo-desk-subtitle">Jaipur warehouse · approves every change</p>
        </div>
        {pending && <span className="demo-pulse">Needs you</span>}
      </header>

      <div className="p-5">
        {!request ? (
          <div className="demo-desk-empty">
            <Clock3 aria-hidden className="h-5 w-5 text-slate-400" />
            <p>Nothing to approve yet. When the driver picks a slot, it appears here.</p>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500">Request {request.id}</span>
              <Badge>{request.status}</Badge>
            </div>
            <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">
              {dockTime(request.option.start)} – {dockTime(request.option.end)}
              <span className="ml-2 text-sm font-medium text-slate-500">{request.option.dock_code}</span>
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{request.option.why}</p>
            {pending && (
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                <Timer aria-hidden className="h-3.5 w-3.5" />
                Held until {dockTime(request.expiresAt)} IST
              </p>
            )}
            {request.decision && (
              <p role="status" className="mt-3 rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                {request.decision}
              </p>
            )}

            {pending && (
              <div className="mt-5 space-y-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onCommand({ action: "approve", requestId: request.id })}
                  className={`${successButton} w-full`}
                >
                  <Check aria-hidden className="h-4 w-4" />
                  Approve slot
                </button>
                <form onSubmit={reject} className="flex gap-2">
                  <label htmlFor="reject-reason" className="sr-only">
                    Reason for rejecting
                  </label>
                  <input
                    id="reject-reason"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    maxLength={160}
                    placeholder="Reason, e.g. dock needed for priority load"
                    required
                    disabled={busy}
                    className={panelInput}
                  />
                  <button type="submit" disabled={busy || !reason.trim()} className={`${secondaryButton} shrink-0`}>
                    <X aria-hidden className="h-4 w-4" />
                    Reject
                  </button>
                </form>
                <p className="text-xs leading-relaxed text-slate-500">
                  Approving re-checks all rules first, so an outage or a competing truck can still stop it.
                </p>
              </div>
            )}
          </div>
        )}

        {view.booking && (
          <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
            <div>
              <p className="text-xs font-medium text-emerald-800">Confirmed appointment</p>
              <p className="mt-0.5 text-sm font-semibold text-slate-900">
                {view.booking.dock} · {dockTime(view.booking.start)} – {dockTime(view.booking.end)}
              </p>
            </div>
            <Check aria-hidden className="h-5 w-5 text-emerald-600" />
          </div>
        )}
        {view.booking && pending && (
          <p className="mt-2 text-xs text-slate-500">
            The current appointment stays in place until the replacement is approved.
          </p>
        )}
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
