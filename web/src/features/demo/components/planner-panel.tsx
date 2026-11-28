"use client";

import { useState } from "react";
import { CalendarCheck2, Check, Clock3, MessageSquare, ShieldAlert, UserRound, X } from "lucide-react";
import { Badge, Card } from "@/components/ui";
import type { DemoCommand, DemoView } from "../types";
import { dockTime, panelInput, primaryButton, secondaryButton } from "./presentation";

interface PlannerPanelProps { view: DemoView; busy: boolean; onCommand: (command: DemoCommand) => Promise<boolean> }

/** Planner and failure exercises operate on the same isolated session as the driver panel. */
export function PlannerPanel({ view, busy, onCommand }: PlannerPanelProps) {
  const [reason, setReason] = useState("");
  const [reply, setReply] = useState("");
  const pending = view.request?.status === "PENDING_APPROVAL";
  const hasOptions = !!view.analysis?.options.length;

  async function reject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view.request && reason.trim() && await onCommand({ action: "reject", requestId: view.request.id, reason: reason.trim() })) setReason("");
  }
  async function operatorReply(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reply.trim() && await onCommand({ action: "operatorReply", text: reply.trim() })) setReply("");
  }

  return (
    <div className="space-y-5">
      <Card title={<span className="inline-flex items-center gap-2"><CalendarCheck2 aria-hidden className="h-4 w-4 text-[#537562]" />Planner desk</span>} subtitle="Review the driver’s request before committing capacity.">
        {!view.request ? <div className="rounded-xl bg-[#f7f9f7] px-4 py-5"><p className="text-sm font-medium text-slate-600">No request awaiting approval</p><p className="mt-2 text-xs leading-relaxed text-slate-400">Have the driver select one of the engine’s feasible options. Browsing options alone does not create a request.</p></div> : <div>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-medium text-slate-500">{view.request.id}</span><Badge>{view.request.status}</Badge></div>
          <p className="mt-4 text-lg font-semibold tracking-tight text-slate-800">{view.request.option.dock_code} · {dockTime(view.request.option.start)}–{dockTime(view.request.option.end)} <span className="text-xs font-normal text-slate-400">IST</span></p>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">{view.request.option.why}</p>
          {pending && <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-amber-700"><Clock3 aria-hidden className="h-3.5 w-3.5" />Hold expires at {dockTime(view.request.expiresAt)} IST</p>}
          {view.request.decision && <p role="status" className="mt-3 rounded-lg bg-[#f4f7f5] px-3 py-2.5 text-xs leading-relaxed text-slate-600">{view.request.decision}</p>}
          {pending && <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
            <button disabled={busy} onClick={() => void onCommand({ action: "approve", requestId: view.request!.id })} className={`${primaryButton} w-full`}><Check aria-hidden className="h-4 w-4" />Approve after rechecking</button>
            <form onSubmit={reject} className="flex gap-2"><label htmlFor="demo-reject-reason" className="sr-only">Reason for rejecting the booking request</label><input id="demo-reject-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={160} placeholder="Reason for rejection" required disabled={busy} className={panelInput} /><button type="submit" disabled={busy || !reason.trim()} className={`${secondaryButton} shrink-0`}><X aria-hidden className="h-3.5 w-3.5" />Reject</button></form>
            <p className="text-[11px] leading-relaxed text-slate-400">Approval runs the rules again. An outage, expired hold or competing reservation can still prevent confirmation.</p>
          </div>}
        </div>}
        {view.booking && <div className="mt-5 border-t border-slate-100 pt-4"><p className="text-xs font-medium text-slate-500">Current appointment</p><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold text-slate-800">{view.booking.dock} · {dockTime(view.booking.start)}–{dockTime(view.booking.end)} IST</p><Badge tone="success">Confirmed</Badge></div><p className="mt-1 text-[11px] text-slate-400">{view.booking.id}</p>{pending && <p className="mt-2 text-xs leading-relaxed text-slate-400">This appointment remains in place until a replacement is safely approved.</p>}</div>}
      </Card>

      {view.escalation && <Card title={<span className="inline-flex items-center gap-2"><ShieldAlert aria-hidden className="h-4 w-4 text-amber-600" />Coordinator handoff</span>} subtitle={view.escalation.id}>
        <p className="text-sm font-medium text-slate-800">{view.escalation.reason}</p><p className="mt-2 text-xs leading-relaxed text-slate-500">{view.escalation.summary}</p>
        {view.escalation.constraints.length > 0 && <div className="mt-4"><h4 className="text-xs font-medium text-slate-600">Driver constraints</h4><ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-500">{view.escalation.constraints.map((constraint, index) => <li key={`${constraint}-${index}`} className="border-l-2 border-slate-200 pl-2.5">{constraint}</li>)}</ul></div>}
        {view.escalation.rejectedReasons.length > 0 && <details className="mt-4 rounded-lg bg-[#f8faf9] px-3 py-2.5"><summary className="cursor-pointer text-xs font-medium text-slate-600">Why the attempted options failed</summary><ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-500">{view.escalation.rejectedReasons.map((reason, index) => <li key={`${reason}-${index}`}>{reason}</li>)}</ul></details>}
      </Card>}

      <Card title={<span className="inline-flex items-center gap-2"><UserRound aria-hidden className="h-4 w-4 text-[#537562]" />Human takeover</span>} subtitle="Try the coordinator’s side of the same conversation.">
        {view.mode === "HUMAN" ? <div className="space-y-3"><p className="text-xs leading-relaxed text-amber-700">Automated replies are paused. Driver messages remain visible in the conversation.</p><form onSubmit={operatorReply}><label htmlFor="demo-coordinator-reply" className="mb-2 block text-xs font-medium text-slate-600">Coordinator reply</label><textarea id="demo-coordinator-reply" value={reply} onChange={(event) => setReply(event.target.value)} disabled={busy} maxLength={1000} rows={2} placeholder="Write the coordinator’s response…" required className={`${panelInput} resize-none`} /><button type="submit" disabled={busy || !reply.trim()} className={`${primaryButton} mt-2 w-full`}><MessageSquare aria-hidden className="h-3.5 w-3.5" />Send sandbox reply</button></form><button disabled={busy} onClick={() => void onCommand({ action: "resume" })} className={`${secondaryButton} w-full`}>Resume the assistant</button></div> : <div><p className="text-xs leading-relaxed text-slate-500">A coordinator can take over when the driver asks for a person or the service cannot find a safe outcome.</p><button disabled={busy} onClick={() => void onCommand({ action: "takeover" })} className={`${secondaryButton} mt-4 w-full`}><UserRound aria-hidden className="h-3.5 w-3.5" />Take over this conversation</button></div>}
      </Card>

      <details className="rounded-2xl border border-dashed border-slate-300 bg-[#f8faf9] px-5 py-4"><summary className="cursor-pointer text-sm font-medium text-slate-700">Test a change in circumstances</summary><p className="mt-3 text-xs leading-relaxed text-slate-400">These controls change only this sandbox. Try them between showing an option and approving it.</p><div className="mt-4 grid gap-2 sm:grid-cols-3"><button disabled={busy || !hasOptions} onClick={() => void onCommand({ action: "compete" })} className={secondaryButton}>Competing truck</button><button disabled={busy || (!hasOptions && !pending)} onClick={() => void onCommand({ action: "outage" })} className={secondaryButton}>Dock outage</button><button disabled={busy || !pending} onClick={() => void onCommand({ action: "expire" })} className={secondaryButton}>Expire hold</button></div></details>
    </div>
  );
}
