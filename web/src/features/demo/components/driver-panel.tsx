"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Check, MessageCircle, Send, UserRound } from "lucide-react";
import { Badge } from "@/components/ui";
import type { DemoCommand, DemoView } from "../types";
import { displayCode, dockTime, panelInput, primaryButton } from "./presentation";

interface DriverPanelProps {
  view: DemoView;
  busy: boolean;
  onCommand: (command: DemoCommand) => Promise<boolean>;
}

/** Driver controls call only the isolated demo API; no channel provider is contacted. */
export function DriverPanel({ view, busy, onCommand }: DriverPanelProps) {
  const [text, setText] = useState("");
  const messagesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
  }, [view.messages.length]);

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (text.trim() && await onCommand({ action: "send", text: text.trim() })) setText("");
  }

  const options = view.analysis?.options ?? [];
  const pending = view.request?.status === "PENDING_APPROVAL";

  return (
    <section aria-labelledby="driver-panel-heading" className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white">
      <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eaf3ed] text-[#146c54]"><MessageCircle aria-hidden className="h-4 w-4" /></span>
          <div><h2 id="driver-panel-heading" className="text-[15px] font-semibold text-slate-900">Driver conversation</h2><p className="mt-0.5 text-xs text-slate-400">{view.driverName} · {view.mode === "HUMAN" ? "Coordinator has taken over" : "Assistant replies here"}</p></div>
        </div>
        <Badge tone={view.mode === "HUMAN" ? "warning" : "neutral"}>{view.mode === "HUMAN" ? "Human takeover" : "Simulator"}</Badge>
      </header>

      {view.shipment && <div className="border-b border-slate-100 bg-[#fafcfb] px-5 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"><b className="font-semibold text-slate-700">{view.shipment.id}</b><span className="text-slate-500">{view.shipment.facility}</span><Badge>{view.shipment.priority}</Badge></div>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{displayCode(view.shipment.dockType)} · {view.shipment.weightKg.toLocaleString("en-IN")} kg · {view.shipment.unloadMinutes} min unloading · ETA {dockTime(view.shipment.eta)} IST</p>
      </div>}

      <div ref={messagesRef} role="log" aria-label="Driver conversation messages" aria-live="polite" aria-relevant="additions" className="workspace-scrollbar flex h-[360px] flex-col gap-4 overflow-y-auto bg-[#f7f9f7] px-4 py-5 sm:h-[420px]">
        {!view.messages.length && <div className="m-auto max-w-[280px] text-center"><MessageCircle aria-hidden className="mx-auto mb-3 h-7 w-7 text-[#a4b9ab]" /><p className="text-sm font-medium text-slate-600">Start with the driver’s message</p><p className="mt-2 text-xs leading-relaxed text-slate-400">Send the selected scenario’s sample or write in English, Hindi or Hinglish. Responses and slot choices appear here.</p></div>}
        {view.messages.map((message) => {
          const driver = message.role === "DRIVER";
          return <div key={message.id} className={`flex gap-2.5 ${driver ? "flex-row-reverse" : ""}`}>
            <span className={`mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${driver ? "bg-[#dbe8df] text-[#537562]" : "bg-white text-[#537562]"}`}>{driver ? <UserRound aria-hidden className="h-3.5 w-3.5" /> : <Bot aria-hidden className="h-3.5 w-3.5" />}</span>
            <div className={`max-w-[86%] rounded-xl px-3.5 py-3 ${driver ? "rounded-tr-sm bg-[#e2efe6]" : "rounded-tl-sm border border-slate-200/70 bg-white"}`}>
              <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[#6d8877]">{driver ? "Driver" : message.role === "PLANNER" ? "Coordinator" : "Assistant"}</p>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700" lang={view.language === "hi" ? "hi" : "en"}>{message.text}</p>
              <p className="mt-2 text-right text-[10px] tabular-nums text-slate-400">{dockTime(message.at)} IST</p>
            </div>
          </div>;
        })}
      </div>

      {view.shipmentsToChoose.length > 0 && !view.shipment && <div className="border-t border-slate-100 px-5 py-4"><p className="mb-2 text-xs font-medium text-slate-500">Choose the affected shipment</p><div className="flex flex-col gap-2">{view.shipmentsToChoose.map((shipment) => <button key={shipment.id} disabled={busy} onClick={() => void onCommand({ action: "shipment", shipmentId: shipment.id })} className="rounded-lg border border-slate-200 px-3 py-2 text-left text-sm text-slate-700 hover:border-[#7ec8ad] hover:bg-[#f3f8f4] disabled:opacity-50"><b className="font-medium">{shipment.id}</b><span className="ml-2 text-xs text-slate-400">{shipment.facility}</span></button>)}</div></div>}

      <form onSubmit={send} className="border-t border-slate-100 p-4">
        <label htmlFor="demo-driver-message" className="sr-only">Driver message</label>
        <div className="flex items-end gap-2"><textarea id="demo-driver-message" value={text} onChange={(event) => setText(event.target.value)} rows={2} maxLength={1000} disabled={busy} placeholder={view.language === "hi" ? "ड्राइवर का संदेश लिखें…" : "Write as the driver…"} className={`${panelInput} resize-none`} /><button type="submit" disabled={busy || !text.trim()} className={`${primaryButton} h-11 shrink-0 !px-3`} aria-label="Send driver message"><Send aria-hidden className="h-4 w-4" /></button></div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{view.mode === "HUMAN" ? "The coordinator replies from the planner panel while automation is paused." : "A slot is confirmed only after you select it and the planner approves."}</p>
      </form>

      {options.length > 0 && <div className="border-t border-slate-100 px-5 py-4">
        <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-slate-800">Feasible slot options</h3><span className="text-xs text-slate-400">All times IST</span></div>
        <div className="space-y-2">{options.map((option, index) => {
          const held = pending && view.request?.option.option_id === option.option_id;
          return <button key={option.option_id} disabled={busy || pending} onClick={() => void onCommand({ action: "select", optionId: option.option_id })} className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors disabled:cursor-default ${held ? "border-[#7ec8ad] bg-[#eef7f1]" : "border-slate-200 hover:border-[#7ec8ad] hover:bg-[#f9fcfa] disabled:opacity-60"}`}>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#edf3ef] text-xs font-semibold text-[#537562]">{held ? <Check aria-hidden className="h-3.5 w-3.5" /> : String.fromCharCode(65 + index)}</span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-slate-800">{option.dock_code} · {dockTime(option.start)}–{dockTime(option.end)}</span><span className="mt-1 block text-xs leading-relaxed text-slate-400">{option.why}</span></span>
            <span className="pt-1 text-xs font-medium text-[#146c54]">{held ? "Held" : pending ? "" : "Select"}</span>
          </button>;
        })}</div>
        <p className="mt-3 text-[11px] leading-relaxed text-slate-400">Showing options does not reserve capacity. Selection rechecks the interval and requests an expiring hold.</p>
      </div>}
    </section>
  );
}
