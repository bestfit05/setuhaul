"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FlaskConical, LoaderCircle, RefreshCw, Send, ShieldCheck } from "lucide-react";
import { Badge, PageHeader } from "@/components/ui";
import { DEMO_SCENARIOS, getDemoScenario } from "../scenarios";
import type { DemoCommand, DemoLanguage, DemoView } from "../types";
import { DriverPanel } from "./driver-panel";
import { EnginePanel, TurnPipeline } from "./engine-panel";
import { PlannerPanel } from "./planner-panel";
import { panelInput, secondaryButton } from "./presentation";

type PendingAction = DemoCommand["action"] | "loading" | null;
const LANGUAGES: { id: DemoLanguage; label: string }[] = [
  { id: "en", label: "English" }, { id: "hi", label: "हिंदी" }, { id: "hinglish", label: "Hinglish" },
];
const CATEGORIES = [...new Set(DEMO_SCENARIOS.map((scenario) => scenario.category))];

async function readView(response: Response): Promise<DemoView> {
  const payload: DemoView | { error: string } = await response.json();
  if (!response.ok || "error" in payload) throw new Error("error" in payload ? payload.error : "The sandbox could not complete that request.");
  return payload;
}

function getView(signal?: AbortSignal) {
  return fetch("/api/demo", { cache: "no-store", credentials: "same-origin", signal }).then(readView);
}

function pendingLabel(action: PendingAction): string {
  if (action === "loading" || action === "reset") return "Loading the isolated scenario…";
  if (action === "send") return "Interpreting the driver message and checking the engine…";
  if (action === "approve") return "Rechecking the hold before the planner decision…";
  return "Updating your sandbox…";
}

/**
 * Client orchestration only. The API owns state and decisions; panels never calculate capacity,
 * invent outcomes, or send messages to a real driver. Reconciliation handles concurrent updates.
 */
export function DemoWorkspace({ initialScenario }: { initialScenario?: string }) {
  // A URL preset starts a new client lifecycle; the API still owns the session reset.
  return <DemoSession key={initialScenario ?? "current"} initialScenario={initialScenario} />;
}

