# Scenario coverage review

Reviewed 28 November 2026 against the [supplied Google Doc](https://docs.google.com/document/d/1tBV_rwVpd8VGlocox6sPAE8vzwVxx4DaSd7Fq9vUpe4/edit).

The document contains 19 stories: 18 required stories and optional US-6.1. This review identifies 8 stories with locally tested core behavior, 10 with partial acceptance coverage, and 1 optional feature missing from the web application. These labels are scoped evidence, not a claim that every sentence in a story has exhaustive coverage.

The public `/scenarios` route renders the typed source in `src/features/scenarios/catalog.ts` and links to session-isolated `/simulator` journeys. `tests/demo-simulator.test.ts` contains 17 focused sandbox regressions: guided interpretation and state transitions, real-engine revalidation, PostgreSQL persistence, command deduplication, stale-write rejection and visitor isolation. Sandbox behavior is evidence for the simulator; it does not certify the separate production conversation route or replace its integration and concurrency tests.

**WhatsApp remains unverified live.** Transport code, signature checks and a stubbed Twilio round trip exist. No real-device message receipt, reply delivery or warehouse acknowledgement is certified by this review. Historical model evaluations are also separate from the local deterministic test evidence below.

## Architecture boundary

Driver input reaches the conversation layer, which identifies the shipment, interprets the message and records structured facts. Slot options come from deterministic feasibility checks over database state. A selection creates an expiring reservation; warehouse approval rechecks it and commits an appointment. Notifications are queued through an outbox. Actual gate/dock movements are validated separately from predicted arrival times. The language model must not allocate capacity itself.

## Story traceability

### Epic 1: Report a delay

#### US-1.1 — Report a delay naturally

**Partial coverage**. Extract the cause, delay and uncertainty from a driver message, and record an exception.

- Evidence: `tests/conversation.test.ts` — Hinglish delay → disambiguation → options → request → approval; Hindi replies and persisted language switch.
- Sandbox evidence: `tests/demo-simulator.test.ts` — Hindi ETA and finish constraints are preserved.
- Supplied fixtures: `SHP1006`, `THR001`.
- Remaining: Production cause/delay/confidence extraction still needs focused acceptance tests; the production guided fallback recognizes a narrower set of expressions.
- Demo entry: `/simulator?scenario=delay`, `/simulator?scenario=hindi`, `/simulator?scenario=hinglish`.

#### US-1.2 — Resolve the right shipment

**Partial coverage**. Link a single active assignment automatically; ask exactly one distinguishing question for two assignments.

- Evidence: `tests/conversation.test.ts` — Disambiguation in the Hinglish journey; Unknown sender cannot access shipment information.
- Sandbox evidence: `tests/demo-simulator.test.ts` — two assigned shipments require driver selection; unassigned shipments are rejected.
- Supplied fixtures: `DRV004`, `THR010`.
- Remaining: The sandbox tests two-assignment selection. The production DRV004 / THR010 conversation still needs a dedicated exactly-one-question acceptance test.
- Demo entry: `/simulator?scenario=ambiguous`.

#### US-1.3 — Ask only for missing facts

**Partial coverage**. Reuse backend appointment, dock and priority facts; clarify repair time, total delay and finish constraints.

- Evidence: `tests/conversation.test.ts` — Guided fallback and model failure recovery.
- Sandbox evidence: `tests/demo-simulator.test.ts` — uncertain repair duration is not converted to a gate ETA.
- Supplied fixtures: `SHP1013`.
- Remaining: Sandbox repair-time clarification is tested. Production tests still need to prove that backend-known facts are not re-asked and repair duration is distinguished from arrival delay.
- Demo entry: `/simulator?scenario=uncertain`.

#### US-1.4 — Store ETA confidence and source

**Partial coverage**. Persist the ETA source and confidence; treat vague estimates as low confidence and flag ranges for review.

- Evidence: `tests/conversation.test.ts` — An older message cannot override a newer ETA.
- Sandbox evidence: `tests/demo-simulator.test.ts` — uncertain repair duration remains LOW confidence and creates UNCERTAIN_ETA review.
- Supplied fixtures: `SHP1013`.
- Remaining: The sandbox conservatively flags uncertain repair timing. Production ETA metadata is stored, but vague wording is not consistently LOW in its fallback and ranges do not consistently create a review flag.
- Demo entry: `/simulator?scenario=uncertain`, `/simulator?scenario=hinglish`.

### Epic 2: Explore options

#### US-2.1 — Explore without reserving

**Core checks tested locally**. Offer available options without creating a hold, and tell the driver they are not held yet.

- Evidence: `tests/booking.test.ts` — Showing options never creates holds.
- Evidence: `tests/conversation.test.ts` — Persisted options are resolved when the driver later selects one.
- Sandbox evidence: `tests/demo-simulator.test.ts` — options create no claims; session approval leaves operational appointments unchanged.
- Supplied fixtures: `THR011`.
- Demo entry: `/simulator?scenario=ask-only`.

#### US-2.2 — Offer only feasible intervals

**Core checks tested locally**. Check compatible dock type, weight, ETA, hours, outages and enough continuous time for the full unload.

- Evidence: `tests/feasibility.test.ts` — Reefer SHP1010 and heavy SHP1016 compatibility; ETA buffer, driver finish limit, RULE005 and D3 breakdown; 75-minute continuous unload and physical dock overrun.
- Evidence: `tests/booking.test.ts` — Full service interval reserved; database rejects overlaps.
- Supplied fixtures: `SHP1010`, `SHP1016`, `SHP1009`, `RULE005`, `DEVT001`.
- Demo entry: `/simulator?scenario=delay`, `/simulator?scenario=heavy`, `/simulator?scenario=no-slot`.

#### US-2.3 — Choose in a continuing conversation

**Partial coverage**. Compare two or three options, resolve “the second one”, and apply a newly stated latest finish.

- Evidence: `tests/conversation.test.ts` — 'the second one' resolves against the persisted options actually shown.
- Evidence: `tests/feasibility.test.ts` — Driver latest-finish constraint is respected.
- Sandbox evidence: `tests/demo-simulator.test.ts` — a finish deadline added with the second-option choice is rechecked; ambiguous finish times require clarification.
- Remaining: The combined ordinal-plus-finish constraint is tested in the isolated sandbox. The production conversation route still needs the same focused regression.
- Demo entry: `/simulator?scenario=delay`, `/simulator?scenario=hindi`.

### Epic 3: Book safely under contention

#### US-3.1 — Hold and expire a selection

**Core checks tested locally**. A chosen interval receives an expiring hold; expired holds release capacity and cannot be approved.

- Evidence: `tests/booking.test.ts` — Requested interval blocks another truck; Expired request no longer blocks before cleanup; late approval fails.
- Evidence: `tests/concurrency.test.ts` — Approval racing expiry has one consistent outcome.
- Sandbox evidence: `tests/demo-simulator.test.ts` — hold expiry releases the claim and preserves the original booking.
- Demo entry: `/simulator?scenario=delay`.

#### US-3.2 — Keep one winner under contention

**Core checks tested locally**. Ten simultaneous requests for one interval produce one winner and offer alternatives to the others.

- Evidence: `tests/concurrency.test.ts` — 10 drivers request the same slot at once: exactly one wins; Separate database connections are used.
- Evidence: `tests/booking.test.ts` — Database refuses overlapping active intervals.
- Demo entry: `/simulator?scenario=competition`.

#### US-3.3 — Recheck before committing

**Core checks tested locally**. Revalidate a selection at confirmation, explain conflicts, and provide refreshed options.

- Evidence: `tests/booking.test.ts` — Outage after request makes approval a CONFLICT.
- Evidence: `tests/conversation.test.ts` — Stale selection is refreshed, not booked.
- Sandbox evidence: `tests/demo-simulator.test.ts` — a stale option is refreshed after competition; outage before approval conflicts.
- Demo entry: `/simulator?scenario=competition`, `/simulator?scenario=outage`.

#### US-3.4 — Make priority allocation defensible

**Partial coverage**. Apply a stated priority policy to competing critical, normal and low-priority loads, with an auditable decision.

- Evidence: `tests/concurrency.test.ts` — First successful request wins without overlap.
- Supplied fixtures: `SHP1009`.
- Remaining: The planner queue is ordered by priority. Capacity allocation remains first successful commit; priority-based allocation and the SHP1009 comparison lack an acceptance test.
- Demo entry: `/simulator?scenario=competition`.

#### US-3.5 — Confirm only after warehouse approval

**Partial coverage**. Keep requested and confirmed states distinct; a failed warehouse confirmation email is not proof of approval.

- Evidence: `tests/booking.test.ts` — Request → planner approval replaces the appointment and keeps history.
- Evidence: `tests/notifications.test.ts` — Failed driver notification does not duplicate a booking; Unconfigured WhatsApp is BLOCKED, never sent.
- Sandbox evidence: `tests/demo-simulator.test.ts` — original appointment is retained until planner approval.
- Supplied fixtures: `OM004`.
- Remaining: Local planner approval is implemented. The OM004 failed warehouse-email workflow and a live WhatsApp confirmation journey are not verified.
- Demo entry: `/simulator?scenario=delay`.

### Epic 4: Handle messy reality

#### US-4.1 — Handle duplicate messages safely

**Partial coverage**. Network retries must not create duplicate exceptions or bookings, including the supplied duplicate threads.

- Evidence: `tests/conversation.test.ts` — Duplicate provider message ID is processed once.
- Evidence: `tests/booking.test.ts` — Idempotency key returns the same request on retry.
- Evidence: `tests/twilio.test.ts` — Stubbed webhook round trip deduplicates retries.
- Sandbox evidence: `tests/demo-simulator.test.ts` — persisted command retries deduplicate; stale revisions are rejected; visitor state is isolated.
- Supplied fixtures: `THR001`, `THR009`.
- Remaining: Sandbox command retries and stale-write recovery are tested. Production interruption after inbound-message storage but before reply queuing can still leave a retry without a completed reply.
- Demo entry: `/simulator?scenario=delay`.

#### US-4.2 — Respect cancelled movements

**Core checks tested locally**. Answer accurately for SHP1019 and never offer new capacity for a cancelled shipment.

- Evidence: `tests/feasibility.test.ts` — SHP1019 cancelled shipment gets nothing.
- Evidence: `tests/conversation.test.ts` — Cancelled shipment SHP1019 / DRV008 offers nothing.
- Sandbox evidence: `tests/demo-simulator.test.ts` — cancelled shipments receive no replacement capacity.
- Supplied fixtures: `SHP1019`, `THR012`.
- Demo entry: `/simulator?scenario=cancelled`.

#### US-4.3 — Reflect outages and released capacity

**Core checks tested locally**. Recompute availability after a dock breakdown or cancellation using the current operational state.

- Evidence: `tests/feasibility.test.ts` — D3 excluded during breakdown; APT1008 cancellation frees D2 for waiting SHP1004.
- Evidence: `tests/booking.test.ts` — Outage before approval rejects unsafe commitment.
- Evidence: `tests/checkin.test.ts` — Actual dock-in reserves full unload; completion releases capacity.
- Sandbox evidence: `tests/demo-simulator.test.ts` — dock outage revalidation rejects an unsafe held interval.
- Supplied fixtures: `SHP1005`, `APT1008`, `DEVT001`.
- Demo entry: `/simulator?scenario=outage`.

### Epic 5: Escalate to a human

#### US-5.1 — Escalate when no safe slot exists

**Core checks tested locally**. Explain why the reefer movement has no feasible same-day slot and hand it to a coordinator.

- Evidence: `tests/feasibility.test.ts` — SHP1015 has no feasible interval during reefer maintenance.
- Evidence: `tests/conversation.test.ts` — No feasible slot creates an escalation case.
- Sandbox evidence: `tests/demo-simulator.test.ts` — no-slot outcome creates a coordinator handoff.
- Supplied fixtures: `SHP1015`.
- Demo entry: `/simulator?scenario=no-slot`.

#### US-5.2 — Give the coordinator a full handoff

**Partial coverage**. Include shipment, driver, ETA and confidence, appointment, options tried, failure reasons, constraints and escalation reason.

- Evidence: `tests/conversation.test.ts` — No-feasible-slot path creates a case with shipment context.
- Sandbox evidence: `tests/demo-simulator.test.ts` — no-slot handoff includes arrival constraints and actual rejected rules.
- Supplied fixtures: `SHP1015`.
- Remaining: The sandbox tests constraints and rejected rules in its handoff. Production automatic no-slot escalation does not consistently pass saved constraints and options considered; field-by-field production acceptance remains needed.
- Demo entry: `/simulator?scenario=no-slot`, `/simulator?scenario=human`.

#### US-5.3 — Route sensitive decisions to a person

**Partial coverage**. Always escalate safety, penalties, compensation, no-slot situations, contradictory data, regulated loads and emergencies.

- Evidence: `tests/conversation.test.ts` — Human takeover silences the bot; No-feasible-slot path escalates.
- Sandbox evidence: `tests/demo-simulator.test.ts` — coordinator takeover pauses automatic replies.
- Remaining: Sandbox takeover and general production handoff exist. Deterministic production classification and dedicated tests for every mandatory category, including regulated loads and emergencies, remain incomplete.
- Demo entry: `/simulator?scenario=human`.

### Epic 6: Facility scheduling tool (optional)

#### US-6.1 — Re-sequence a whole facility

**Not implemented in web**. After ETA or gate changes, propose a facility-wide plan that keeps unloading trucks fixed and minimizes communicated changes.

- Evidence: `tests/checkin.test.ts` — In-progress work cannot be rescheduled or cancelled.
- Remaining: Optional facility-wide optimization is not implemented in the web application. Individual safe slot search is not a global re-sequencing tool.
- Demo entry: none; the feature is not implemented.

## Other persona gaps

Driver, coordinator and warehouse-planner flows exist. The source document also names dispatcher/carrier and consignee personas, but defines no numbered stories for them. Dedicated carrier views, customer notifications, notification permissions and escalation-status sharing remain discovery and implementation work; do not count them as complete.

## Validation scope

The dock-in change was checked with 13 focused transaction/in-progress tests and 12 existing booking tests in an isolated local test database; staged TypeScript checking passed. The 17 simulator regressions additionally cover the isolated sandbox, including its PostgreSQL session repository. Production conversation gaps remain explicit above; passing a sandbox regression does not close them. The broader suites listed above describe repository evidence and must also pass in the final integrated build. This review does not assert a fresh live WhatsApp test, external email acknowledgement, complete production readiness, or an exhaustive test of every natural-language phrase.
