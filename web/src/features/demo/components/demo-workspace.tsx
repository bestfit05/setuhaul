"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, RotateCcw, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { DemoConflictError, fetchDemoView, sendDemoCommand } from "../api-client";
import { journeySteps, nextStep, suggestions } from "../guidance";
import { DEMO_SCENARIOS, getDemoScenario } from "../scenarios";
import type { DemoCommand, DemoLanguage, DemoView } from "../types";
import { DriverPanel } from "./driver-panel";
import { DriverSwitcher } from "./driver-switcher";
import { EnginePanel } from "./engine-panel";
import { JourneyProgress, NextStepBanner } from "./journey";
import { PlannerPanel } from "./planner-panel";
import { StoryPicker } from "./story-picker";

type Pending = DemoCommand["action"] | "loading" | null;

const LANGUAGES: { id: DemoLanguage; label: string }[] = [
  { id: "en", label: "English" },
  { id: "hi", label: "हिंदी" },
  { id: "hinglish", label: "Hinglish" },
];

const PENDING_COPY: Partial<Record<NonNullable<Pending>, string>> = {
  loading: "Setting up your private sandbox…",
  reset: "Loading the situation…",
  send: "The assistant is reading the message and checking every dock…",
  select: "Holding the slot…",
  approve: "Re-checking all rules before confirming…",
  driver: "Switching driver…",
  offerNextDay: "Checking tomorrow’s slot is still safe…",
  respondProposal: "Re-checking and booking…",
};

/**
 * Demo studio: a guided, self-explaining walkthrough of one delayed truck.
 * This component only orchestrates; the API owns state, rules and outcomes.
 */
export function DemoWorkspace({ initialScenario }: { initialScenario?: string }) {
  // A different URL preset starts a fresh client lifecycle.
  return <DemoSession key={initialScenario ?? "current"} initialScenario={initialScenario} />;
}

function DemoSession({ initialScenario }: { initialScenario?: string }) {
  const { view, pending, error, run, retry } = useDemoSession(initialScenario);
  const busy = pending !== null;
  const scenario = getDemoScenario(view?.scenarioId ?? initialScenario ?? "delay");
  const send = (command: DemoCommand) => void run(command);

  return (
    <div className="demo-studio space-y-6">
      <PageHeader
        title="Demo studio"
        description="Play both sides of a real delay: the truck driver on WhatsApp and the warehouse planner. Follow the highlighted step — it takes about a minute."
        actions={
          view && (
            <>
              <div className="demo-segment" role="group" aria-label="Driver language">
                {LANGUAGES.map((language) => (
                  <button
                    key={language.id}
                    type="button"
                    disabled={busy}
                    aria-pressed={view.language === language.id}
                    onClick={() => send({ action: "language", language: language.id })}
                  >
                    {language.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => send({ action: "reset", scenarioId: scenario.id })}
                className="app-btn app-btn-ghost"
              >
                <RotateCcw aria-hidden className="h-4 w-4" />
                Start over
              </button>
            </>
          )
        }
      />

      <StoryPicker
        selectedId={scenario.id}
        disabled={busy || !view}
        onSelect={(scenarioId) => send({ action: "reset", scenarioId })}
      />

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <p>{error}</p>
          {!view && (
            <button
              type="button"
              onClick={retry}
              disabled={busy}
              className="font-semibold underline underline-offset-2"
            >
              Try again
            </button>
          )}
        </div>
      )}

      {!view && busy && <StudioSkeleton />}

      {view && (
        <div aria-busy={busy} className="space-y-6">
          <section aria-labelledby="journey-heading" className="space-y-3">
            <h2 id="journey-heading" className="demo-eyebrow">
              2 · Follow the journey
            </h2>
            <JourneyProgress steps={journeySteps(view)} />
            <NextStepBanner step={nextStep(view, scenario.sample)} busy={busy} onCommand={send} />
            <p className="demo-busy" data-visible={busy || undefined} role="status" aria-live="polite">
              {busy && (
                <>
                  <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" />
                  {PENDING_COPY[pending!] ?? "Updating…"}
                </>
              )}
            </p>
          </section>

          <DriverSwitcher drivers={view.drivers} busy={busy} onCommand={send} />

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
            <DriverPanel
              key={`driver-${view.scenarioId}-${view.driverId}`}
              view={view}
              busy={busy}
              suggestions={suggestions(view, scenario.sample)}
              onCommand={run}
            />
            <PlannerPanel key={`planner-${view.scenarioId}`} view={view} busy={busy} onCommand={run} />
          </div>

          <EnginePanel view={view} />

          <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <ShieldCheck aria-hidden className="h-4 w-4 text-emerald-600" />
            Private sandbox: nothing here touches real bookings or sends real WhatsApp messages.
            <span className="text-slate-400">
              · Replies by {view.answerMode === "model" ? "the AI model" : "the guided assistant"} · Data from the 4 Aug
              2026 snapshot (IST)
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

/** Loads the session, applies one command at a time and recovers from lost responses. */
function useDemoSession(initialScenario?: string) {
  const [view, setView] = useState<DemoView | null>(null);
  const [pending, setPending] = useState<Pending>("loading");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    (async () => {
      try {
        let next = await fetchDemoView(controller.signal);
        const preset = DEMO_SCENARIOS.some((s) => s.id === initialScenario) ? initialScenario : undefined;
        if (preset && next.scenarioId !== preset)
          next = await sendDemoCommand({ action: "reset", scenarioId: preset }, controller.signal);
        if (active) setView(next);
      } catch (cause) {
        if (active && !controller.signal.aborted) setError(messageOf(cause, "Could not load your demo session."));
      } finally {
        if (active) setPending(null);
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [initialScenario, attempt]);

  const run = useCallback(async (command: DemoCommand): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setPending(command.action);
    setError(null);
    try {
      setView(await sendDemoCommand(command));
      return true;
    } catch (cause) {
      setError(
        cause instanceof DemoConflictError
          ? `${cause.message} The latest state is loaded; please check it and try again.`
          : messageOf(cause, "That did not work. Please try again."),
      );
      // The server may have committed before the response was lost: reload facts before the next action.
      try {
        setView(await fetchDemoView());
      } catch {
        /* keep the last known state */
      }
      return false;
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }, []);

  const retry = () => {
    setPending("loading");
    setError(null);
    setAttempt((n) => n + 1);
  };
  return { view, pending, error, run, retry };
}

const messageOf = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

function StudioSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[440px_1fr]" aria-hidden>
      <div className="app-skeleton h-[560px]" />
      <div className="space-y-4">
        <div className="app-skeleton h-64" />
        <div className="app-skeleton h-32" />
      </div>
    </div>
  );
}