function DemoSession({ initialScenario }: { initialScenario?: string }) {
  const [view, setView] = useState<DemoView | null>(null);
  const [pending, setPending] = useState<PendingAction>("loading");
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void (async () => {
      try {
        let next = await getView(controller.signal);
        const requestedScenario = initialScenario && DEMO_SCENARIOS.some((scenario) => scenario.id === initialScenario) ? initialScenario : null;
        if (requestedScenario && next.scenarioId !== requestedScenario) {
          next = await readView(await fetch("/api/demo", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: crypto.randomUUID(), action: "reset", scenarioId: requestedScenario }), signal: controller.signal }));
        }
        if (active) setView(next);
      } catch (cause) {
        if (active && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load your demo session.");
      } finally {
        if (active) setPending(null);
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [initialScenario, reload]);

  const command = useCallback(async (input: DemoCommand): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setPending(input.action);
    setError(null);
    try {
      const response = await fetch("/api/demo", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: crypto.randomUUID(), ...input }) });
      if (response.status === 409) {
        const failure = await response.json() as { error?: string };
        setView(await getView());
        setError(failure.error ?? "This session changed elsewhere. The latest state has been loaded; review it before trying again.");
        return false;
      }
      setView(await readView(response));
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request could not be completed.");
      // A response can be lost after a server commit. Reload facts before permitting another action.
      try { setView(await getView()); } catch { /* Keep the last known state and the actionable error. */ }
      return false;
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }, []);

  const busy = pending !== null;
  const scenario = getDemoScenario(view?.scenarioId ?? initialScenario ?? "delay");

  return (
    <div className="space-y-6">
      <PageHeader title="Demo simulator" description="Play the driver and the planner. Watch a real scheduling decision move from conversation to feasible options and approval." actions={<span className="inline-flex items-center gap-1.5 rounded-lg bg-[#eaf3ed] px-3 py-2 text-xs font-medium text-[#537562]"><FlaskConical aria-hidden className="h-3.5 w-3.5" />Isolated sandbox</span>} />

      <div className="rounded-2xl border border-slate-200/90 bg-white p-5">
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div><label htmlFor="demo-scenario" className="mb-2 block text-xs font-semibold text-slate-600">Choose a scenario</label><select id="demo-scenario" value={scenario.id} disabled={busy || !view} onChange={(event) => void command({ action: "reset", scenarioId: event.target.value })} className={`${panelInput} max-w-md`}>
            {CATEGORIES.map((category) => <optgroup key={category} label={category}>{DEMO_SCENARIOS.filter((item) => item.category === category).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</optgroup>)}
          </select><p className="mt-2 max-w-2xl text-xs leading-relaxed text-slate-400">{scenario.description}</p></div>
          <div className="flex flex-wrap items-start gap-4"><fieldset><legend className="mb-2 text-xs font-semibold text-slate-600">Driver language</legend><div className="inline-flex rounded-lg bg-[#edf2ee] p-1">{LANGUAGES.map((language) => <button key={language.id} type="button" disabled={busy || !view} aria-pressed={view?.language === language.id} onClick={() => void command({ action: "language", language: language.id })} className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${view?.language === language.id ? "bg-white text-[#146c54]" : "text-slate-500 hover:text-slate-800"}`}>{language.label}</button>)}</div></fieldset><div className="pt-6"><button disabled={busy || !view} onClick={() => void command({ action: "reset", scenarioId: scenario.id })} className={secondaryButton}><RefreshCw aria-hidden className="h-3.5 w-3.5" />Reset</button></div></div>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4"><div className="min-w-0 flex-1"><p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400">Scenario message</p><p className="text-sm leading-relaxed text-slate-600" lang={scenario.language === "hi" ? "hi" : "en"}>{scenario.sample}</p></div><button disabled={busy || !view} onClick={() => void command({ action: "send", text: scenario.sample })} className={`${secondaryButton} shrink-0`}><Send aria-hidden className="h-3.5 w-3.5" />Send sample message</button></div>
      </div>

      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-relaxed text-rose-800"><p>{error}</p>{!view && <button onClick={() => { setPending("loading"); setError(null); setReload((value) => value + 1); }} disabled={busy} className="font-medium underline underline-offset-2">Try again</button>}</div>}
      {busy && <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-[#537562]"><LoaderCircle aria-hidden className="h-4 w-4 animate-spin" />{pendingLabel(pending)}</div>}

      {view && <div aria-busy={busy} className="space-y-6">
        <TurnPipeline trace={view.trace} />
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs"><p className="inline-flex items-center gap-2 text-slate-400"><ShieldCheck aria-hidden className="h-3.5 w-3.5 text-[#6d8877]" />Changes are saved only in your session. No real WhatsApp messages are sent.</p><span className="inline-flex items-center gap-2"><span className="text-slate-400">{view.interpretation ? "Last interpretation" : "Interpreter mode"}</span><Badge tone={view.answerMode === "model" ? "success" : "neutral"}>{view.answerMode === "model" ? "AI model" : "Guided fallback"}</Badge></span></div>
        {view.aiNote && <p className="-mt-3 text-xs leading-relaxed text-slate-400">{view.aiNote}</p>}
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]"><div className="min-w-0 space-y-5"><DriverPanel key={`driver-${view.scenarioId}`} view={view} busy={busy} onCommand={command} /><EnginePanel view={view} /></div><div className="min-w-0"><PlannerPanel key={`planner-${view.scenarioId}`} view={view} busy={busy} onCommand={command} /></div></div>
        <p className="text-[10px] leading-relaxed text-slate-400">Session {view.sessionId.slice(0, 8)} · {view.turnCount} driver turn{view.turnCount === 1 ? "" : "s"} · Dock planning uses the supplied 4 August 2026 snapshot in Asia/Kolkata.</p>
      </div>}
    </div>
  );
}
