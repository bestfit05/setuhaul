"use client";

import {
  Ban,
  CalendarClock,
  Clock,
  Languages,
  MessagesSquare,
  PackageSearch,
  Search,
  ShieldAlert,
  Snowflake,
  Swords,
  Truck,
  UserRound,
  Users,
  Weight,
  type LucideIcon,
} from "lucide-react";
import { DEMO_SCENARIOS, type DemoScenario } from "../scenarios";

const STORY_ICON: Record<DemoScenario["id"], LucideIcon> = {
  delay: Clock,
  hindi: Languages,
  hinglish: MessagesSquare,
  "ask-only": Search,
  uncertain: Truck,
  ambiguous: PackageSearch,
  "no-slot": Snowflake,
  heavy: Weight,
  competition: Swords,
  outage: ShieldAlert,
  cancelled: Ban,
  human: UserRound,
  rush: Users,
  tomorrow: CalendarClock,
};

const FEATURED: DemoScenario["id"][] = ["delay", "rush", "tomorrow", "hindi"];

interface StoryPickerProps {
  selectedId: string;
  disabled: boolean;
  onSelect: (scenarioId: string) => void;
}

/** Scenario chooser as friendly cards: the four headline stories first, the rest one click away. */
export function StoryPicker({ selectedId, disabled, onSelect }: StoryPickerProps) {
  const featured = DEMO_SCENARIOS.filter((story) => FEATURED.includes(story.id));
  const more = DEMO_SCENARIOS.filter((story) => !FEATURED.includes(story.id));
  const selectedIsHidden = more.some((story) => story.id === selectedId);

  return (
    <section aria-labelledby="story-picker-heading">
      <h2 id="story-picker-heading" className="demo-eyebrow">
        1 · Choose a situation
      </h2>
      <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {featured.map((story) => (
          <StoryCard
            key={story.id}
            story={story}
            selected={story.id === selectedId}
            disabled={disabled}
            onSelect={onSelect}
          />
        ))}
      </div>
      <details className="demo-more-stories" open={selectedIsHidden || undefined}>
        <summary>More situations ({more.length})</summary>
        <div className="mt-3 grid grid-cols-2 gap-2 xl:grid-cols-4">
          {more.map((story) => (
            <StoryCard
              key={story.id}
              story={story}
              compact
              selected={story.id === selectedId}
              disabled={disabled}
              onSelect={onSelect}
            />
          ))}
        </div>
      </details>
    </section>
  );
}

function StoryCard({
  story,
  selected,
  disabled,
  compact,
  onSelect,
}: {
  story: DemoScenario;
  selected: boolean;
  disabled: boolean;
  compact?: boolean;
  onSelect: (id: string) => void;
}) {
  const Icon = STORY_ICON[story.id];
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      onClick={() => onSelect(story.id)}
      className="demo-story"
      data-compact={compact || undefined}
    >
      <span className="demo-story-icon">
        <Icon aria-hidden className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="demo-story-title">{story.title}</span>
        {!compact && <span className="demo-story-text">{story.description}</span>}
      </span>
    </button>
  );
}
