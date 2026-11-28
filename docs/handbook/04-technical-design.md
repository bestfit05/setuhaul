# 04 · Technical design and implementation guide

## 1. System context and trust boundaries

```mermaid
flowchart LR
  subgraph Untrusted
    WA["Driver on WhatsApp"]
    TXT["Driver text (prompt-injection surface)"]
  end
  subgraph Meta["Meta WhatsApp Cloud API"]
  end
  subgraph Vercel["Next.js app on Vercel (one project)"]
    WH["/api/whatsapp/webhook<br/>signature check, persist, 200"]
    CONV["channels/conversation<br/>identity · dedupe · takeover · language"]
    AG["agent/run (Anthropic SDK)<br/>bounded tool loop"]
    FB["agent/fallback<br/>guided bilingual flow"]
    TOOLS["agent/tools<br/>zod-validated, driver-scoped"]
    DOM["domain/*<br/>feasibility · booking · escalation · outbox"]
    WK["jobs/worker<br/>inbox · outbox · expiry"]
    UI["Staff web UI + server actions<br/>better-auth, role and facility scope"]
  end
  DB[("PostgreSQL (Neon / local)<br/>system of record + constraints")]
  LLM["Claude (Anthropic API or AI Gateway)"]
  WA --> Meta --> WH --> DB
  WK --> CONV --> AG --> LLM
  CONV --> FB
  AG --> TOOLS --> DOM --> DB
  FB --> TOOLS
  UI --> DOM
  WK --> Meta
```

**Trust boundaries:**

- Every Meta POST is authenticated by HMAC (`X-Hub-Signature-256` over the raw body, checked in constant time).
- Driver identity comes only from an enrolled `channel_identities` row matched on `wa_id`.
- Driver text is fenced as untrusted in the prompt. Tools enforce ownership no matter what the model asks.
- Staff routes and every server action re-check the session, role and facility on the server.
- Secrets live only in server environment variables, and the UI shows masked status.

## 2. Modules

| Module | Responsibility |
|---|---|
| `src/lib/db.ts` | Connection pool, `withTx`, per-dock advisory locks (`lockDocks`), IDs |
| `src/lib/auth.ts`, `staff.ts`, `staff-admin.ts` | better-auth (email and password, no public sign-up), staff role and facility guards, user provisioning |
| `src/domain/clock.ts` | Demo clock (frozen or running, stored in `app_settings`), IST helpers, time parsing |
| `src/domain/feasibility.ts` | Rules F1–F11, candidate generation, ranking, re-check |
| `src/domain/booking.ts` | Request / approve / reject / propose / accept / withdraw / cancel / expire / status |
| `src/domain/escalation.ts` | Case creation with full context, deduplicated per thread and reason |
| `src/domain/outbox.ts`, `i18n.ts` | Transactional message enqueue, factual EN/HI/Hinglish templates |
| `src/agent/*` | System prompt (versioned), tool contracts, model gate and caps, loop, guided fallback |
| `src/channels/*` | WhatsApp parsing and sending, channel-independent message handling |
| `src/jobs/worker.ts` | Leased inbox and outbox processing, status reconciliation, resend, `tick()` |
| `src/app/(staff)/*` | Dashboard, approvals, timeline, shipments, yard, inbox, exceptions, audit, admin, simulator |

## 3. Data model

### 3.1 Source to target (migration 001)

All 18 supplied tables and 4 views are ported with the same IDs, foreign keys, CHECK lists and both partial unique indexes. Deliberate type changes:

| SQLite | PostgreSQL | Columns |
|---|---|---|
| ISO-8601 TEXT with +05:30 | `TIMESTAMPTZ` | every `*_ts`, `created_at`, `updated_at`, `booked_at`… |
| `INTEGER 0/1` | `BOOLEAN` | `active_flag`, `is_current`, `is_duplicate`, `temperature_control_required`… |
| TEXT `HH:MM` | `TIME` | `facilities.open_time/close_time` |
| TEXT date | `DATE` | `facility_rules.effective_from/to` |

The import runs in foreign-key order. Self-references (`replaced_appointment_id`, `reply_to_message_id`) are inserted as NULL first and patched afterwards. Counts are validated after import.

### 3.2 New tables (migrations 002, 003)

