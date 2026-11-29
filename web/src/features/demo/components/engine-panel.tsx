"use client";

import Link from "next/link";
import { ArrowUpRight, Cpu } from "lucide-react";
import { Badge } from "@/components/ui";
import type { DemoView } from "../types";
import { displayCode, dockTime } from "./presentation";

/**
 * "Under the hood": what the AI understood, what the rule engine decided and the raw event trace.
 * Collapsed by default so newcomers see the story first and the machinery only on request.
 */
export function EnginePanel({ view }: { view: DemoView }) {
  const { interpretation, analysis, trace } = view;
  const hasData = !!interpretation || !!analysis;

  return (
    <details className="demo-hood">
      <summary>
        <Cpu aria-hidden className="h-4 w-4 text-indigo-500" />
        <span className="flex-1">Under the hood</span>
        <span className="text-xs font-normal text-slate-500">
          {trace.length ? `${trace.length} steps recorded` : "AI + rule engine details"}
        </span>
      </summary>

      <div className="demo-hood-body">
        {!hasData && (
          <p className="text-sm text-slate-500">
            Send a driver message to see what the assistant understood and how each dock was checked.
          </p>
        )}

        {interpretation && (
          <section aria-label="What the assistant understood">
            <div className="flex items-center justify-between gap-2">
              <h3 className="demo-hood-heading">What the assistant understood</h3>
              <Badge tone={interpretation.confidence === "LOW" ? "warning" : "info"}>
                {interpretation.confidence.toLowerCase()} confidence
              </Badge>
            </div>
            <dl className="demo-facts">
              <Fact label="Request" value={displayCode(interpretation.intent)} />
              <Fact label="Arrival" value={dockTime(interpretation.eta)} />
              <Fact label="Earliest start" value={dockTime(interpretation.earliest)} />
              <Fact label="Must finish by" value={dockTime(interpretation.latestFinish)} />
            </dl>
            {interpretation.clarification && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Needs clarifying: {interpretation.clarification}
              </p>
            )}
          </section>
        )}

        {analysis && (
          <section aria-label="Rule engine result" className="mt-5 border-t border-slate-100 pt-5">
            <h3 className="demo-hood-heading">Rule engine result</h3>
            <dl className="demo-facts">
              <Fact label="Safe options" value={String(analysis.options.length)} />
              <Fact label="Earliest safe start" value={`${dockTime(analysis.earliest)} IST`} />
              <Fact label="Compatible docks" value={analysis.compatibleDocks.join(", ") || "None"} wide />
            </dl>
            {analysis.rejections.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {analysis.rejections.map((rejection) => (
                  <li key={rejection.code} className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <code className="shrink-0 rounded bg-white px-1.5 py-0.5 text-xs font-semibold text-indigo-600 ring-1 ring-slate-200">
                      {rejection.code}
                    </code>
                    <span className="flex-1 text-slate-600">{rejection.description}</span>
                    <span className="tabular-nums text-slate-400" aria-label={`${rejection.count} candidates rejected`}>
                      ×{rejection.count}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {trace.length > 0 && (
          <section aria-label="Event trace" className="mt-5 border-t border-slate-100 pt-5">
            <h3 className="demo-hood-heading">Step-by-step trace</h3>
            <ol className="workspace-scrollbar mt-3 max-h-72 space-y-3 overflow-y-auto pr-1">
              {trace.map((event) => (
                <li key={event.id} className="border-l-2 border-indigo-100 pl-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium text-slate-800">{event.title}</p>
                    <span className="text-xs tabular-nums text-slate-400">{dockTime(event.at)}</span>
                  </div>
                  <p className="mt-0.5 text-sm text-slate-500">{event.detail}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        <Link
          href="/engine"
          className="mt-5 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:underline"
        >
          Open the full slot planner
          <ArrowUpRight aria-hidden className="h-4 w-4" />
        </Link>
      </div>
    </details>
  );
}

function Fact({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
