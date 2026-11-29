# Architecture and business journey

SetuHaul separates understanding a driver's request, deciding whether a dock interval is safe, and committing an operational change. A model can extract and explain facts; it cannot waive a constraint, manufacture capacity or confirm a booking by itself.

## Driver, planner and operations journeys

A driver reports a delay in English, Hindi or Hinglish. The service identifies the enrolled driver and affected shipment, asks for missing arrival information, and distinguishes an arrival time from a repair duration. Ambiguous constraints require clarification. The engine returns safe intervals or a reasoned handoff when no option fits.

Showing options reserves nothing. A driver's selection is rechecked and creates an expiring request hold. The original appointment stays protected while a planner reviews the request. Approval rechecks current capacity and rules, then atomically replaces the appointment; rejection, expiry, withdrawal or conflict releases the request without silently losing the original booking. Planner-proposed alternatives require driver acceptance in the operational workflow. Cancellation also requires the appropriate approval path.

A coordinator receives context when automation cannot find a safe outcome or a driver asks for a person. Human takeover pauses automatic replies; resuming automation is explicit. Operations record physical gate/dock/unloading events rather than treating a scheduled appointment as proof a truck is at the dock. Administrators manage policy, staff scopes and channel enrollment. Delivery failures are tracked separately from booking state: retrying a notification must not repeat a booking change.

## Two execution paths

```mermaid
flowchart TD
  subgraph Operational[Authenticated operational and messaging flow]
    WA[Meta or Twilio webhook] --> IN[Signature check and deduplicated inbox]
    IN --> JOB[Database-backed worker]
    JOB --> CONV[Enrolled driver and conversation state]
    CONV --> AGENT[Tool-calling agent or guided fallback]
    AGENT --> DOMAIN[Authorized domain tools]
    DOMAIN --> LOAD[PostgreSQL snapshot adapter]
    LOAD --> ENGINE[Pure slot feasibility engine]
    ENGINE --> DOMAIN
    DOMAIN --> HOLD[Transactional hold and planner decision]
    HOLD --> DB[(Operational PostgreSQL tables)]
    HOLD --> OUT[Durable outbox]
    OUT --> SEND[Configured WhatsApp transport]
  end
  subgraph Demo[Public isolated demo]
    UI[Simulator driver and planner panels] --> API["/api/demo"]
    API --> INTERP[One structured model interpretation or guided fallback]
    INTERP --> STATE[Session command reducer]
    FIXTURE[Original 4 Aug 2026 fixture] --> STATE
    STATE --> ENGINE
    STATE --> SESSION[(demo_sessions JSONB)]
    SESSION --> API
    API --> UI
  end
```

The operational path uses real channel identities, conversation records, reservations and outbox delivery. Its channel adapters are implemented; live WhatsApp remains blocked by external account/sender provisioning and has not been verified end to end.

The public simulator is a separate application boundary. It reuses the pure engine and model configuration, not the operational booking-write or messaging pipeline. Its planner controls deliberately implement a smaller sandbox workflow. It does not claim to cover every authenticated workflow or prove transport delivery. The public dashboard and schedule are read-only views of the configured operational database; they do not reflect a visitor's private sandbox changes.

## Module boundaries

- `src/engine/contracts.ts` defines snapshots, candidates, options, failures and search inputs. `time-policy.ts`, `candidate.ts`, `constraints.ts` and `search.ts` implement the pure rules and stable ranking. No model, network call or allocation write belongs here.
- `src/engine/repository.ts` loads an operational PostgreSQL snapshot. `serialization.ts` preserves Dates and Maps when a snapshot crosses the JSON boundary. `index.ts` is the public engine interface; `src/domain/feasibility.ts` preserves older imports.
- `src/domain/booking.ts` owns operational request, approval, proposal and cancellation transactions. It reloads and rechecks at selection and commit time. Database interval and uniqueness constraints provide the final integrity backstop. Other domain modules own check-in, escalation, audit, settings and the outbox.
- `src/agent/` owns the operational tool-calling loop, bounded tools, prompt, model gate and guided fallback. Tools act within the enrolled driver's context and domain APIs.
- `src/channels/` owns identity-aware conversation handling and Meta/Twilio transport adapters. Webhook routes validate provider signatures and persist deduplicated inbound events before acknowledging them. `src/jobs/worker.ts` processes leased inbox/outbox work and expires operational holds.
- `src/features/demo/` owns public demo contracts, command validation, scenario catalog, fixture hydration, interpretation, state transitions, persistence and client panels. The API route is orchestration; UI panels display server facts and issue commands rather than calculating capacity.
- `src/lib/staff.ts` separates public workspace readers from authenticated staff. Real mutations still require role/facility checks. Public browsing and demo commands do not run the operational worker.

The domain boundary checks shipment eligibility. Engine rules F1–F11 check destination, dock type and weight, open resources, outages, arrival readiness, continuous unloading coverage, finish deadlines, facility rules, reservations and physical dock occupancy. Ranking is deterministic: earliest start, fewer covered slot windows, dock code, then slot ID. It never displaces a commitment or silently reprioritizes another truck. See the [engine guide](../../web/src/engine/README.md) for the exact contract and extension policy.

## Demo API, database and isolation