```mermaid
erDiagram
  shipments ||--o{ booking_requests : "requests"
  booking_requests ||--o| reservations : "holds"
  appointments ||--o| reservations : "occupies"
  docks ||--o{ reservations : "time on"
  drivers ||--o{ channel_identities : "enrolled as"
  chat_threads ||--|| conversation_state : "state"
  chat_threads ||--o{ interpretations : "facts"
  chat_threads ||--o{ outbound_messages : "outbox"
  chat_threads ||--o{ escalation_cases : "cases"
  staff_roles ||--o{ staff_facility_scopes : "scope"
  reservations { text reservation_id PK text dock_id FK tstzrange during text kind text status timestamptz expires_at bool legacy_interval }
  booking_requests { text request_id PK text request_type text status text slot_id timestamptz service_start timestamptz service_end timestamptz expires_at text idempotency_key }
  conversation_state { text thread_id PK text mode text preferred_language jsonb agent_messages jsonb shown_options timestamptz last_eta_source_ts }
  inbound_events { text event_id PK text event_kind jsonb payload text status timestamptz locked_until int attempts }
  outbound_messages { text outbound_id PK text channel text status int attempts timestamptz next_attempt_at text provider_message_id }
```

Other new tables: `app_settings`, `interpretations`, `escalation_cases`, `usage_counters`, `audit_events`, `schema_migrations`, plus the better-auth tables (`user`, `session`, `account`, `verification`).

**Key constraints added:**

- `reservations.ex_no_overlapping_active_dock_time`: `EXCLUDE USING gist (dock_id WITH =, during WITH &&) WHERE (status='ACTIVE')`.
- `ux_open_request_per_shipment`: at most one open request per shipment.
- `booking_requests.idempotency_key UNIQUE`.
- `channel_identities UNIQUE(channel, external_id)`.
- `ux_chat_messages_external_id`: provider message IDs are stored once.

## 4. Agent

- **Runtime:** a hand-written bounded loop over the official Anthropic TypeScript SDK (`@anthropic-ai/sdk` 1.14). Up to 10 steps, a 45 s timeout per call on OpenRouter (25 s otherwise), 1 retry. Adaptive thinking and effort `low` are sent only to Claude models.
- **Model and provider:**
  - **OpenRouter** (verified live): base URL `https://openrouter.ai/api`, key sent as a Bearer token, default model `nvidia/nemotron-3-ultra-550b-a55b:free`. Cost is read from `usage.cost`.
  - **Anthropic direct:** `claude-opus-5-5`, with server-side refusal fallback (`fallbacks: "default"`).
  - **Vercel AI Gateway:** `anthropic/claude-opus-5.5`. Needs a card on file.
- **Code-enforced guardrails** (because model output varies between runs):
  - identical tool calls in one turn are refused;
  - at most 2 ETA recordings per turn;
  - "no feasible slot" always creates the escalation case;
  - markdown is stripped for WhatsApp;
  - factual booking lines are appended verbatim;
  - the fallback gets its own repeat guard.
- **Instructions:** `src/agent/prompt.ts`, versioned as `AGENT_PROMPT_VERSION`. Authority rules, language rules, clarification policy and escalation triggers. Volatile context (demo time, language) goes in the user turn so the system prompt stays cacheable.
- **Memory:** `conversation_state.agent_messages` (append-only JSON transcript), `shown_options` (the exact options presented, for "the second one"), and `preferred_language`.
- **Gate:** `modelGate()` blocks the model when there is no credential, when zero-cost mode is on without `MODEL_COST_ACKNOWLEDGED=true`, when the daily cap (150 calls) is reached, when this month's spend plus $0.30 headroom would reach the monthly budget (default $4.50), or when `AGENT_DISABLED` is set. The guided fallback then answers, and its provenance is recorded.
- **Factual messages:** when a tool returns `driver_message` (request created, escalation), the text is appended verbatim if the model's reply leaves it out.

### 4.1 Tool contracts

Every tool validates its input with zod, is bound to the conversation's enrolled driver (`FORBIDDEN` for any other shipment), and writes an `audit_events` row (`TOOL:<name>`).

