import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, CircleDashed, FlaskConical, ListChecks, MessageCircleWarning } from "lucide-react";
import { requireWorkspaceAccess } from "@/lib/staff";
import { A, Badge, Card, PageHeader, StatTile } from "@/components/ui";
import { DEMO_SCENARIOS } from "@/features/demo/scenarios";
import {
  COVERAGE_REVIEWED_AT,
  REQUIREMENTS_SOURCE,
  STORY_COVERAGE,
  STORY_EPICS,
  coverageCounts,
  type CoverageStatus,
  type StoryCoverage,
} from "@/features/scenarios/catalog";

export const metadata: Metadata = { title: "Scenarios | SetuHaul" };
export const dynamic = "force-dynamic";

const STATUS: Record<CoverageStatus, { label: string; tone: string }> = {
  tested: { label: "Core checks tested", tone: "success" },
  partial: { label: "Partial coverage", tone: "warning" },
  missing: { label: "Not implemented", tone: "neutral" },
};

function StoryCard({ story }: { story: StoryCoverage }) {
  const status = STATUS[story.status];
  return (
    <article
      id={story.id}
      className="flex h-full scroll-mt-24 flex-col rounded-2xl border border-slate-200/90 bg-white p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={`#${story.id}`} className="text-xs font-semibold tracking-wide text-slate-500 hover:text-[#146c54]">
          {story.id}
        </a>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <h3 className="mt-4 text-base font-semibold tracking-tight text-slate-900">{story.title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{story.acceptance}</p>
      {story.remaining.length > 0 && (
        <div className="mt-4 rounded-xl bg-[#f8f8f4] px-3.5 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Still to cover</p>
          {story.remaining.map((gap) => (
            <p key={gap} className="mt-1.5 text-xs leading-relaxed text-slate-600">
              {gap}
            </p>
          ))}
        </div>
      )}
      <details className="mt-4 text-xs text-slate-600">
        <summary className="w-fit cursor-pointer rounded font-medium text-[#146c54] marker:text-[#7f9f8d]">
          Review evidence
        </summary>
        <div className="mt-3 space-y-3 border-l border-slate-200 pl-3">
          {story.evidence.map((item) => (
            <div key={item.suite}>
              <p className="font-medium text-slate-700">{item.suite}</p>
              <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                {item.checks.map((check) => (
                  <li key={check}>{check}</li>
                ))}
              </ul>
            </div>
          ))}
          {story.fixtures.length > 0 && <p className="leading-relaxed">Source fixtures: {story.fixtures.join(", ")}</p>}
          <p className="leading-relaxed">
            Evidence is from local automated checks. A demo link does not certify every acceptance criterion.
          </p>
        </div>
      </details>
      <div className="mt-auto pt-5">
        {story.demoIds.length > 0 ? (
          <div className="flex flex-wrap gap-2" aria-label={`Demo journeys for ${story.id}`}>
            {story.demoIds.map((id) => (
              <Link
                key={id}
                href={`/simulator?scenario=${id}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#edf5ef] px-3 py-2 text-xs font-medium text-[#146c54] hover:bg-[#dfeee4]"
              >
                {DEMO_SCENARIOS.find((demo) => demo.id === id)?.title ?? id}
                <ArrowUpRight aria-hidden className="h-3 w-3" />
              </Link>
            ))}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
            <CircleDashed aria-hidden className="h-3.5 w-3.5" />
            No demo for this optional feature
          </span>
        )}
      </div>
    </article>
  );
}

/** Public demo visitors use the same read-only workspace access policy as the other overview pages. */
export default async function Scenarios() {
  await requireWorkspaceAccess();
  const counts = coverageCounts();
  return (
    <div className="space-y-7">
      <PageHeader
        title="Scenarios & coverage"
        description="Follow the driver journeys and see exactly which requirements have evidence, which need more work, and where to try them."
        actions={
          <Link
            href="/simulator"
            className="inline-flex items-center gap-2 rounded-lg bg-[#146c54] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#105743]"
          >
            <FlaskConical aria-hidden className="h-4 w-4" />
            Open demo simulator
          </Link>
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile
          label="Core checks tested"
          value={counts.tested}
          hint="Local automated behavior checks"
          icon={CheckCircle2}
          tone="success"
        />
        <StatTile
          label="Partially covered"
          value={counts.partial}
          hint="Acceptance work is listed below"
          icon={ListChecks}
          tone="warning"
        />
        <StatTile
          label="Optional feature missing"
          value={counts.missing}
          hint="Facility-wide re-sequencing"
          icon={CircleDashed}
        />
      </div>
      <div
        role="note"
        className="flex items-start gap-3 rounded-2xl border border-amber-200/70 bg-amber-50/60 px-5 py-4"
      >
        <MessageCircleWarning aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <div className="text-sm leading-relaxed text-amber-950">
          <p className="font-medium">WhatsApp is not verified live.</p>
          <p className="mt-1 text-xs text-amber-900/80">
            The simulator exercises a session sandbox. Webhook and delivery tests use a stub; they do not prove a
            message was received or delivered on a real phone.
          </p>
        </div>
      </div>
      <Card
        title="One requirement, one visible status"
        subtitle={`${counts.total} stories across six epics · source reviewed ${COVERAGE_REVIEWED_AT}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <nav aria-label="Requirement epics" className="flex flex-wrap gap-2">
            {STORY_EPICS.map((epic) => (
              <a
                key={epic.id}
                href={`#epic-${epic.id}`}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:border-emerald-300 hover:text-[#146c54]"
              >
                {epic.id}. {epic.title}
              </a>
            ))}
          </nav>
          <a
            href={REQUIREMENTS_SOURCE}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#146c54] hover:underline"
          >
            Read source requirements
            <ArrowUpRight aria-hidden className="h-3 w-3" />
          </a>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          “Core checks tested” means the listed behaviors have local automated evidence. Partial cards identify a known
          acceptance gap. Try any journey without changing the operations database.
        </p>
      </Card>
      {STORY_EPICS.map((epic) => (
        <section
          key={epic.id}
          id={`epic-${epic.id}`}
          aria-labelledby={`epic-${epic.id}-title`}
          className="scroll-mt-24"
        >
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#e6eee8] text-xs font-semibold text-[#537562]">
              {epic.id}
            </span>
            <h2 id={`epic-${epic.id}-title`} className="text-lg font-semibold tracking-tight text-slate-900">
              {epic.title}
            </h2>
            {epic.optional && <Badge>Optional</Badge>}
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {STORY_COVERAGE.filter((story) => story.epic === epic.id).map((story) => (
              <StoryCard key={story.id} story={story} />
            ))}
          </div>
        </section>
      ))}
      <Card title="Personas still needing a product journey">
        <p className="max-w-4xl text-sm leading-relaxed text-slate-600">
          The source also names dispatchers, carriers and customers. Dedicated views, customer updates and
          escalation-status sharing for these personas still need discovery and implementation. Driver, coordinator and
          warehouse-planner flows are the current focus.
        </p>
        <p className="mt-3 text-sm">
          <A href="/engine">See how the slot engine makes a decision</A>
        </p>
      </Card>
    </div>
  );
}