`GET /api/demo` returns a `DemoView` directly, creating a session when needed. `POST /api/demo` accepts a flat envelope such as `{ "id": "<UUID>", "action": "send", "text": "I will reach at 11:20" }` and returns the updated `DemoView`. Commands cover messages, shipment selection, option selection, approval/rejection, takeover/resume/reply, scenario/language changes and session-only contention/outage/expiry exercises. Errors return `{ "error": "..." }` with an appropriate HTTP status.

The server selects the session from an opaque `setuhaul_demo` cookie, not a client-supplied session ID. The cookie is HttpOnly, SameSite=Lax, Secure in production, scoped to `/api/demo`, and lasts two hours. POST additionally checks the request origin and validates a bounded command body. Public access requires `PUBLIC_DEMO_MODE=true`; otherwise a current staff session is required.

Migration `db/migrations/004_isolated_demo.sql` creates `demo_sessions` with JSONB state, revision and two-hour expiry. Row locks plus revision checks prevent concurrent tabs from overwriting each other's decisions; command IDs make a repeated request idempotent. Planner decisions include the displayed request ID, so a stale tab cannot approve a replacement request. Shipment binding stays fixed until the scenario is reset; unresolved timing questions block selection and approval. A stale update returns 409 and the UI reloads current state. Expired sessions are removed when another session is created. Creation is capped at 200 sessions per hour and each session permits 150 mutations.

Demo persistence writes only `demo_sessions` and shared model usage counters. The checked-in `seed.json` contains the original classroom snapshot, not a copy of live operational records. Capacity evaluation hydrates a fresh snapshot, overlays that session's reservations/outages and runs the engine. Session state records the resulting messages, interpretation, decisions and trace. The sandbox never calls operational booking mutations, starts the inbox/outbox worker or sends an external message.

There are two clocks. Dock planning and fixture ETAs use **4 August 2026, Asia/Kolkata**. Authentication, cookie/session retention, hold expiry, quotas and transport windows use real time. A frozen operational day does not freeze a pending hold forever.

## AI behavior and free-demo bounds

`features/demo/interpret.ts` requests structured intent and constraints; Zod validates the result before the reducer sees it. It makes at most one model call per driver turn with a 35-second timeout and no automatic model retry. Extra reasoning is disabled for this small extraction; timeout/provider diagnostics contain only a whitelisted category and status, never provider error text. See [OpenRouter reasoning controls](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens). The engine alone evaluates capacity, and the planner action controls commitment.

Public AI is permitted only for the configured OpenRouter model ending in `:free`. It has an atomic allowance of 30 attempted calls per database day across the deployment, and a session falls back after eight successful model interpretations. The general model gate also applies: credentials, `AGENT_DISABLED`, zero-cost acknowledgement and configured usage/budget settings. Provider failures, invalid output, unavailable credentials and exhausted allowances use the conservative guided interpreter. The UI displays the actual `answerMode` and `aiNote`; guided replies are not presented as live AI output.

Operational agent limits are configured separately by the existing model gate and settings; do not assume the public demo's caps govern all authenticated or WhatsApp traffic.

## Setup, deployment and extension

Run from `web/` with Node.js 24+, a configured PostgreSQL database and `.env.local`:

```bash
npm ci
npm run db:migrate
npm run db:seed
npm run db:bootstrap
npm run dev
```

See the [README](../../web/README.md) for environment values. Upgrading an existing environment requires the migration, not a reset or reseed. Deployment scripts `db:migrate:prod`, `db:seed:prod` and `db:bootstrap:prod` read environment variables from the shell. Keep credentials in the local/deployment environment. PostgreSQL relational tables plus JSONB satisfy the current storage needs without another NoSQL service.

Vercel serves the Next.js app with `web` as project root. `vercel.json` defines a daily `/api/jobs/tick` invocation; webhooks and authenticated operations also wake the operational worker. This is a database queue with opportunistic execution, not a continuously running worker. The public simulator depends on none of those wakeups. Migration is an explicit deployment step; `npm run build` does not provision or modify the database.

To add an engine rule, add any required typed snapshot field and repository mapping, then a stable reason code/pure predicate in `constraints.ts`. Ensure both search and `recheckOption` enforce it. Add behavioral fixtures for failure and a feasible alternative; preserve selection-time and approval-time revalidation and run the feasibility, booking and concurrency suites.

To add a demo scenario, extend `features/demo/scenarios.ts` with its sample, fixture references, language, description and story IDs. Add reducer/command support only when the journey needs a new action; update the scenario coverage documentation and verify the visible outcome. A sample is input, not a scripted result. Keep `seed.json` tied to its documented fixture provenance rather than importing live identities.

To add a transport, implement provider authentication, event parsing and sending behind `channels/transport.ts` and a webhook adapter. Preserve provider-event deduplication, enrolled identity authorization, durable inbox/outbox handling, opt-in/environment checks and delivery-status semantics. Route business changes through the existing domain tools; never let a transport or model write reservations directly.

Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:race` and `npm run build`. Database suites use a separate `_test` database; provider tests use substitutes and do not establish real WhatsApp delivery.

## Current limits

A facility-wide optimizer that reallocates many trucks or displaces existing commitments is **not built**. The current engine evaluates and ranks one shipment's safe intervals. ETA and overrun estimates come from the available operational data; this is not GPS prediction. Public demonstrations cover a selected set of journeys and do not replace authenticated operations, channel activation, production monitoring or live integration verification.
