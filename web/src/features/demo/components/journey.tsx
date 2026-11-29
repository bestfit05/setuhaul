"use client";

import { ArrowRight, Check, ClipboardCheck, PartyPopper, Truck, UserRound } from "lucide-react";
import type { Actor, JourneyStep, NextStep } from "../guidance";
import type { DemoCommand } from "../types";

/** Five-step progress bar: the whole story at a glance, with the current step highlighted. */
export function JourneyProgress({ steps }: { steps: JourneyStep[] }) {
  return (
    <ol aria-label="Journey progress" className="demo-journey">
      {steps.map((step, index) => (
        <li
          key={step.id}
          className="demo-journey-step"
          data-state={step.state}
          aria-current={step.state === "current" ? "step" : undefined}
        >
          <span className="demo-journey-dot">
            {step.state === "done" ? <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={3} /> : index + 1}
          </span>
          <span className="min-w-0">
            <span className="demo-journey-title">{step.title}</span>
            <span className="demo-journey-hint">{step.hint}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

const ACTOR = {
  driver: { label: "Driver's turn", icon: Truck },
  planner: { label: "Planner's turn", icon: ClipboardCheck },
  coordinator: { label: "Coordinator's turn", icon: UserRound },
  done: { label: "Complete", icon: PartyPopper },
} satisfies Record<Actor, { label: string; icon: typeof Truck }>;

/** One clear instruction plus a shortcut button, so a visitor is never stuck. */
export function NextStepBanner({
  step,
  busy,
  onCommand,
}: {
  step: NextStep;
  busy: boolean;
  onCommand: (command: DemoCommand) => void;
}) {
  const actor = ACTOR[step.actor];
  const Icon = actor.icon;
  return (
    <div className="demo-next" data-actor={step.actor} role="status" aria-live="polite">
      <span className="demo-next-icon">
        <Icon aria-hidden className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="demo-next-actor">{actor.label}</p>
        <p className="demo-next-title">{step.title}</p>
        <p className="demo-next-detail">{step.detail}</p>
      </div>
      {step.action && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onCommand(step.action!.command)}
          className="app-btn app-btn-primary shrink-0"
        >
          {step.action.label}
          <ArrowRight aria-hidden className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
