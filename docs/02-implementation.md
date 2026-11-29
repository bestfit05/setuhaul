# SetuHaul: Implementation

| | |
|---|---|
| **Version / date** | 2.0 · 29 Nov 2026 |
| **Live** | https://setuhaul-ops.vercel.app |
| **Code** | `web/` (code map: [`web/src/README.md`](../web/src/README.md)) |
| **Companion document** | [01 BRD: problem discovery and solution](01-BRD-problem-discovery-and-solution.md) |

## Contents

1. [User flow at data level](#1-user-flow-at-data-level)
2. [High-level design](#2-high-level-design)
3. [Tech stack](#3-tech-stack)
4. [AI integration](#4-ai-integration)
5. [Core engine](#5-core-engine)
6. [Database design](#6-database-design)
7. [Reliability and security](#7-reliability-and-security)
8. [Deployment](#8-deployment)
9. [Quality and testing](#9-quality-and-testing)
10. [Multi-day planning, multi-driver simulation and live boards](#10-multi-day-planning-multi-driver-simulation-and-live-boards)

---

## 1. User flow at data level

The happy path, *driver reports a delay → planner approves → driver confirmed*, showing exactly which rows are read and written at each step. Every numbered write group is **one database transaction**.

```mermaid
sequenceDiagram
  autonumber
  actor D as Driver
  participant WH as Webhook
  participant W as Worker
  participant AI as AI agent
  participant T as Tools / Domain
  participant ENG as Rule engine
  participant DB as PostgreSQL
  actor P as Planner

  D->>WH: "Traffic hai, 11:30 tak pahunchunga"
  WH->>DB: INSERT inbound_events (dedupe on provider id)
  WH-->>D: 200 OK
  W->>DB: lease event → match channel_identities → chat_threads, conversation_state
  W->>DB: INSERT chat_messages (driver text)
  W->>AI: message + driver context
  AI->>T: recordValidatedEtaUpdate
  T->>DB: INSERT interpretations, eta_updates, driver_exceptions · UPDATE shipments.latest_eta_ts
  AI->>T: findFeasibleSlotOptions
  T->>ENG: search(facility snapshot, shipment, now, buffers)
  ENG-->>T: ≤3 options + rejection counts
  T->>DB: UPDATE conversation_state.shown_options
  AI-->>W: reply text
  W->>DB: INSERT outbound_messages + chat_messages (outbox)
  W->>D: send via WhatsApp → status SENT/DELIVERED
  D->>WH: "A"
  AI->>T: requestReplacementHold(A)
  T->>DB: lock dock · re-check · INSERT booking_requests (PENDING_APPROVAL) + reservations (REQUEST, expires +30 min)
  P->>T: Approve (server action)
  T->>DB: lock · re-check · cancel old appointment + release its reservation · INSERT appointments · reservation → BOOKING · request → APPROVED · INSERT outbound_messages + audit_events
  W->>D: "Confirm ho gaya: D2 12:00–12:45"
```

### Step-by-step data table

| # | Step | Actor | Reads | Writes |
|---|---|---|---|---|
| 1 | Message arrives | WhatsApp → webhook | — | `inbound_events` (status NEW; unique `event_id` = dedupe) |
| 2 | Identify driver and thread | Worker | `channel_identities`, `chat_threads`, `conversation_state` | `chat_threads`, `conversation_state` (first message), `chat_messages` (driver text; unique external id) |
| 3 | Understand | AI agent | Driver context via `getDriverOperationalContext` (shipments, appointment, rules) | — |
| 4 | Record ETA | Tool `recordValidatedEtaUpdate` | `shipments` | `interpretations`, `eta_updates`, `driver_exceptions`; `shipments.latest_eta_ts`; `conversation_state.last_eta_source_ts` (out-of-order guard) |
| 5 | Find options | Tool → engine | `docks`, `appointment_slots`, `appointments`, `reservations` (active, unexpired), `dock_status_events`, `facility_checkins`, `facility_rules` | `conversation_state.shown_options` (options shown, for "the second one") |
| 6 | Reply | Worker | — | `outbound_messages` (outbox) + `chat_messages` (agent text) |
| 7 | Driver picks | Tool `requestReplacementHold` | `shown_options` (must match), fresh engine check under `pg_advisory_xact_lock(dock)` | `booking_requests` (PENDING_APPROVAL, `expires_at` +30 min) + `reservations` (kind REQUEST, `during` = exact unload interval); `chat_threads.thread_status` WAITING_FOR_WAREHOUSE |
| 8 | Planner approves | Server action → `domain/booking` | Request row (`SELECT … FOR UPDATE`), fresh engine check | Old `appointments` → CANCELLED; its reservation RELEASED; new `appointments` (CONFIRMED, current); reservation kind → BOOKING; `booking_requests` → APPROVED; `driver_exceptions` → RESOLVED; `outbound_messages`; `audit_events` |
| 9 | Notify | Worker | `outbound_messages` (due, leased) | status SENT → DELIVERED → READ (newer status only), retries with backoff |

**Alternative paths (data):**

| Path | Data change |
|---|---|
| No safe option | `escalation_cases` (NO_FEASIBLE_SLOT, context JSON with constraints and reasons) + driver message |
| Reject | Request → REJECTED with `decision_reason`; reservation RELEASED; old appointment untouched |
| Hold expires | Request → EXPIRED; reservation EXPIRED. Reads already ignore `expires_at < now()` |
| Conflict at approval | Request → CONFLICT; reservation released; old appointment kept |
| Takeover | `conversation_state.mode = HUMAN`; worker sends no agent replies |
| Send fails | `outbound_messages.status = FAILED` + `escalation_cases` NOTIFICATION_FAILED; booking untouched |

---

## 2. High-level design

### 2.1 System context

```mermaid
flowchart LR
  Driver(["Driver<br/>WhatsApp"])
  Staff(["Planner · Coordinator · Admin<br/>browser"])
  Visitor(["Visitor / judge<br/>browser, no login"])

  subgraph Ext["External services"]
    WA["WhatsApp<br/>Meta Cloud API · Twilio"]
    OR["AI provider<br/>OpenRouter (Anthropic SDK)"]
  end

  subgraph App["SetuHaul on Vercel (sin1)"]
    API["API routes<br/>webhooks · health · jobs · demo"]
    UI["Staff web app<br/>server components + actions"]
    WK["Worker<br/>inbox · outbox · expiry"]
    AG["AI agent + guided fallback"]
    DOM["Domain + rule engine"]
  end

  DB[("Neon PostgreSQL<br/>system of record")]

  Driver <--> WA
  WA -- signed webhook --> API
  WK -- send --> WA
  Staff <--> UI
  Visitor <--> UI
  API --> DB
  WK --> AG
  AG -- tool calls only --> DOM
  AG <--> OR
  UI --> DOM
  DOM <--> DB
  WK <--> DB
```

### 2.2 Layers and dependency rule

```mermaid
flowchart TB
  subgraph L1["Entry"]
    E1["/api/whatsapp/webhook · /api/twilio/whatsapp"]
    E2["Staff pages + server actions (app/)"]
    E3["/api/demo (Demo studio)"]
    E4["/api/jobs/tick (cron)"]
  end
  subgraph L2["Conversation"]
    C1["channels/conversation"]
    C2["agent/run · agent/fallback"]
    C3["agent/tools (11)"]
  end
  subgraph L3["Domain"]
    D1["booking · escalation · checkin"]
    D2["outbox · audit · i18n · clock · settings"]
  end
  L4["engine/ (pure, no I/O)"]
  L5[("PostgreSQL")]
  E1 --> C1 --> C2 --> C3 --> D1
  E2 --> D1
  E3 --> L4
  E4 --> D2
  D1 --> L4
  D1 & D2 --> L5
```

Dependencies point **down only**. The engine has no network access and performs no writes, so the AI can never reach capacity except through domain functions that lock, re-check and audit.

### 2.3 Two execution paths

| | Operational path | Demo studio path |
|---|---|---|
| Entry | WhatsApp webhook, staff UI | `/api/demo` |
| Identity | Enrolled phone number; staff login with role and facility | Anonymous cookie → private sandbox |
| State | Operational tables | `demo_sessions` (JSONB copy of the 4 Aug snapshot) |
| AI | Full tool-calling agent (≤10 steps) | One structured interpretation per message, reconciled with a strict parser |
| Engine | Same | Same |
| Side effects | Bookings, outbox, WhatsApp | None outside the sandbox |

---

## 3. Tech stack

| Layer | Technology | Version | Why |
|---|---|---|---|
| Web framework | Next.js (App Router, server components, server actions, `after()`) | 16.4.6 | One deployable for UI, APIs and webhooks |
| UI | React · Tailwind CSS · lucide-react | 19.3 · 4.3.3 · 1.83 | Accessible, consistent design system |
| Language | TypeScript (strict) | 5.9 | Types across UI, domain and engine |
| AI SDK | Official Anthropic SDK (`@anthropic-ai/sdk`) | 1.14 | Tool use with strict schemas; works with OpenRouter, Anthropic or AI Gateway |
| AI model | OpenRouter free model (`nvidia/nemotron-3-ultra-550b-a55b:free`); Claude Haiku/Sonnet/Opus 5.5 supported | — | $0 demo; paid model for production (BRD §10) |
| Validation | zod | 4.6 | Every tool input and API command validated |
| Database | PostgreSQL (Neon in prod; 17 locally) with btree_gist | 17 | Transactions, exclusion constraints, JSONB |
| DB driver | node-postgres (`pg`) | 8.23 | Explicit transactions and advisory locks |
| Auth | better-auth (email + password, no self sign-up) | 1.7 | Sessions; roles and scopes in our tables |
| Messaging | Meta WhatsApp Cloud API · Twilio WhatsApp | — | Switchable by `WHATSAPP_TRANSPORT` |
| Hosting | Vercel (Hobby, region sin1) + Vercel Cron | CLI 68 | Close to India; zero-ops |
| Tests | vitest on an isolated test database | 5.1 | 141 tests incl. real concurrency |
| Quality | ESLint · Prettier | — | Zero warnings; 120-column format |

---

## 4. AI integration

### 4.1 Where the AI sits

```mermaid
flowchart LR
  M["Driver message<br/>(untrusted text)"] --> AI["AI agent<br/>understand · ask · choose tool"]
  AI -- "strict tool call (zod)" --> TL["11 tools<br/>scoped to enrolled driver"]
  TL --> ENG["Rule engine<br/>decides feasibility"]
  TL --> DOMN["Domain<br/>holds · requests · escalation"]
  ENG --> TL --> AI
  AI --> R["Reply text"]
  DOMN --> TPL["Confirmations from templates<br/>(not model text)"]
```

The model can **only** act through tools. It never sees SQL, never books directly, and its free text is never used for booking facts.

### 4.2 The 11 tools

| Tool | Purpose | Writes? |
|---|---|---|
| `getDriverOperationalContext` | Driver's active shipments, appointments, rules | No |
| `getShipmentContext` | One owned shipment in detail | No |
| `setLanguagePreference` | Remember EN/HI/Hinglish | `conversation_state` |
| `recordValidatedEtaUpdate` | ETA, range, confidence, repair vs arrival, deadline | `interpretations`, `eta_updates`, `driver_exceptions` |
| `findFeasibleSlotOptions` | Run the engine; persist shown options; **auto-escalate if none** | `conversation_state` (+ `escalation_cases`) |
| `requestReplacementHold` | Hold a *shown* option after re-check | `booking_requests`, `reservations` |
| `getBookingRequestStatus` | Current booking and latest request | No |
| `withdrawPendingRequest` | Driver withdraws | request → WITHDRAWN |
| `respondToPlannerProposal` | Accept or decline a planner's alternative | request state |
| `requestCancellation` | Ask to cancel a confirmed appointment | `booking_requests` (CANCEL) |
| `createPlannerEscalation` | Hand to a coordinator with full context | `escalation_cases` |

### 4.3 The agent loop

| Aspect | Implementation |
|---|---|
| Loop | Manual, bounded tool loop on `messages.create`: **≤10 steps**, 4,000 output tokens per step |
| Timeouts | 25 s per model call (45 s for the slower free model), 1 retry |
| Prompt | Version-controlled (`AGENT_PROMPT_VERSION = 2026-11-28.2`); driver text fenced as untrusted |
| Guards | Repeat-call guard; ≤2 ETA records per turn; markdown stripped for WhatsApp; factual `driver_message` lines appended verbatim |
| Ownership | Every tool checks the shipment belongs to the enrolled driver (`FORBIDDEN` otherwise) |
| History | Persisted append-only in `conversation_state.agent_messages` |
| Providers | `openrouter` (default) · `anthropic` · `gateway`, selected by `AGENT_PROVIDER` |

### 4.4 Guided fallback (no AI)

When the model is unconfigured, blocked by zero-cost mode, over budget, or failing, `agent/fallback.ts` answers with a deterministic menu flow in the same three languages: pick shipment → give arrival time ("14:30 by 17:00") → numbered options → hold. It drives the **same tools**, so safety is identical. Anything it can't parse safely escalates.

### 4.5 Demo studio interpretation

The public sandbox makes **one** structured call per driver message (`interpretDriverRequest`). It runs only on the configured free model, with 30 calls/day shared and 8 turns per session. A strict regex parser runs first. When that parser's reading is unambiguous (an explicit clock time in a delay message, an option letter, an emergency), **it wins** over a contradicting model answer. This guard was added after a production misread.

### 4.6 Cost gate

`modelGate()` runs before every model call. It denies the call with a reason when: there is no credential; zero-cost mode is on without `MODEL_COST_ACKNOWLEDGED`; the daily cap (150) is reached; or monthly spend + $0.30 headroom ≥ budget ($4.50). Spend uses OpenRouter's reported `usage.cost`, else a Claude price table that errs high. Full costing: [BRD §10](01-BRD-problem-discovery-and-solution.md#10-ai-costing).

---

## 5. Core engine

### 5.1 Pipeline

```mermaid
flowchart LR
  IN["Inputs<br/>shipment · ETA + confidence<br/>driver earliest / deadline<br/>demo clock"] --> TP["Time policy<br/>earliest start =<br/>max(now, ETA + buffer, driver earliest)"]
  TP --> DT["Required dock types<br/>reefer → D5<br/>>25 t → heavy D6"]
  DT --> CG["Candidate generation<br/>start at each slot boundary;<br/>cover the full unload,<br/>across consecutive slots"]
  CG --> RC["Evaluate F1–F11<br/>record first failing rule"]
  RC --> RK["Rank<br/>earliest · fewer slots ·<br/>dock code · slot id"]
  RK --> OUT["Top 3 options + why<br/>+ rejection counts by rule"]
```

**Where AI touches the engine:** only *before* it, by turning text into structured inputs (ETA, confidence, earliest, deadline), and *after* it, by explaining the result in the driver's language. The engine itself is pure TypeScript: same inputs, same answer, every time.

### 5.2 Rules

| Code | Rule | A candidate fails when… |
|---|---|---|
| F1 | Destination | the dock is at another facility |
| F2 | Dock compatibility | the dock type doesn't accept the load |
| F3 | Weight capacity | the load is heavier than the dock allows |
| F4 | Open resource | the dock or slot is closed |
| F5 | Dock outages | a breakdown, maintenance or manual block overlaps |
| F6 | Arrival readiness | it starts before ETA + buffer (30/45/60 min by confidence) |
| F7 | Driver deadline | unloading would finish after the driver's latest time |
| F8 | Continuous unload | not enough consecutive free slots for the full unload |
| F9 | Operating hours | before opening, after the last start (21:00) or past closing |
| F10 | Capacity commitments | another booking or unexpired hold overlaps |
| F11 | Physical occupancy | a truck is still unloading on that dock |

### 5.3 Modules

| File | Responsibility |
|---|---|
| `engine/contracts.ts` | Typed inputs/outputs: `FacilityState`, `Option`, `SearchInput`, `SearchResult` |
| `engine/time-policy.ts` | Earliest start and required dock types (pure) |
| `engine/candidate.ts` | Builds a candidate interval at a slot boundary, possibly spanning slots |
| `engine/constraints.ts` | F1–F11 with stable codes and plain descriptions |
| `engine/search.ts` | Runs candidates through the rules, ranks, returns top N (default 3) |
| `engine/repository.ts` | The only DB dependency: loads a facility snapshot |
| `engine/serialization.ts` | JSON round-trip of snapshots for the demo sandbox |

### 5.4 Commit-time safety (outside the engine, in `domain/booking.ts`)

1. **Order locks:** take `pg_advisory_xact_lock(hashtext('dock:'||id))` for every dock involved, **sorted** so concurrent transactions can't deadlock.
2. **Re-check:** re-run the engine for that exact option inside the transaction.
3. **Write:** insert the reservation. The exclusion constraint `ex_no_overlapping_active_dock_time` rejects any overlap, even if steps 1–2 had a bug.
4. **Approval** repeats 1–3, then swaps the appointment and queues the message in the same transaction.

Proven: 10 concurrent requests on separate connections × 50 rounds → exactly one winner each time; approval vs expiry and approval vs withdrawal, 50/50.

---

## 6. Database design

### 6.1 Entity relationships (core)

```mermaid
erDiagram
  FACILITIES ||--o{ DOCKS : has
  DOCKS ||--o{ APPOINTMENT_SLOTS : offers
  DOCKS ||--o{ DOCK_STATUS_EVENTS : outages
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

### 6.2 Supplied tables (migration 001, imported unchanged)

`carriers`, `drivers`, `vehicle_types`, `vehicles`, `facilities`, `docks`, `facility_contacts`, `facility_rules`, `shipments`, `eta_updates`, `appointment_slots`, `appointments`, `dock_status_events`, `facility_checkins`, `chat_threads`, `chat_messages`, `driver_exceptions`, `operational_messages`, plus 4 views (e.g. `v_inbound_operational_state`).

### 6.3 Application tables (migrations 002–004)

| Table | Key columns | Purpose |
|---|---|---|
| `booking_requests` | request_id, request_type, shipment_id, status, slot_id, dock_id, service_start/end, replaces/resulting_appointment_id, expires_at, decided_by, decision_reason, idempotency_key, version | Lifecycle of every requested change |
| `reservations` | reservation_id, dock_id, **during** (tstzrange), kind (REQUEST/BOOKING), status, shipment_id, request_id, appointment_id, expires_at | Capacity on the timeline; target of the exclusion constraint |
| `escalation_cases` | case_id, shipment_id, driver_id, thread_id, facility_id, reason_code, summary, **context** (JSONB), status, urgency, owner_user_id, resolution | Coordinator work queue |
| `interpretations` | intent, language, eta_ts, eta_range_end_ts, uncertainty, duration_kind (ARRIVAL_DELAY/REPAIR_TIME), earliest_start_ts, latest_finish_ts, explicit_consent, missing_fields, provenance | Auditable record of what the AI understood |
| `conversation_state` | thread_id, mode (AGENT/HUMAN), preferred_language, agent_messages, **shown_options**, fallback_step, last_eta_source_ts | Per-thread state; nothing lives in memory |
| `channel_identities` | channel, external_id (phone), driver_id, environment, opted_in_at, active | Who a WhatsApp number belongs to (with consent) |
| `inbound_events` | event_id (provider id), channel, event_kind, payload, status, attempts, locked_until | Durable, deduplicated inbox |
| `outbound_messages` | thread_id, recipient, body, message_kind, status, attempts, next_attempt_at, provider_message_id, last_status_ts | Transactional outbox with delivery tracking |
| `audit_events` | actor, action, entity_type/id, reason, before_state, after_state | Append-only activity log |
| `usage_counters` | counter_key, period, value | AI calls, tokens, cost; WhatsApp sends |
| `staff_roles`, `staff_facility_scopes` | user_id, role, facility_id | Authorisation |
| `app_settings` | key, value (JSONB) | Policy, cost controls, demo clock |
| `demo_sessions` | session_id, state (JSONB), revision, expires_at (+2 h) | Isolated public sandboxes (multi-driver: every played driver's conversation, sharing one warehouse) |
| `dock_slot_templates` | dock_id, first_start, last_end, slot_minutes, active | Repeating daily pattern used to open any future day |

### 6.4 Integrity constraints

| Constraint | Guarantees |
|---|---|
| `ex_no_overlapping_active_dock_time`: `EXCLUDE USING gist (dock_id WITH =, during WITH &&) WHERE status = 'ACTIVE'` | No two active reservations overlap on a dock |
| `ux_open_request_per_shipment`: unique on `booking_requests(shipment_id)` where status is pending or proposed | One open request per shipment |
| `ux_active_appointment_per_slot` (supplied), partial unique "one current appointment per shipment" | No double slot, one current booking |
| `ux_chat_messages_external_id` | Each provider message stored once |
| `inbound_events.event_id` primary key | Webhook retries are no-ops |
| CHECK constraints on every status/kind enum | No invalid states |

**Expiry without a cron:** every capacity read filters `expires_at > now()`, so an expired hold frees capacity immediately. The worker later marks it EXPIRED for the record.

### 6.5 Migrations

| File | Content |
|---|---|
| `001_seed_schema.sql` | PostgreSQL port of the 18 supplied tables and 4 views |
| `002_app_extensions.sql` | Application tables, exclusion constraint, indexes |
| `003_conversation_ordering.sql` | Out-of-order ETA guard, pending proposal, message dedupe |
| `004_isolated_demo.sql` | `demo_sessions` |
| `005_slot_calendar.sql` | `dock_slot_templates` (each dock's daily pattern) and a unique index on `appointment_slots(dock_id, slot_start_ts)` |

---

## 7. Reliability and security

| Concern | Design |
|---|---|
| Webhook timeouts | Persist and return 200 immediately; process later in the worker (`after()` + cron) |
| Duplicates / retries | Unique provider ids on `inbound_events` and `chat_messages` |
| Out-of-order delivery statuses | Apply only newer or higher statuses; "sent" after "read" never downgrades |
| Worker crashes | Leased rows (`locked_until`), bounded retries with backoff, FAILED after 5 attempts |
| Lost HTTP response after commit | Commands carry ids; the demo reloads state before the next action |
| Webhook authenticity | Meta: HMAC-SHA256 `X-Hub-Signature-256` over the raw body; Twilio: `X-Twilio-Signature` validated against the configured URL; 403 otherwise |
| Driver identity | Enrolled `channel_identities` only; IDs typed in messages are ignored |
| Staff access | better-auth session + role + facility re-checked on the server for every page and action |
| Prompt injection | Text fenced as untrusted; tools enforce ownership; tested (`FORBIDDEN`) |
| Secrets | Server environment variables only; admin UI shows masked status; `.env*` never committed |
| Audit | Every state change writes `audit_events` in the same transaction |

---

## 8. Deployment

### 8.1 Topology

```mermaid
flowchart LR
  GH["GitHub<br/>bestfit05/setuhaul"] -->|vercel deploy --prod| V["Vercel project<br/>region sin1 (Singapore)"]
  V --> F["Serverless functions<br/>pages · API · webhooks"]
  V --> C["Vercel Cron<br/>daily /api/jobs/tick"]
  F --> N[("Neon PostgreSQL<br/>sin1 · pooled + direct URLs")]
  F --> OR["OpenRouter"]
  F <--> WA["Meta / Twilio"]
```

### 8.2 Environments

| Environment | Database | Notes |
|---|---|---|
| Local dev | PostgreSQL 17 (`setuhaul_dev`) | `npm run dev` |
| Test | PostgreSQL 17 (`setuhaul_test`) | Isolated; reset per test file |
| Production | Neon `setuhaul-db` (sin1) | Vercel env vars; migrations run explicitly |

### 8.3 Configuration (names only, never values)

| Group | Variables |
|---|---|
| Database | `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (migrations), `DB_POOL_MAX` |
| Auth | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `SEED_DEMO_PASSWORD` |
| AI | `AGENT_PROVIDER`, `OPENROUTER_API_KEY` (or `ANTHROPIC_API_KEY` / `AI_GATEWAY_API_KEY`), `AGENT_MODEL`, `MODEL_COST_ACKNOWLEDGED`, `AGENT_EFFORT`, `AGENT_DISABLED` |
| WhatsApp | `WHATSAPP_TRANSPORT`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`, `TWILIO_WEBHOOK_URL` |
| Jobs and demo | `CRON_SECRET`, `PUBLIC_DEMO_MODE` |

### 8.4 Release steps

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

The health endpoint reports database, latest migration, agent status and WhatsApp transport readiness, never secret values. Rollback: promote the previous Vercel deployment; migrations are additive. Full runbook: [appendix/A3-runbook.md](appendix/A3-runbook.md).

---

## 9. Quality and testing

| Suite | What it proves |
|---|---|
| `feasibility`, `engine`, `engine-inspector` | Every rule F1–F11, ranking, multi-slot unloads |
| `booking` | Hold, approve, reject, expire, withdraw, propose, cancel, conflict on outage |
| `concurrency` | 10 parallel requests × 50 rounds; approval vs expiry / withdrawal |
| `conversation` | Languages, shipment ambiguity, "second one", injection, takeover, duplicates, out-of-order |
| `notifications`, `twilio` | Outbox, failures, resend, signatures, status mapping |
| `budget` | Cost gate, caps |
| `demo-*` | Sandbox commands, guidance, interpreter reconciliation |
| Live evaluation (`npm run eval:agent`) | 9 real-model cases, EN/HI/Hinglish |

**141 tests, ESLint clean, Prettier formatted.** Every module begins with a header comment saying what it owns.

---

## 10. Multi-day planning, multi-driver simulation and live boards

### 10.1 Slot calendar: any day can be planned

The supplied data only has slots for 4 Aug. A production planner must open any future day, so each dock gets a **daily pattern** (`dock_slot_templates`: first start, last end, slot length), derived from the reference day at migration and seed import.

```mermaid
flowchart LR
  T["dock_slot_templates<br/>D1–D5 08:00–22:00 · 60 min<br/>D6 08:00–21:30 · 90 min"] --> P["projectDaySlots(template, day)<br/>(pure, engine/calendar.ts)"]
  P -->|"staff opens a day · daily cron (7 days) · next-day proposal"| M["ensureSlotCalendar()<br/>INSERT … ON CONFLICT DO NOTHING<br/>ids SLT-DOCK-…-YYYYMMDD-HHMM"]
  M --> S[("appointment_slots")]
  P -->|"read-only visitor"| V["projected in memory<br/>(no writes)"]
```

- **Idempotent:** deterministic slot ids plus a unique index on `(dock, start)`. A day that already has slots (such as the snapshot) is never altered.
- **Bounded loading:** the engine loads slots for a window (default today + 2 days), not the whole history.
- **Fresh installs:** if no template is stored, one is derived from existing slots at read time.

### 10.2 How appointments flow into tomorrow

| Policy | Why |
|---|---|
| Driver chat offers **same-day** slots only (`notAfter` = end of the operational day) | Moving a truck to another day changes the driver's plans, detention and the customer's delivery. That is a person's decision. |
| No same-day slot → the escalation case carries the **earliest safe slot tomorrow** (`findNextDayOption`) | The coordinator sees a ready answer, not just a problem. |
| The planner clicks **Propose to driver** → `PROPOSED_TO_DRIVER`, held 30 min | Capacity is protected while the driver decides. |
| The driver says **YES** → rules re-checked → booked on tomorrow's planner | Same commit path and locks as any approval. |

### 10.3 Multi-driver simulation

The Demo studio sandbox is one shared **warehouse** (holds, bookings, outages) plus **one conversation per driver**. Switching driver parks the current conversation with its full context. Because capacity is shared, two drivers late at the same time really compete: the first hold wins, and the second driver's pick is refused (F10) and refreshed. The planner desk queues every driver's request and approves any of them without switching. Expiry applies to parked drivers too.

### 10.4 One board model, two sources

```mermaid
flowchart LR
  subgraph Sources
    L["board-live.ts<br/>operational DB"]
    X["board-sandbox.ts<br/>visitor's Demo studio session"]
  end
  L --> B["buildBoard(inputs)<br/>(pure, features/operations/board.ts)"]
  X --> B
  B --> P1["Dock planner<br/>any day"]
  B --> P2["Shipments<br/>stage · ETA · plan · risk"]
  B --> P3["Yard & docks<br/>now · free/busy/blocked · next"]
```

- **Live** (staff default): real WhatsApp conversations and planner decisions.
- **My simulation** (default for a visitor who has used Demo studio): every simulated message, hold and approval appears on the planner, shipments and yard boards exactly as real ones would. A switch in each board's header toggles the source.
- **Risk** per truck: *Will miss slot* (ETA after the slot start), *Tight* (arrives in time but the confidence buffer runs past the start), *No slot*, *Awaiting decision*, *On time*.

### 10.5 End-to-end verification (29 Nov 2026)

Run against the local app on the dev database (AI interpreter on where available; WhatsApp sending disabled).

**Simulator, every scenario through the real demo API (22 checks, all passed)**

| Scenario | Checked outcome |
|---|---|
| Delay to approval | 2 options → held → approved, booking moved to D2 |
| Hindi / Hinglish | options returned; reply in Devanagari; Hinglish bound to SHP1006 |
| Explore without booking | 3 options, no hold, empty planner queue |
| Uncertain arrival | clarification asked + UNCERTAIN_ETA case |
| Which shipment? | asks SHP1004 / SHP1020, then binds the choice |
| Reefer: no safe slot | NO_FEASIBLE_SLOT case with tomorrow D5 08:00 → offered → accepted → booked 5 Aug |
| Heavy load | only D6 offered |
| An option gets taken | old option refused, refreshed list excludes it |
| Breakdown before approval | approval refused (CONFLICT), old booking kept |
| Reject · Expire | REJECTED / EXPIRED, queue cleared |
| Cancelled shipment | no options, accurate reply |
| Human takeover | case opened; assistant silent while coordinator replies; resume |
| Two trucks, same time | first hold wins; second driver refused and refreshed; both approved from one queue (browser) |
| Rebook to tomorrow | offer → accept → visible on tomorrow's planner (browser) |
| Switch driver | two-shipment driver asked which trip |

**Boards (browser):** planner, shipments and yard switch automatically to *My simulation*; rebooked trucks marked "updated"; tomorrow's planner shows the next-day booking; mobile layouts checked.

**Staff, live data (signed in as the Jaipur planner):**

1. A reefer driver's message through the real conversation pipeline opened a case with "Earliest safe slot tomorrow: D5 08:00–09:00".
2. **Propose to driver** put an *Offered* block on tomorrow's live planner.
3. The driver's YES created a CONFIRMED appointment for 5 Aug 08:00.
4. Arjun's held request was approved on the Approvals page and appeared on today's planner as *Confirmed, updated*.
5. Gate-in recorded on the Yard page moved the truck from *Arriving* to *Waiting*.

**Bugs found by this pass and fixed (with regression tests):**

- Future slots could not be created: the supplied `appointment_slots.created_at` has no default.
- A fresh database had no slot templates: migrations run before the seed import; templates are now also derived at import and at read time.
- **Driver ETAs could be ignored:** some supplied ETA rows are stamped later than the demo clock, and the latest-ETA view sorts by that stamp. A new driver report is now always stamped after existing rows.
- The Exceptions "Propose" success message was lost: the return link put the query after a `#` anchor.
- **Needless AI questions (found on production):** the free model asked "Is 11:10 AM or PM?" for a truck already on the road. When the strict parser reads an unambiguous HH:MM arrival, the model's clarification is now dropped.

**Production (29 Nov, after migration 005 and deploy, live AI model answering):** health OK at migration 005. *Two trucks, same time*: the first hold wins, the second pick is refused and refreshed, and both are approved from one queue; the planner shows the simulation. *Rebook to tomorrow*: D5 08:00 offered, accepted, and shown on tomorrow's planner.
