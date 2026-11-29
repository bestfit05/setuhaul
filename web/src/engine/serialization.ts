/** JSONB/session transport for isolated demo snapshots. Hydration restores real Dates and Maps. */
import type {
  DockResource,
  FacilityState,
  SlotWindow,
  DockOutage,
  ReservationInterval,
  OccupancyInterval,
  TimeInterval,
} from "./contracts";

type SerializedInterval<T extends TimeInterval> = Omit<T, "start" | "end"> & { start: string; end: string };
type IntervalEntries<T extends TimeInterval> = Array<[string, SerializedInterval<T>[]]>;

export interface SerializedFacilityState {
  facility: FacilityState["facility"];
  rules: Record<string, string>;
  docks: Array<[string, DockResource]>;
  slotsByDock: IntervalEntries<SlotWindow>;
  outages: IntervalEntries<DockOutage>;
  reservations: IntervalEntries<ReservationInterval>;
  occupancy: IntervalEntries<OccupancyInterval>;
}

function serializeIntervals<T extends TimeInterval>(values: Map<string, T[]>): IntervalEntries<T> {
  return [...values].map(([key, intervals]) => [
    key,
    intervals.map((interval) => ({
      ...interval,
      start: interval.start.toISOString(),
      end: interval.end.toISOString(),
    })),
  ]);
}

function instant(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid operational snapshot timestamp");
  return date;
}

function hydrateIntervals<T extends TimeInterval>(values: IntervalEntries<T>): Map<string, T[]> {
  return new Map(
    values.map(([key, intervals]) => [
      key,
      intervals.map(
        (interval) =>
          ({
            ...interval,
            start: instant(interval.start),
            end: instant(interval.end),
          }) as T,
      ),
    ]),
  );
}

export function serializeFacilityState(state: FacilityState): SerializedFacilityState {
  return {
    facility: { ...state.facility },
    rules: { ...state.rules },
    docks: [...state.docks].map(([key, dock]) => [key, { ...dock }]),
    slotsByDock: serializeIntervals(state.slotsByDock),
    outages: serializeIntervals(state.outages),
    reservations: serializeIntervals(state.reservations),
    occupancy: serializeIntervals(state.occupancy),
  };
}

export function hydrateFacilityState(snapshot: SerializedFacilityState): FacilityState {
  return {
    facility: { ...snapshot.facility },
    rules: { ...snapshot.rules },
    docks: new Map(snapshot.docks.map(([key, dock]) => [key, { ...dock }])),
    slotsByDock: hydrateIntervals(snapshot.slotsByDock),
    outages: hydrateIntervals(snapshot.outages),
    reservations: hydrateIntervals(snapshot.reservations),
    occupancy: hydrateIntervals(snapshot.occupancy),
  };
}