| Tool | Input | Output | Effects | Idempotency / approval |
|---|---|---|---|---|
| `getDriverOperationalContext` | — | driver, active shipments (appointment, ETA, at-facility), open request | read | — |
| `getShipmentContext` | `shipment_id` | driver-safe shipment view | read | — |
| `setLanguagePreference` | `language` ∈ en/hi/hinglish | ok | `conversation_state` | — |
| `recordValidatedEtaUpdate` | shipment, `eta`, range end, confidence, `duration_kind`, reason, earliest, latest finish, note | RECORDED / STALE_MESSAGE_IGNORED / SHIPMENT_CLOSED | `interpretations`, `eta_updates`, `driver_exceptions` (dedupe key), ordering guard | logical duplicates update rather than insert |
| `findFeasibleSlotOptions` | shipment, earliest, latest finish | up to 3 options labelled A–C, why others failed | persists `shown_options` | read-only for capacity |
| `requestReplacementHold` | shipment, `option_label`, `consent_quote` | PENDING_APPROVAL + `driver_message` / OPTIONS_STALE_REFRESHED / OPTION_NO_LONGER_AVAILABLE / CONFLICT | `booking_requests`, `reservations` | key = thread + source message + slot. Planner approval required |
| `getBookingRequestStatus` | shipment | current appointment, latest request | read | — |
| `withdrawPendingRequest` | shipment | WITHDRAWN / NOTHING_PENDING | releases reservation | — |
| `respondToPlannerProposal` | shipment, `accept` | APPROVED / CONFLICT / WITHDRAWN | commit or release | the planner already approved |
| `requestCancellation` | shipment, reason | PENDING_APPROVAL | CANCEL request | planner approval required |
| `createPlannerEscalation` | shipment?, `reason_code`, summary | ESCALATED + `driver_message` | `escalation_cases`, thread ESCALATED | deduplicated per thread and reason |

Planner-only operations (`approveRequest`, `rejectRequest`, `proposeAlternative`, `approveCancellation`) are **not** model tools. They are called only from authenticated server actions.

**Error codes:** `UNKNOWN_TOOL`, `INVALID_INPUT`, `FORBIDDEN`, `NOT_FOUND`, `SHIPMENT_CLOSED`, `OPTION_NOT_SHOWN`, plus the domain statuses listed above.

## 5. State machines

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: driver selects (hold + request)
  [*] --> PROPOSED_TO_DRIVER: planner proposes
  PENDING_APPROVAL --> APPROVED: planner approves & revalidation ok
  PENDING_APPROVAL --> CONFLICT: revalidation fails
  PENDING_APPROVAL --> REJECTED: planner rejects (reason)
  PENDING_APPROVAL --> EXPIRED: TTL (real clock)
  PENDING_APPROVAL --> WITHDRAWN: driver withdraws / newer selection
  PROPOSED_TO_DRIVER --> APPROVED: driver YES & revalidation ok
  PROPOSED_TO_DRIVER --> WITHDRAWN: driver NO
  PROPOSED_TO_DRIVER --> EXPIRED
  PROPOSED_TO_DRIVER --> CONFLICT
