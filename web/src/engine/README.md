# Slot-allotment engine

The engine answers a precise question: **which service intervals can this shipment use in the current facility state?** It reads structured data, applies hard rules and returns deterministic ranked options. An option is not a hold or a booking.

## Request path

Driver message → AI/guided interpretation → validated tool request → `domain/booking.findOptions` → `engine.loadFacilityState` → `engine.searchInState` → feasible options or planner escalation.

Selection and approval are separate write paths in `domain/booking`. They lock the relevant resources, load fresh state, call `recheckOption`, then commit a hold or appointment transactionally. PostgreSQL interval and uniqueness constraints remain the final integrity backstop.

## Modules

- `contracts.ts`: typed snapshot, candidate, option, failure and search contracts.
- `repository.ts`: reads PostgreSQL and maps rows into the operational snapshot; no allocation writes.
- `time-policy.ts`: pure ETA buffers, dock compatibility and operational-time calculations.
- `constraints.ts`: F1–F11 hard constraints and display-safe rule metadata.
- `candidate.ts`: constructs a continuous unloading interval across consecutive slots and evaluates every rule.
- `search.ts`: candidate enumeration, deterministic ranking and selection-time revalidation.
- `serialization.ts`: lossless ISO/entry-tuple JSON snapshots for isolated demo sessions; restores Dates and Maps before evaluation.
- `index.ts`: supported public exports. `domain/feasibility.ts` remains a compatibility facade.

The pure core imports only type information from the shipment domain. It does not call a model, read environment variables, fetch data, create reservations or mutate its input snapshot. `repository.ts` is the sole database adapter.

Shipment lifecycle eligibility belongs to the calling service: completed/cancelled movements and work already on a dock must not enter a rescheduling write path. The server-rendered `/engine` inspector applies these gates before its read-only search. Its browser form submits GET parameters; it does not mutate engine state or create a hold. The interactive simulator sends commands to its separate session-isolated API, which owns all sandbox changes.

## Current policy

Arrival readiness is the later of operational now, the confidence-buffered ETA and the driver's earliest start. A truck already at the facility is available at operational now. Destination facility, reefer/heavy compatibility, weight limits, outages, continuous unload duration, driver deadlines, facility opening/closing/last-start time, other active reservations and physical dock occupancy are hard gates.

Rank feasible options by earliest start, fewer covered slot windows, dock code and primary slot ID. The engine never bumps an existing commitment or silently changes business priority. AI may explain the returned options, but it cannot introduce new slot IDs or waive a failed rule.

Operational times use the supplied demo day. Hold expiry comes from real PostgreSQL time in the repository. A read ignores expired holds even if a cleanup job has not run.

## Extending it

1. Add a typed field to `contracts.ts` and map it in `repository.ts` when a new rule needs data.
2. Add a stable reason code and pure predicate to `CONSTRAINT_RULES`.
3. Add a behavioral fixture that shows both rejection and a genuinely feasible alternative.
4. Keep writes in `domain/booking`; do not reserve during search or from a model response.
5. Preserve hold-time and approval-time revalidation and run the existing feasibility, booking and concurrency suites.

`ignoreShipments` is only for planning what-ifs. Booking commits must not ignore another shipment's capacity. `ownRequestId` exempts only the hold being revalidated.

## Limits

This is an explainable per-shipment feasibility/dispatch engine, not a facility-wide optimizer. It uses driver/operations ETA estimates and a documented 15-minute overrun estimate, not GPS. Any change to the ranking or timing policy must be explicit and tested.
