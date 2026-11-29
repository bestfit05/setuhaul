/** Public allocation-engine boundary. Search is read-only; domain/booking owns transactional writes. */
export type {
  CandidateContext,
  ConstraintRule,
  DockOutage,
  DockResource,
  Evaluation,
  FacilityState,
  OccupancyInterval,
  Option,
  ReservationInterval,
  RuleCode,
  RuleDefinition,
  SearchInput,
  SearchResult,
  SlotWindow,
} from "./contracts";
export { CONSTRAINT_RULES, RULE_DEFINITIONS, RULE_TEXT } from "./constraints";
export { evaluateCandidate } from "./candidate";
export { loadFacilityState } from "./repository";
export { rankOptions, recheckOption, searchInState } from "./search";
export { addMinutes, earliestStart, requiredDockTypes } from "./time-policy";
export { hydrateFacilityState, serializeFacilityState } from "./serialization";
export type { SerializedFacilityState } from "./serialization";
export { addDays, at, dayBounds, dayKey, isDayKey, projectDaySlots, slotId, templateFromSlots } from "./calendar";
export type { SlotTemplate } from "./calendar";