```

- **Reservation:** `ACTIVE (REQUEST)` → `ACTIVE (BOOKING)` on approval, or → `RELEASED` / `EXPIRED`.
- **Appointment on approval:** old `CONFIRMED` → `CANCELLED` and `is_current=false`. New `CONFIRMED` and `is_current=true`, with `replaced_appointment_id` pointing at the old one.
- **Conversation:** `AGENT` ⇄ `HUMAN` (takeover / resume).
- **Escalation:** `OPEN → IN_PROGRESS → RESOLVED`.
- **Outbox:** `PENDING → SENDING (lease) → SENT → DELIVERED → READ`. Or `FAILED` (retryable, with backoff), `BLOCKED` (policy), `UNCERTAIN` (unknown outcome, no auto-resend).
- **Inbox:** `RECEIVED → PROCESSING (lease) → DONE | FAILED (backoff) | IGNORED`.

## 6. Integrity, transactions and concurrency

**Invariants:**

- **I1:** at most one active appointment per slot (seed index).
- **I2:** at most one current active appointment per shipment (seed index).
- **I3:** no two active reservations overlap on one dock (exclusion constraint).
- **I4:** at most one open request per shipment.

**Strategy, applied to every mutation:**

1. `BEGIN`.
2. `pg_advisory_xact_lock(hashtext('dock:'||id))` for each affected dock, in sorted order (no deadlocks).
3. Expire overdue requests on those docks.
4. Re-run feasibility inside the transaction.
5. Write.
6. `COMMIT`.

The advisory lock serialises read-check-write across connections and serverless instances. The exclusion and unique constraints are the last backstop: if they fire (`23P01` / `23505`), the result maps to `CONFLICT` with fresh alternatives. Decisions also take `SELECT … FOR UPDATE` on the request row, so approval, expiry and withdrawal can't both win.

**Multi-slot unloads:** a 75-minute job reserves `[start, start+75m)` and requires every covered 60-minute slot to be OPEN and contiguous. It can never fit inside one 60-minute interval.

**Expired holds never block:** reads ignore `REQUEST` reservations with `expires_at <= now()`, and writers expire them under the dock lock before inserting. No cleanup job is needed for correctness.

## 7. Clocks

| Clock | Controls |
|---|---|
| **Demo clock** (`app_settings.demo_clock`, frozen at 2026-08-04 09:40 IST by default) | ETAs, slot "in the past", earliest start, operating hours, timeline "now" line, `eta_updates.created_at` |
| **Real clock** (database `now()`) | Request and proposal expiry, option staleness (10 min), auth sessions, the WhatsApp 24h service window, retry backoff, leases, usage periods, audit timestamps |

Tests cover expiry with real timestamps, including the approval-vs-expiry race.

## 8. Event processing and crash recovery

| Step | If the process dies here | Recovery |
|---|---|---|
| Webhook receives the POST | Nothing persisted, so a 5xx goes back and Meta retries | Meta redelivers |
| `INSERT inbound_events … ON CONFLICT DO NOTHING` | Committed. 200 not yet sent, so Meta retries | Duplicate is ignored by primary key |
| Worker claims (lease 2 min) | Lease expires | The next tick reclaims it (`locked_until < now()`) |
| `handleInbound` stores the message | Unique provider ID | A reprocess sees DUPLICATE. No second reply |
| Tool commits a business change plus outbox row | Atomic | — |
| Dispatch claims an outbox row | Lease expires | Reclaimed. A network timeout becomes UNCERTAIN (not re-sent automatically) |
| Status webhook | Out of order | A status is applied only if it's newer or higher-ranked, and never downgrades |

**Wakeups:**

- `after()` on every webhook, simulator message and staff page load or action.
- `/api/jobs/tick`, called by Vercel Cron daily (the Hobby-plan limit) with `CRON_SECRET`.
- The admin **Run background jobs now** button.

Correctness never depends on the cron schedule.

## 9. API surface

| Route | Auth | Purpose |
|---|---|---|
| `GET/POST /api/whatsapp/webhook` | Meta verify token / HMAC signature | Verification handshake. Event ingestion |
| `GET /api/health` | public | DB and migration status, agent active or reason, WhatsApp configured flags. No secrets |
| `GET /api/jobs/tick` | `Bearer CRON_SECRET` | Expire, inbox and outbox |
| `GET /api/export` | admin session | JSON export of operational tables |
| `/api/auth/*` | better-auth | Sign-in and sign-out |
| Server actions (`src/app/actions.ts`) | staff session, role and facility | Approve, reject, propose, check-in, dock events, takeover, resume, reply, resend, cases, staff, enrollment, settings, demo clock, simulator |

Actions redirect back with `?ok=` or `?error=`, and the pages show these as status banners. Correlation IDs flow from the webhook (`x-request-id` or a generated UUID) into `inbound_events`, `outbound_messages` and `audit_events`.

## 10. Security and privacy

- Passwords are hashed by better-auth, with 10-character minimum. Sessions last 12 hours.
- All SQL is parameterised. Tool inputs are validated with zod. There is no arbitrary-SQL tool.
- Phone numbers appear masked (`••••1234`) in the UI and in escalations about unknown senders.
- **Retention:** the default is to keep operational records. A recommended purge of `inbound_events.payload` older than 90 days is documented as a runbook task, but no scheduled purge is implemented yet.
- **Prompt injection:** tested. A message that tells the bot to "book SHP1015" produces only FORBIDDEN tool results and no request.

## 11. Trade-offs and known limitations

- **Chat booking is first committed, first served.** The priority policy orders the planner queue, but it doesn't pre-empt a lower-priority request that was held first.
- **Seed bookings occupy their slot window (`legacy_interval`), not their true unload time.** The audit lists the four affected bookings.
- **The guided fallback is deliberately narrow:** numbered menus and explicit HH:MM times. Free-form understanding needs the model.
- **The facility-wide optimiser was not ported** from the Python prototype.
- **Automated accessibility testing and browser end-to-end tests are not included.** Verification was manual, through the in-app browser.
