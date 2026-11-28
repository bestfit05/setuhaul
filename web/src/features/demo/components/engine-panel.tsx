"use client";

import Link from "next/link";
import { Bot, ClipboardCheck, Cpu, Database, MessageCircle } from "lucide-react";
import { Badge, Card } from "@/components/ui";
import type { DemoTrace, DemoView } from "../types";
import { displayCode, dockTime } from "./presentation";

const STAGES = [
  { stage: "MESSAGE", title: "Driver message", icon: MessageCircle },
  { stage: "AI", title: "Interpretation", icon: Bot },
  { stage: "ENGINE", title: "Slot engine", icon: Cpu },
  { stage: "DATABASE", title: "Session state", icon: Database },
  { stage: "PLANNER", title: "Planner decision", icon: ClipboardCheck },
] as const;

/** A stage is marked only when the server has returned a corresponding trace event. */
export function TurnPipeline({ trace }: { trace: DemoTrace[] }) {
  const latest = trace.at(-1)?.stage;
  return <ol aria-label="Driver to planner processing stages" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
    {STAGES.map(({ stage, title, icon: Icon }) => {
      const reached = trace.some((event) => event.stage === stage);
      const active = latest === stage;
      return <li key={stage} className={`flex items-center gap-3 rounded-xl border px-3 py-3 ${active ? "border-[#7ec8ad] bg-[#eef7f1]" : reached ? "border-slate-200 bg-white" : "border-slate-200/70 bg-[#f7f9f7]"}`}>
        <Icon aria-hidden strokeWidth={1.6} className={`h-4 w-4 shrink-0 ${reached ? "text-[#25896b]" : "text-slate-300"}`} /><div><p className={`text-xs font-medium ${reached ? "text-slate-700" : "text-slate-400"}`}>{title}</p><p className="mt-0.5 text-[10px] text-slate-400">{active ? "Latest activity" : reached ? "Recorded" : "Not reached"}</p></div>
      </li>;
    })}
  </ol>;
}

export function EnginePanel({ view }: { view: DemoView }) {
  const interpretation = view.interpretation;
  const analysis = view.analysis;
  return <Card title={<span className="inline-flex items-center gap-2"><Cpu aria-hidden className="h-4 w-4 text-[#537562]" />Inside the engine</span>} subtitle="Actual interpretation, constraint results and processing events." actions={<Link href="/engine" className="text-xs font-medium text-[#146c54] hover:underline">Open engine inspector</Link>}>
    {!interpretation && !analysis ? <p className="text-xs leading-relaxed text-slate-400">Send a driver message to inspect the structured request and the rules used to evaluate dock times.</p> : <div className="space-y-5">
      {interpretation && <section aria-label="Structured message interpretation"><div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-xs font-semibold text-slate-600">What the assistant understood</h3><Badge tone={interpretation.confidence === "LOW" ? "warning" : "neutral"}>{interpretation.confidence.toLowerCase()} confidence</Badge></div><dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
        {[["Intent", displayCode(interpretation.intent)], ["Arrival ETA", dockTime(interpretation.eta)], ["Earliest acceptable", dockTime(interpretation.earliest)], ["Must finish by", dockTime(interpretation.latestFinish)]].map(([label, value]) => <div key={label}><dt className="text-slate-400">{label}</dt><dd className="mt-1 font-medium text-slate-700">{value}</dd></div>)}
      </dl>{interpretation.clarification && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">Clarification needed: {interpretation.clarification}</p>}{interpretation.reason && <p className="mt-3 text-xs leading-relaxed text-slate-400">{interpretation.reason}</p>}</section>}
      {analysis && <section aria-label="Slot feasibility results" className={interpretation ? "border-t border-slate-100 pt-4" : ""}><h3 className="text-xs font-semibold text-slate-600">Deterministic feasibility check</h3><dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-xs"><div><dt className="text-slate-400">Feasible options</dt><dd className="mt-1 font-medium text-slate-700">{analysis.options.length}</dd></div><div><dt className="text-slate-400">Earliest safe start</dt><dd className="mt-1 font-medium text-slate-700">{dockTime(analysis.earliest)} IST</dd></div><div className="col-span-2"><dt className="text-slate-400">Compatible docks</dt><dd className="mt-1 font-medium text-slate-700">{analysis.compatibleDocks.join(", ") || "None in this snapshot"}</dd></div></dl>
        {analysis.rejections.length > 0 && <div className="mt-4"><p className="mb-2 text-xs font-medium text-slate-500">Why other candidates were rejected</p><ul className="space-y-2">{analysis.rejections.map((rejection) => <li key={rejection.code} className="flex items-start gap-2 rounded-lg bg-[#f7f9f7] px-3 py-2.5 text-xs"><code className="shrink-0 rounded bg-white px-1.5 py-0.5 font-medium text-[#537562]">{rejection.code}</code><span className="flex-1 leading-relaxed text-slate-500">{rejection.description}</span><span className="pt-0.5 tabular-nums text-slate-400" aria-label={`${rejection.count} rejected candidates`}>{rejection.count}</span></li>)}</ul><p className="mt-2 text-[10px] leading-relaxed text-slate-400">A candidate may fail more than one rule. These counts are rule failures, not distinct trucks.</p></div>}
        <p className="mt-3 text-[10px] text-slate-400">Evaluated at {dockTime(analysis.evaluatedAt)} IST in the operational snapshot.</p>
      </section>}
    </div>}
    {view.trace.length > 0 && <details className="mt-5 border-t border-slate-100 pt-4" open><summary className="cursor-pointer text-xs font-semibold text-slate-600">Processing trace · {view.trace.length} events</summary><ol className="workspace-scrollbar mt-4 max-h-72 space-y-4 overflow-y-auto pr-1">{view.trace.map((event) => <li key={event.id} className="border-l-2 border-[#d7e7dd] pl-3"><div className="flex items-center justify-between gap-3"><p className="text-xs font-medium text-slate-700">{event.title}</p><span className="text-[10px] tabular-nums text-slate-400">{dockTime(event.at)}</span></div><p className="mt-1 text-xs leading-relaxed text-slate-400">{event.detail}</p><span className="mt-1.5 inline-block text-[9px] font-medium uppercase tracking-wider text-[#6d8877]">{event.stage}</span></li>)}</ol></details>}
  </Card>;
}
