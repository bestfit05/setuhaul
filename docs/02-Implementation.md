# SetuHaul · Implementation

> How SetuHaul is built: the data flow, architecture, AI integration, rule engine, database, reliability, deployment and testing.

| | |
|---|---|
| **Version** | 4.0 · 29 Nov 2026 |
| **Live** | https://setuhaul-ops.vercel.app |
| **Code** | [`web/`](../web) · code map: [`web/src/README.md`](../web/src/README.md) |
| **Companion** | [01 · PRD](01-PRD.md): problem, requirements, solution, scenarios |

---

## Contents

1. [Architecture at a glance](#1-architecture-at-a-glance)
2. [User flow at data level](#2-user-flow-at-data-level)
3. [State machines](#3-state-machines)
4. [Tech stack](#4-tech-stack)
5. [Code structure](#5-code-structure)
6. [AI integration](#6-ai-integration)
7. [Rule engine](#7-rule-engine)
8. [Booking safety and concurrency](#8-booking-safety-and-concurrency)
9. [Multi-day planning and boards](#9-multi-day-planning-and-boards)
10. [Database design](#10-database-design)
11. [Reliability and security](#11-reliability-and-security)
12. [Deployment and operations](#12-deployment-and-operations)
13. [Testing and verification](#13-testing-and-verification)

---

## 1. Architecture at a glance

```mermaid
flowchart LR
  Driver(["Driver · WhatsApp"]) <--> WA["Meta Cloud API / Twilio"]
  WA -- signed webhook --> API
  Staff(["Planner · Coordinator · Admin"]) <--> UI
  Visitor(["Visitor · Demo studio"]) <--> UI
  subgraph App["Next.js on Vercel (sin1)"]
    API["API routes<br/>webhooks · jobs · demo · health"]
    UI["Staff web app<br/>server components + actions"]
    WK["Worker<br/>inbox · outbox · expiry · calendar"]
    AG["AI agent<br/>+ guided fallback"]
    DOM["Domain<br/>booking · escalation · outbox · audit"]
    ENG["Rule engine<br/>pure TypeScript, no I/O"]
  end
  DB[("Neon PostgreSQL<br/>system of record")]
  AI["OpenRouter / Anthropic"]
  API --> DB
  WK --> AG
  AG <--> AI
  AG -- "11 tools only" --> DOM
  UI --> DOM
  DOM --> ENG
  DOM <--> DB
  WK <--> DB
  WK -- send --> WA
```

**Design rules:**

1. **Dependencies point down only:** entry → conversation → domain → engine. The engine never writes, and never calls the network.
2. **The AI reaches capacity only through domain functions** that lock, re-check and audit. It never sees SQL.
3. **The database is the referee:** constraints hold even if the application has a bug.
4. **Nothing important lives in memory:** conversations, holds, messages and cases are all rows, so any server instance can pick up any request.

| | Operational path | Demo studio path |
|---|---|---|
| Entry | WhatsApp webhook, staff UI | `/api/demo` |
| Identity | Enrolled phone; staff login with role and facility | Anonymous cookie → private sandbox |
| State | Operational tables | `demo_sessions` (JSONB copy of the snapshot: one shared warehouse, one conversation per driver) |
| AI | Tool-calling agent (≤ 10 steps) | One structured interpretation per message, reconciled with a strict parser |
| Engine | Same | Same |
| Side effects | Bookings, outbox, WhatsApp | None outside the sandbox |

---

## 2. User flow at data level

### 2.1 Sequence

```mermaid
sequenceDiagram
  autonumber
  actor D as Driver
  participant WH as Webhook
  participant W as Worker
  participant AI as AI agent
  participant T as Tools / Domain
  participant E as Rule engine
  participant DB as PostgreSQL
  actor P as Planner
  D->>WH: "Tyre repaired, reach 11:10, leave by 1:30"
  WH->>DB: INSERT inbound_events (dedupe on provider id)
  WH-->>D: 200 OK (immediately)
  W->>DB: lease event · match channel_identities · load thread state
  W->>AI: message + driver context
  AI->>T: recordValidatedEtaUpdate
  T->>DB: INSERT interpretations, eta_updates · UPDATE shipments.latest_eta_ts
  AI->>T: findFeasibleSlotOptions
  T->>E: search(facility snapshot, shipment, ETA, buffers, deadline)
  E-->>T: ≤3 options + rejection counts by rule
  T->>DB: save shown_options
  W->>DB: INSERT outbound_messages (outbox)
  W->>D: "A. D2 12:00–12:45 · B. D4 12:00–12:45"
  D->>WH: "A"
  AI->>T: requestReplacementHold(A)
  T->>DB: dock lock · re-check · INSERT booking_requests (PENDING_APPROVAL) + reservations (REQUEST, +30 min)
  P->>T: Approve
  T->>DB: lock · re-check · cancel old appointment · INSERT appointment · reservation → BOOKING · outbox · audit
  W->>D: "Confirmed: Dock D2, 12:00–12:45"
```

### 2.2 Reads and writes per step

Each write group is **one database transaction**.

| # | Step | Code | Reads | Writes |
|---|---|---|---|---|
| 1 | Message arrives | `channels/whatsapp.ts`, `channels/twilio.ts` | — | `inbound_events` (provider id = dedupe key) |
| 2 | Identify driver | `channels/conversation.ts` | `channel_identities`, `chat_threads`, `conversation_state` | `chat_messages` (driver text) |
| 3 | Understand | `agent/run.ts` | Driver context: shipments, appointment, rules | — |
| 4 | Record ETA | tool `recordValidatedEtaUpdate` | `shipments` | `interpretations`, `eta_updates`, `driver_exceptions`, `shipments.latest_eta_ts` |
| 5 | Find options | tool → `engine/search.ts` | docks, slots, appointments, active `reservations`, outages, check-ins, rules | `conversation_state.shown_options` |
| 6 | Reply | `domain/outbox.ts` | — | `outbound_messages` + `chat_messages` |
| 7 | Driver picks | tool `requestReplacementHold` → `domain/booking.ts` | shown option; engine re-check under a dock lock | `booking_requests` (PENDING_APPROVAL, expires +30 min) + `reservations` (REQUEST, exact unload interval) |
| 8 | Planner approves | server action → `domain/booking.ts` | request `FOR UPDATE`; engine re-check | old appointment → CANCELLED and its reservation released; new `appointments` (CONFIRMED); reservation → BOOKING; request → APPROVED; `outbound_messages`; `audit_events` |
| 9 | Notify | `jobs/worker.ts` | due `outbound_messages` | SENT → DELIVERED → READ (newer status only); retries with backoff |

### 2.3 Other paths

| Path | Data change |
|---|---|
| No safe option today | `escalation_cases` (NO_FEASIBLE_SLOT, JSON context with constraints, reasons and tomorrow's first safe slot) + a driver message |
| Refuse | Request → REJECTED with `decision_reason`; reservation released; old appointment untouched |
| Hold expires | Request → EXPIRED; reservation EXPIRED. Reads already ignore `expires_at < now()` |
| Unsafe at approval | Request → CONFLICT; reservation released; old appointment kept |
| Planner proposal / tomorrow | Request → PROPOSED_TO_DRIVER (held 30 min); driver YES → same commit path as approval |
| Coordinator takeover | `conversation_state.mode = HUMAN`; the worker sends no agent replies |
| Send fails | `outbound_messages.status = FAILED` + a NOTIFICATION_FAILED case; booking unchanged |

---

## 3. State machines

### 3.1 Booking request

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: driver picks a shown option
  [*] --> PROPOSED_TO_DRIVER: planner proposes (incl. tomorrow)
  PENDING_APPROVAL --> APPROVED: planner approves + re-check passes
  PENDING_APPROVAL --> CONFLICT: re-check fails (e.g. dock broke)
  PENDING_APPROVAL --> REJECTED: planner refuses (reason)
  PENDING_APPROVAL --> EXPIRED: 30 min with no decision
  PENDING_APPROVAL --> WITHDRAWN: driver withdraws
  PROPOSED_TO_DRIVER --> APPROVED: driver says YES + re-check passes
  PROPOSED_TO_DRIVER --> WITHDRAWN: driver declines
  PROPOSED_TO_DRIVER --> EXPIRED: no answer
  APPROVED --> [*]
  CONFLICT --> [*]
  REJECTED --> [*]
  EXPIRED --> [*]
  WITHDRAWN --> [*]
```

Every terminal state except APPROVED leaves the driver's old booking exactly as it was.

### 3.2 Reservation (capacity on the timeline)

| Status | Meaning | Blocks capacity? |
|---|---|---|
| `ACTIVE` · kind `REQUEST` | A hold awaiting a decision | Yes, until `expires_at` |
| `ACTIVE` · kind `BOOKING` | A confirmed booking (or a legacy seed booking) | Yes |
| `RELEASED` / `EXPIRED` / `CONVERTED` | History | No |

### 3.3 Outbound message

`PENDING → SENDING → SENT → DELIVERED → READ`, or `FAILED` (after retries), `BLOCKED` (channel not configured), or `UNCERTAIN` (the provider's answer was lost). An uncertain send is never repeated automatically, to avoid duplicates.

### 3.4 Conversation mode

`AGENT` (the assistant answers) ⇄ `HUMAN` (a coordinator has taken over). The switch is explicit and audited.

---

## 4. Tech stack

| Layer | Choice | Why |
|---|---|---|
| App framework | **Next.js 16** (App Router, server components, server actions, `after()`) | One deployable for UI, APIs and webhooks |
| UI | **React 19**, **Tailwind 4**, lucide icons | Accessible, consistent design system |
| Language | **TypeScript** (strict) | Types shared across UI, domain and engine |
| AI | **Anthropic SDK**, strict tool schemas validated with zod; OpenRouter free model by default; Claude Haiku / Sonnet / Opus 5.5 supported | $0 demo; paid model for production |
| Database | **PostgreSQL 17** (Neon in production) + `btree_gist`; node-postgres | Transactions, exclusion constraints, advisory locks, JSONB |
| Auth | **better-auth** (email + password, no self sign-up); roles and facility scopes in our tables | Server-checked on every page and action |
| Messaging | **Meta WhatsApp Cloud API** or **Twilio**, chosen by `WHATSAPP_TRANSPORT` | Two transports behind one interface |
| Hosting | **Vercel** (sin1, near India) + Vercel Cron | Zero ops |
| Quality | **vitest** on an isolated database (143 tests), ESLint, Prettier | Includes real concurrency tests |

---

## 5. Code structure

```
web/
├── db/migrations/          001–005 SQL migrations (001 = the supplied schema, unchanged)
├── scripts/                migrate · import-seed · seed-extra · bootstrap-staff · eval-agent
├── tests/                  143 vitest tests on an isolated database
└── src/
    ├── app/                pages, server actions and API routes
    │   ├── (staff)/        dashboard · approvals · exceptions · inbox · schedule · shipments · yard · simulator · admin · audit
    │   └── api/            whatsapp/webhook · twilio/whatsapp · demo · engine · jobs/tick · health · export · auth
    ├── channels/           WhatsApp + Twilio adapters, conversation pipeline
    ├── agent/              model gate, prompt, bounded tool loop, 11 tools, guided fallback
    ├── domain/             booking lifecycle, escalation, outbox, audit, i18n, clock, settings, slot calendar
    ├── engine/             pure rule engine: contracts, time policy, candidates, F1–F11, search, calendar
    ├── features/           demo (Demo studio) · operations (boards) · engine-inspector · scenarios
    ├── jobs/               worker: inbox, outbox, hold expiry, slot calendar
    └── lib/                database pool, auth, staff access
```

| API route | Purpose | Auth |
|---|---|---|
| `POST /api/whatsapp/webhook` | Meta inbound messages and statuses | HMAC-SHA256 signature |
| `POST /api/twilio/whatsapp` | Twilio inbound messages | Twilio signature |
| `POST /api/demo` | Demo studio commands | Anonymous sandbox cookie |
| `GET /api/engine` | Slot inspector (explains every candidate) | Staff / public demo |
| `GET /api/jobs/tick` | Worker tick (cron) | `CRON_SECRET` |
| `GET /api/health` | Database, migration, agent and WhatsApp readiness (no secrets) | Public |
| `GET /api/export` | CSV exports | Staff |

---

## 6. AI integration

### 6.1 Where the AI sits

```mermaid
flowchart LR
  M["Driver message<br/>(untrusted text)"] --> AI["AI agent<br/>understand · ask · choose tool"]
  AI -- "strict tool call (zod)" --> TL["11 tools<br/>scoped to the enrolled driver"]
  TL --> ENG["Rule engine<br/>decides feasibility"]
  TL --> DOMN["Domain<br/>holds · requests · cases"]
  ENG --> TL --> AI
  AI --> R["Reply text"]
  DOMN --> TPL["Confirmations from templates<br/>(never model text)"]
```

### 6.2 The 11 tools

| Tool | Purpose | Writes |
|---|---|---|
| `getDriverOperationalContext` | Driver's active shipments, appointments, rules | — |
| `getShipmentContext` | One owned shipment in detail | — |
| `getBookingRequestStatus` | Current booking and latest request | — |
| `setLanguagePreference` | Remember EN / HI / Hinglish | `conversation_state` |
| `recordValidatedEtaUpdate` | ETA, range, confidence, repair vs arrival, deadline | `interpretations`, `eta_updates`, `driver_exceptions` |
| `findFeasibleSlotOptions` | Run the engine; save shown options; **escalate automatically if nothing fits** | `conversation_state` (+ `escalation_cases`) |
| `requestReplacementHold` | Hold a *shown* option after a re-check | `booking_requests`, `reservations` |
| `withdrawPendingRequest` | Driver withdraws | request → WITHDRAWN |
| `respondToPlannerProposal` | Accept or decline a planner's offer | request state |
| `requestCancellation` | Ask to cancel a confirmed booking | `booking_requests` (CANCEL) |
| `createPlannerEscalation` | Hand to a coordinator with full context | `escalation_cases` |

### 6.3 Guardrails

| Guardrail | Implementation |
|---|---|
| Bounded loop | ≤ 10 tool steps per message, 4,000 output tokens per step; 25 s timeout per call (45 s on the free model), 1 retry |
| Ownership | Every tool checks the shipment belongs to the enrolled driver, else `FORBIDDEN` |
| Injection | Driver text fenced as untrusted; version-controlled prompt |
| Repeat guards | Repeat-call guard; ≤ 2 ETA records per turn; markdown stripped for WhatsApp |
| Facts | Booking facts come from validated fields and templates, never from the model's free text |
| Fallback | No model, over budget or failing → `agent/fallback.ts`: a deterministic guided flow with the same tools and languages |
| Demo reconciliation | A strict parser runs first; an unambiguous time, option letter or emergency beats a contradicting model answer, and needless AM/PM questions are dropped |
| Cost gate | `modelGate()` runs before every call: credential, zero-cost acknowledgement, 150 calls a day, $4.50 a month with $0.30 headroom; spend recorded in `usage_counters` |

Costing: [PRD §10](01-PRD.md#10-ai-costing).

---

## 7. Rule engine

### 7.1 Pipeline

```mermaid
flowchart LR
  IN["Inputs<br/>shipment · ETA + confidence<br/>driver earliest / deadline · clock"] --> TP["Time policy<br/>earliest start =<br/>max(now, ETA + buffer, earliest)"]
  TP --> DT["Dock types<br/>reefer → D5 · >25 t → D6"]
  DT --> CG["Candidates<br/>each slot boundary, spanning<br/>slots for the full unload"]
  CG --> RC["Rules F1–F11<br/>first failing rule recorded"]
  RC --> RK["Rank<br/>earliest · fewer slots ·<br/>dock code · slot id"]
  RK --> OUT["Top 3 + reasons<br/>+ rejection counts"]
```

The engine is pure TypeScript: the same inputs always give the same answer. AI touches it only *before* (turning text into inputs) and *after* (explaining the result in the driver's language).

### 7.2 Rules

| Code | Rule | A candidate fails when… |
|---|---|---|
| F1 | Destination | the dock is at another facility |
| F2 | Dock compatibility | the dock type doesn't accept the load |
| F3 | Weight capacity | the load exceeds the dock's limit |
| F4 | Open resource | the dock or slot is closed |
| F5 | Dock outages | a breakdown, maintenance or manual block overlaps |
| F6 | Arrival readiness | it starts before ETA + buffer (30 / 45 / 60 min) |
| F7 | Driver deadline | the unload would end after the driver's latest time |
| F8 | Continuous unload | there aren't enough consecutive free slots for the full unload |
| F9 | Operating hours | before opening, after the last start (21:00) or past closing |
| F10 | Capacity commitments | another booking or unexpired hold overlaps |
| F11 | Physical occupancy | a truck is still unloading there |

### 7.3 Modules

| File | Responsibility |
|---|---|
| `engine/contracts.ts` | Typed inputs and outputs: `FacilityState`, `Option`, `SearchInput`, `SearchResult` |
| `engine/time-policy.ts` | Earliest start and required dock types |
| `engine/candidate.ts` | Builds a candidate interval at a slot boundary, spanning slots if needed |
| `engine/constraints.ts` | F1–F11 with stable codes and plain descriptions |
| `engine/search.ts` | Runs candidates through the rules, ranks, returns the top N (default 3) |
| `engine/calendar.ts` | Day keys, day bounds, deterministic slot ids, projecting a day's slots from a template |
| `engine/repository.ts` | The only database dependency: loads a facility snapshot for a time window |
| `engine/serialization.ts` | JSON round-trip of snapshots for the Demo studio sandbox |

---

## 8. Booking safety and concurrency

**Holding a time** (`requestReplacement` in `domain/booking.ts`), in one transaction:

1. **Lock** every dock involved with `pg_advisory_xact_lock`, in **sorted order**, so concurrent transactions can't deadlock.
2. **Re-check:** re-run the engine for that exact option inside the transaction.
3. **Write:** insert the request and the reservation for the true unload interval. The exclusion constraint `ex_no_overlapping_active_dock_time` rejects any overlap, even if steps 1–2 had a bug.

**Approving** repeats steps 1–3, then, in the same transaction:

- cancels the old appointment and releases its reservation;
- inserts the new appointment and converts the reservation;
- queues the driver message and writes the audit event.

**Expiry needs no cron:** every capacity read filters `expires_at > now()`, so an expired hold frees capacity immediately. The worker marks it EXPIRED later, for the record.

**Proven:** 10 concurrent requests on separate connections × 50 rounds → exactly one winner each round. Approval vs expiry and approval vs withdrawal also pass 50/50. A direct overlapping INSERT fails with `23P01`.

---

## 9. Multi-day planning and boards

### 9.1 Slot calendar

The supplied data has slots for 4 Aug only. A real planner must open any day, so each dock has a **daily pattern** in `dock_slot_templates` (first start, last end, slot length), derived from the snapshot day.

```mermaid
flowchart LR
  T["dock_slot_templates<br/>D1–D5 08:00–22:00 · 60 min<br/>D6 08:00–21:30 · 90 min"] --> P["projectDaySlots(template, day)<br/>pure · engine/calendar.ts"]
  P -->|"staff opens a day · daily job (14 days) · next-day proposal"| M["ensureSlotCalendar()<br/>INSERT … ON CONFLICT DO NOTHING<br/>ids SLT-‹dock›-YYYYMMDD-HHMM"]
  M --> S[("appointment_slots")]
  P -->|"read-only visitor"| V["projected in memory (no writes)"]
```

- **Idempotent:** deterministic ids plus a unique index on (dock, start). A day that already has slots, such as the snapshot, is never altered.
- **Bounded:** the engine loads a window of days, not the whole history.

### 9.2 Moving a load to another day

| Policy | Why |
|---|---|
| Driver chat offers **same-day** slots only (`notAfter` = end of the operational day) | Moving a delivery a day changes the driver's plans and the customer's delivery: a person's decision |
| No same-day slot → the case carries the **earliest safe slot tomorrow** (`findNextDayOption`) | The coordinator gets a ready answer, not just a problem |
| **Propose to driver** → `PROPOSED_TO_DRIVER`, held 30 min | Capacity is protected while the driver decides |
| Driver says **YES** → re-check → booked on tomorrow's planner | Same commit path and locks as any approval |

### 9.3 One board model, two sources

```mermaid
flowchart LR
  L["board-live.ts<br/>operational database"] --> B["buildBoard(inputs)<br/>pure · features/operations/board.ts"]
  X["board-sandbox.ts<br/>visitor's Demo studio session"] --> B
  B --> P1["Dock planner (any day)"]
  B --> P2["Shipments (stage · ETA · plan · risk)"]
  B --> P3["Yard & docks (now · free / busy / blocked · next)"]
```

- The source is chosen automatically: **Live** for staff; **My simulation** for a visitor who has used the Demo studio. A switch in each board's header changes it.
- **Today** lists every truck on the move. **Another day** lists the trucks booked or held on that day.
- **Risk per truck:**
  - *Will miss:* ETA is after the slot start.
  - *Tight:* ETA plus buffer runs past the start.
  - *No slot.*
  - *Awaiting decision.*
  - *On time.*

---

## 10. Database design

### 10.1 Conformance with the supplied package

Migration `001_seed_schema.sql` is a PostgreSQL port of `SetuHaul_Data_Package/setuhaul_schema_and_seed.sql`. **Verified on 29 Nov 2026:**

| Check | Result |
|---|---|
| Tables and views | Same 18 tables and 4 views |
| Columns | Identical column names in every table (compared against the supplied SQLite database) |
| Codes | The package's CHECK values for statuses, dock types and priorities |
| Row counts after import | Equal to the source in all 18 tables (validated by `npm run db:seed`) |

Nothing in the supplied tables is altered. Application data lives in added tables (migrations 002–005).

### 10.2 Entity relationships

```mermaid
erDiagram
  FACILITIES ||--o{ DOCKS : has
  DOCKS ||--o{ APPOINTMENT_SLOTS : offers
  DOCKS ||--o{ DOCK_STATUS_EVENTS : outages
  DOCKS ||--|| DOCK_SLOT_TEMPLATES : "daily pattern"
  DRIVERS ||--o{ SHIPMENTS : drives
  SHIPMENTS ||--o{ APPOINTMENTS : "booked (one current)"
  APPOINTMENT_SLOTS ||--o{ APPOINTMENTS : in
  SHIPMENTS ||--o{ ETA_UPDATES : reports
  SHIPMENTS ||--o{ BOOKING_REQUESTS : "change requests"
  BOOKING_REQUESTS ||--o{ RESERVATIONS : holds
  DOCKS ||--o{ RESERVATIONS : "time range, no overlap"
  DRIVERS ||--o{ CHANNEL_IDENTITIES : "enrolled numbers"
  DRIVERS ||--o{ CHAT_THREADS : converses
  CHAT_THREADS ||--o{ CHAT_MESSAGES : contains
  CHAT_THREADS ||--|| CONVERSATION_STATE : state
  CHAT_THREADS ||--o{ INTERPRETATIONS : understood
  CHAT_THREADS ||--o{ OUTBOUND_MESSAGES : outbox
  SHIPMENTS ||--o{ ESCALATION_CASES : "needs a person"
```

### 10.3 Supplied tables (migration 001)

| Group | Tables |
|---|---|
| Parties | `carriers`, `drivers`, `vehicle_types`, `vehicles` |
| Facilities | `facilities`, `docks`, `facility_contacts`, `facility_rules`, `dock_status_events` |
| Freight | `shipments`, `eta_updates`, `appointment_slots`, `appointments`, `facility_checkins` |
| Communication | `chat_threads`, `chat_messages`, `driver_exceptions`, `operational_messages` |
| Views | `v_latest_eta`, `v_slot_availability`, `v_current_facility_queue`, `v_inbound_operational_state` |

### 10.4 Added tables (migrations 002–005)

| Table | Key columns | Purpose |
|---|---|---|
| `booking_requests` | request_type, shipment_id, status, slot_id, dock_id, service_start/end, replaces / resulting appointment, expires_at, decided_by, decision_reason, idempotency_key | Lifecycle of every requested change |
| `reservations` | dock_id, **during** (tstzrange), kind (REQUEST / BOOKING), status, request_id, appointment_id, legacy_interval, expires_at | Capacity on the timeline; target of the exclusion constraint |
| `escalation_cases` | reason_code, summary, **context** (JSONB), status, urgency, owner, resolution | Coordinator queue |
| `interpretations` | intent, language, eta, range end, uncertainty, duration_kind (ARRIVAL_DELAY / REPAIR_TIME), earliest start, latest finish, missing_fields, provenance | What the AI understood, auditable |
| `conversation_state` | mode (AGENT / HUMAN), preferred_language, agent_messages, **shown_options**, last_eta_source_ts | Per-thread state |
| `channel_identities` | channel, external_id (phone), driver_id, environment, opted_in_at | Which number belongs to which driver, with consent |
| `inbound_events` | event_id (provider id), payload, status, attempts, locked_until | Durable, deduplicated inbox |
| `outbound_messages` | recipient, body, kind, status, attempts, next_attempt_at, provider_message_id | Transactional outbox with delivery tracking |
| `audit_events` | actor, action, entity, reason, before_state, after_state | Append-only activity log |
| `usage_counters` | counter_key, period, value | AI calls, tokens, cost; WhatsApp sends |
| `staff_roles`, `staff_facility_scopes` | user_id, role, facility_id | Authorisation |
| `app_settings` | key, value (JSONB) | Policy, cost controls, demo clock |
| `demo_sessions` | state (JSONB), revision, expires_at (+2 h) | Isolated public sandboxes |
| `dock_slot_templates` | dock_id, first_start, last_end, slot_minutes | Each dock's daily pattern |

### 10.5 Integrity constraints

| Constraint | Guarantees |
|---|---|
| `ex_no_overlapping_active_dock_time`: `EXCLUDE USING gist (dock_id WITH =, during WITH &&) WHERE status = 'ACTIVE'` | No two active reservations overlap on a door |
| `ux_open_request_per_shipment` | One open request per shipment |
| `ux_active_appointment_per_slot` (supplied) + one current appointment per shipment | No double slot; one current booking |
| Unique provider ids on `inbound_events` and `chat_messages` | Webhook retries are no-ops |
| Unique (dock, slot start) on `appointment_slots` | A calendar day is never created twice |
| CHECK constraints on every status | No invalid states |

### 10.6 Migrations and data sets

| Migration | Content |
|---|---|
| `001_seed_schema.sql` | The 18 supplied tables and 4 views, unchanged |
| `002_app_extensions.sql` | Application tables, exclusion constraint, indexes |
| `003_conversation_ordering.sql` | Out-of-order ETA guard, pending proposals, message dedupe |
| `004_isolated_demo.sql` | `demo_sessions` |
| `005_slot_calendar.sql` | `dock_slot_templates` and the unique (dock, start) index |

| Data set | Command | Content |
|---|---|---|
| Supplied snapshot | `npm run db:seed` | 4 Aug 2026 exactly as supplied, plus a legacy reservation over each active booking's slot window |
| Extra demo plan (optional) | `npm run db:seed:extra` | 26 shipments on 5–6 Aug: 11 at Jaipur and 2 at Gurugram per day; standard, reefer and heavy loads; every priority. It reuses the snapshot's carriers, drivers and vehicles, with one load per driver per day. Every booking passes the rules, leaves the gate buffer, and has a true-interval reservation. Ids from SHP2501; tested in `tests/seed-extra.test.ts`. |

---

## 11. Reliability and security

| Concern | Design |
|---|---|
| Webhook timeouts | Persist, return 200, process in the worker (`after()` + cron) |
| Duplicates and retries | Unique provider ids on inbound events and chat messages |
| Out-of-order delivery statuses | Only newer or higher statuses apply; "sent" after "read" never downgrades |
| Worker crash | Leased rows (`locked_until`), bounded retries with backoff, FAILED after 5 attempts |
| Lost response after commit | Commands carry ids; the demo reloads state before the next action |
| Webhook authenticity | Meta HMAC-SHA256 over the raw body; Twilio signature against the configured URL; otherwise 403 |
| Driver identity | Enrolled numbers only; shipment ids typed in a message are ignored |
| Staff access | Session + role + facility re-checked on the server for every page and action |
| Secrets | Server environment variables only; masked in the admin UI; `.env*` never committed |
| Audit | Every state change writes `audit_events` in the same transaction |

---

## 12. Deployment and operations

```mermaid
flowchart LR
  GH["GitHub · bestfit05/setuhaul"] -->|vercel deploy --prod| V["Vercel project · sin1"]
  V --> F["Serverless functions<br/>pages · API · webhooks"]
  V --> C["Vercel Cron · /api/jobs/tick"]
  F --> N[("Neon PostgreSQL · sin1")]
  F --> OR["OpenRouter"]
  F <--> WA["Meta / Twilio"]
```

| Environment | Database | Notes |
|---|---|---|
| Local | PostgreSQL 17 `setuhaul_dev` | `./run.sh` or `npm run dev` |
| Test | `setuhaul_test` | Reset per test file; the test setup refuses any other database |
| Production | Neon `setuhaul-db` (sin1) | Vercel env vars; migrations run explicitly |

**Configuration (names only):**

| Group | Variables |
|---|---|
| Database | `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_POOL_MAX` |
| Auth | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `SEED_DEMO_PASSWORD` |
| AI | `AGENT_PROVIDER`, `OPENROUTER_API_KEY` / `ANTHROPIC_API_KEY` / `AI_GATEWAY_API_KEY`, `AGENT_MODEL`, `MODEL_COST_ACKNOWLEDGED` |
| WhatsApp | `WHATSAPP_TRANSPORT`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`, `TWILIO_WEBHOOK_URL` |
| Jobs and demo | `CRON_SECRET`, `PUBLIC_DEMO_MODE` |

**Release:**

```bash
cd web && npm run lint && npm test && npx next build
```

```bash
npm run db:migrate:prod
```

```bash
npx vercel deploy --prod
```

```bash
curl -s https://setuhaul-ops.vercel.app/api/health
```

Health reports the database, latest migration, agent and WhatsApp readiness, never secrets. Rollback means promoting the previous deployment (migrations are additive). Full runbook: [A3](appendix/A3-runbook.md).

---

## 13. Testing and verification

| Suite | Proves |
|---|---|
| `feasibility`, `engine`, `engine-inspector` | F1–F11, ranking, multi-slot unloads |
| `booking` | Hold, approve, reject, expire, withdraw, propose, cancel, conflict after an outage |
| `concurrency` | 10 parallel requests × 50 rounds → 1 winner, 0 overlaps; approval vs expiry and vs withdrawal |
| `conversation` | Languages, which-shipment, "the second one", injection, takeover, duplicates, ETA ordering |
| `notifications`, `twilio`, `budget` | Outbox, resend, signatures, cost gate |
| `demo-*`, `operations-board`, `slot-calendar`, `seed-extra` | Multi-driver sandbox, boards, calendar, extra data |
| `npm run eval:agent` | 9 real-model cases in EN / HI / Hinglish (9/9 on two runs) |

**Result:** 143 tests pass; ESLint and Prettier are clean.

**End-to-end pass (29 Nov 2026):**

- every simulator scenario through the demo API (22 checks);
- every board in the browser;
- staff flows on live data: next-day case → propose → driver YES → tomorrow's planner; approval; gate-in;
- on production: *Two trucks, same time* and *Rebook to tomorrow*.

**Five bugs found by that pass, each fixed with a regression test:**

1. Future slots couldn't be inserted: the supplied `created_at` column has no default.
2. A fresh database had no slot templates.
3. Driver ETAs were ignored when a seed ETA row was stamped later.
4. The "Propose" success message was lost.
5. The free model asked a needless AM/PM question.

**Scenario video:** five scenarios recorded on the live app in [`submission/setuhaul-scenarios.mp4`](../submission/setuhaul-scenarios.mp4).

Evidence: [A4](appendix/A4-verification-and-readout.md) · [integrity run](appendix/evidence/integrity-run-2026-11-29.txt) · [AI evaluation](appendix/evidence/evidence-agent-eval.md).
