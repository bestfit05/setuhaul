# 02 · Implementation

| | |
|---|---|
| **Version** | 3.0 · 29 Nov 2026 |
| **Live** | https://setuhaul-ops.vercel.app |
| **Code** | `web/` (code map: [`web/src/README.md`](../web/src/README.md)) |
| **Companion** | [01 BRD](01-BRD-problem-discovery-and-solution.md): problem, requirements, solution |

---

## 1. User flow at data level

Happy path: driver reports a delay → planner approves → driver is confirmed. Each write group is one database transaction.

| # | Step | Code | Reads | Writes |
|---|---|---|---|---|
| 1 | Message arrives | Webhook (Meta or Twilio, signature checked) | — | `inbound_events` (provider id = dedupe key); returns 200 at once |
| 2 | Identify driver | Worker | `channel_identities`, `chat_threads`, `conversation_state` | `chat_messages` (driver text) |
| 3 | Understand | AI agent | `getDriverOperationalContext`: shipments, appointment, rules | — |
| 4 | Record ETA | Tool `recordValidatedEtaUpdate` | `shipments` | `interpretations`, `eta_updates`, `driver_exceptions`, `shipments.latest_eta_ts` |
| 5 | Find options | Tool → engine | docks, slots, appointments, active `reservations`, outages, check-ins, rules | `conversation_state.shown_options` |
| 6 | Reply | Worker | — | `outbound_messages` (outbox) + `chat_messages` |
| 7 | Driver picks | Tool `requestReplacementHold` | shown option; engine re-check under a dock lock | `booking_requests` (PENDING_APPROVAL, expires +30 min) + `reservations` (REQUEST, exact unload interval) |
| 8 | Planner approves | Server action → `domain/booking.ts` | request `FOR UPDATE`; engine re-check | old appointment → CANCELLED and its reservation released; new `appointments` (CONFIRMED); reservation → BOOKING; request → APPROVED; `outbound_messages`; `audit_events` |
| 9 | Notify | Worker | due `outbound_messages` | SENT → DELIVERED → READ (newer status only); retries with backoff |

| Other path | Data change |
|---|---|
| No safe option today | `escalation_cases` (NO_FEASIBLE_SLOT, with constraints, reasons and tomorrow's first safe slot) + a driver message |
| Reject / expire / conflict at approval | Request → REJECTED / EXPIRED / CONFLICT; reservation released; old appointment untouched |
| Planner proposes (incl. tomorrow) | Request → PROPOSED_TO_DRIVER (held 30 min); driver YES → same commit path as approval |
| Coordinator takeover | `conversation_state.mode = HUMAN`; no agent replies |
| Send fails | `outbound_messages` FAILED + a NOTIFICATION_FAILED case; booking unchanged |

---

## 2. High-level design

```mermaid
flowchart LR
  Driver(["Driver · WhatsApp"]) <--> WA["Meta / Twilio"]
  WA -- signed webhook --> API
  Staff(["Planner · Coordinator · Admin"]) <--> UI
  Visitor(["Visitor · Demo studio"]) <--> UI
  subgraph App["Next.js on Vercel (sin1)"]
    API["API routes<br/>webhooks · jobs · demo · health"]
    UI["Staff web app<br/>server components + actions"]
    WK["Worker<br/>inbox · outbox · expiry · calendar"]
    AG["AI agent + guided fallback"]
    DOM["Domain<br/>booking · escalation · outbox · audit"]
    ENG["Rule engine<br/>pure, no I/O"]
  end
  DB[("Neon PostgreSQL<br/>system of record")]
  AI["OpenRouter / Anthropic"]
  API --> DB
  WK --> AG
  AG <--> AI
  AG -- 11 tools only --> DOM
  UI --> DOM
  DOM --> ENG
  DOM <--> DB
  WK <--> DB
  WK -- send --> WA
```

**Dependency rule:** entry → conversation → domain → engine, pointing down only. The engine makes no writes and has no network access. The AI reaches capacity only through domain functions that lock, re-check and audit.

| | Operational path | Demo studio path |
|---|---|---|
| Identity | Enrolled phone; staff login with role and facility | Anonymous cookie → private sandbox |
| State | Operational tables | `demo_sessions` (JSONB copy of the snapshot; one warehouse, one conversation per driver) |
| AI | Tool-calling agent (≤ 10 steps) | One structured interpretation per message, reconciled with a strict parser |
| Engine | Same | Same |
| Side effects | Bookings, outbox, WhatsApp | None outside the sandbox |

**Boards.** Dock planner, Shipments and Yard are all drawn by one pure function, `buildBoard()` (`features/operations/board.ts`). It is fed either by `board-live.ts` (the database) or by `board-sandbox.ts` (the visitor's Demo studio session), so the two sources can never disagree. Each truck carries a risk label:

- **Will miss:** ETA is after the slot start.
- **Tight:** ETA plus the confidence buffer runs past the start.
- **No slot:** no booking.
- **Awaiting decision:** a request is pending.
- **On time:** everything fits.

---

## 3. Tech stack

| Layer | Choice | Why |
|---|---|---|
| App | Next.js 16 (App Router, server actions), React 19, TypeScript strict, Tailwind 4 | One deployable for UI, APIs and webhooks |
| AI | Official Anthropic SDK, strict tool schemas (zod); OpenRouter free model by default, Claude Haiku / Sonnet / Opus 5.5 supported | $0 demo; paid model for production |
| Database | PostgreSQL 17 (Neon in production) + btree_gist; node-postgres | Transactions, exclusion constraints, advisory locks, JSONB |
| Auth | better-auth (no self sign-up); roles and facility scopes in our tables | Server-checked on every page and action |
| Messaging | Meta WhatsApp Cloud API or Twilio, set by `WHATSAPP_TRANSPORT` | Two transports, one interface |
| Hosting | Vercel (sin1) + Vercel Cron | Close to India, zero ops |
| Quality | vitest on an isolated database (143 tests), ESLint, Prettier | Real concurrency tests |

---

## 4. AI integration

The model acts **only through tools**. It never sees SQL or books anything directly, and its free text is never used as a booking fact: confirmations come from templates built from validated fields.

| Tool | Writes |
|---|---|
| `getDriverOperationalContext`, `getShipmentContext`, `getBookingRequestStatus` | — |
| `setLanguagePreference` | `conversation_state` |
| `recordValidatedEtaUpdate` (ETA, range, confidence, repair vs arrival, deadline) | `interpretations`, `eta_updates`, `driver_exceptions` |
| `findFeasibleSlotOptions` (runs the engine; escalates automatically if nothing fits) | `conversation_state` (+ `escalation_cases`) |
| `requestReplacementHold` (shown options only, re-checked) | `booking_requests`, `reservations` |
| `withdrawPendingRequest`, `respondToPlannerProposal`, `requestCancellation` | request state |
| `createPlannerEscalation` | `escalation_cases` |

| Guardrail | Implementation |
|---|---|
| Bounded loop | ≤ 10 tool steps, 4,000 output tokens per step, 25 s timeout (45 s on the free model), 1 retry |
| Ownership | Every tool checks that the shipment belongs to the enrolled driver, else FORBIDDEN |
| Injection | Driver text fenced as untrusted; versioned prompt |
| Repeat guards | Repeat-call guard; ≤ 2 ETA records per turn; markdown stripped for WhatsApp |
| Fallback | No model, over budget or failing → a deterministic guided flow (`agent/fallback.ts`) with the same tools and languages |
| Demo reconciliation | The strict parser runs first; an unambiguous time, option letter or emergency beats a contradicting model answer, and needless AM/PM questions are dropped |
| Cost gate | `modelGate()` before every call: credential, zero-cost acknowledgement, 150 calls a day, $4.50 a month with $0.30 headroom; spend recorded in `usage_counters` |

Costing: [BRD §8](01-BRD-problem-discovery-and-solution.md#8-ai-costing).

---

## 5. Core engine

```mermaid
flowchart LR
  IN["shipment · ETA + confidence<br/>driver earliest / deadline · clock"] --> TP["earliest start =<br/>max(now, ETA + buffer, earliest)"]
  TP --> DT["dock types<br/>reefer → D5 · >25 t → D6"]
  DT --> CG["candidates at each slot boundary,<br/>spanning slots for the full unload"]
  CG --> RC["F1–F11<br/>first failing rule recorded"]
  RC --> RK["rank: earliest · fewer slots ·<br/>dock code · slot id"]
  RK --> OUT["top 3 + reasons<br/>+ rejection counts"]
```

| Code | A candidate fails when… |
|---|---|
| F1 | the dock is at another facility |
| F2 | the dock type doesn't accept the load |
| F3 | the load is heavier than the dock allows |
| F4 | the dock or slot is closed |
| F5 | a breakdown, maintenance or block overlaps |
| F6 | it starts before ETA + buffer (30 / 45 / 60 min) |
| F7 | the unload would end after the driver's deadline |
| F8 | there aren't enough consecutive free slots for the full unload |
| F9 | it is outside operating hours (last start 21:00) |
| F10 | another booking or unexpired hold overlaps |
| F11 | a truck is still unloading there |

The engine is pure TypeScript (`engine/`): the same inputs always give the same answer. AI only touches it before (turning text into inputs) and after (explaining the result).

**Commit-time safety (`domain/booking.ts`):**

1. Take advisory locks on every dock involved, in sorted order (no deadlocks).
2. Re-run the engine for that exact option inside the transaction.
3. Insert the reservation. The exclusion constraint rejects any overlap, even if steps 1–2 had a bug.

Approval repeats steps 1–3, then swaps the appointment and queues the message in the same transaction.

**Multi-day calendar.** Each dock has a daily pattern (`dock_slot_templates`), derived from the snapshot day. `ensureSlotCalendar()` creates a day's slots when staff open it, when a next-day proposal needs it, and from the daily job (kept 14 days ahead). It is idempotent: slot ids are deterministic (`SLT-<dock>-YYYYMMDD-HHMM`) with a unique index on (dock, start), and existing days are never altered. Driver chat offers same-day slots only (`notAfter`). When today is full, `findNextDayOption()` puts tomorrow's first safe slot on the coordinator's case.

---

## 6. Database design

### 6.1 Conformance with the supplied package

Migration `001_seed_schema.sql` is a PostgreSQL port of `SetuHaul_Data_Package/setuhaul_schema_and_seed.sql`.

**Verified on 29 Nov 2026:**

- the same 18 tables and 4 views;
- identical column names in every table;
- the package's CHECK codes for statuses, dock types and priorities;
- row counts after import that equal the source in all 18 tables (checked by `npm run db:seed`).

Nothing in the supplied tables is altered. Application data lives in added tables (002–005).

| Supplied (001) | carriers, drivers, vehicle_types, vehicles, facilities, docks, facility_contacts, facility_rules, shipments, eta_updates, appointment_slots, appointments, dock_status_events, facility_checkins, chat_threads, chat_messages, driver_exceptions, operational_messages + views v_latest_eta, v_slot_availability, v_current_facility_queue, v_inbound_operational_state |
|---|---|

### 6.2 Added tables

| Table | Purpose |
|---|---|
| `booking_requests` | Lifecycle of every requested change (hold → decision), with expiry, decision reason and idempotency key |
| `reservations` | Capacity on the timeline: `during` (tstzrange), kind REQUEST/BOOKING; target of the exclusion constraint |
| `escalation_cases` | Coordinator queue: reason, JSONB context (incl. tomorrow's slot), urgency, owner, resolution |
| `interpretations` | What the AI understood: intent, language, ETA, range, confidence, repair vs arrival, deadline, missing fields |
| `conversation_state` | Per-thread mode (AGENT/HUMAN), language, agent history, shown options, ETA ordering guard |
| `channel_identities` | Enrolled WhatsApp numbers → driver, with consent |
| `inbound_events`, `outbound_messages` | Durable deduplicated inbox; transactional outbox with delivery tracking |
| `audit_events`, `usage_counters` | Append-only activity log; AI calls, tokens, cost, sends |
| `staff_roles`, `staff_facility_scopes`, `app_settings` | Authorisation; policy, cost controls, demo clock |
| `demo_sessions` | Isolated public sandboxes (expire after 2 h) |
| `dock_slot_templates` | Each dock's daily pattern, for opening any future day |

### 6.3 Integrity

| Constraint | Guarantees |
|---|---|
| `ex_no_overlapping_active_dock_time`: `EXCLUDE USING gist (dock_id WITH =, during WITH &&) WHERE status='ACTIVE'` | No two active reservations overlap on a door |
| `ux_open_request_per_shipment` | One open request per shipment |
| `ux_active_appointment_per_slot` (supplied) + one current appointment per shipment | No double slot; one current booking |
| Unique provider ids on `inbound_events`, `chat_messages` | Retries are no-ops |
| CHECK on every status | No invalid states |

**Expiry without cron:** every capacity read filters `expires_at > now()`, so an expired hold frees capacity immediately. The worker marks it EXPIRED later, for the record.

### 6.4 Data sets

| Data | Command | Content |
|---|---|---|
| Supplied snapshot | `npm run db:seed` | 4 Aug 2026 exactly as supplied (plus legacy reservations over each active booking's slot window) |
| Extra demo plan (optional) | `npm run db:seed:extra` | 26 more shipments on 5–6 Aug: 11 at Jaipur and 2 at Gurugram per day, covering standard, reefer and heavy loads and every priority. It reuses the snapshot's carriers, drivers and vehicles, with one load per driver per day. Every booking passes the rules, leaves the gate buffer before its slot, and has a true-interval reservation. Ids start at SHP2501. Tested in `tests/seed-extra.test.ts`. |

---

## 7. Reliability and security

| Concern | Design |
|---|---|
| Webhook timeouts | Persist, return 200, process in the worker (`after()` + cron) |
| Duplicates, retries, out-of-order statuses | Unique provider ids; newer status only |
| Worker crash | Leased rows (`locked_until`), backoff, FAILED after 5 attempts |
| Webhook authenticity | Meta HMAC-SHA256 / Twilio signature, else 403 |
| Identity and access | Enrolled numbers only (ids typed in chat are ignored); staff role and facility checked server-side |
| Secrets | Server environment variables only; masked in the admin UI; `.env*` never committed |
| Audit | Every state change writes `audit_events` in the same transaction |

---

## 8. Deployment

| Environment | Database |
|---|---|
| Local | PostgreSQL 17 `setuhaul_dev` (`npm run dev`) |
| Test | `setuhaul_test`, reset per test file; the test setup refuses any other database |
| Production | Neon `setuhaul-db` (sin1), Vercel (sin1), daily cron `/api/jobs/tick` |

Release:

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

Health reports the database, latest migration, agent and WhatsApp readiness, never secrets. Rollback means promoting the previous deployment (migrations are additive). Configuration names and the full runbook: [A3](appendix/A3-runbook.md).

---

## 9. Testing and verification

| Suite | Proves |
|---|---|
| `feasibility`, `engine*` | F1–F11, ranking, multi-slot unloads |
| `booking` | Hold, approve, reject, expire, withdraw, propose, cancel, conflict after an outage |
| `concurrency` | 10 parallel requests × 50 rounds → 1 winner, 0 overlaps; approval vs expiry and vs withdrawal |
| `conversation` | Languages, which-shipment, "the second one", injection, takeover, duplicates, ETA ordering |
| `notifications`, `twilio`, `budget` | Outbox, resend, signatures, cost gate |
| `demo-*`, `operations-board`, `slot-calendar`, `seed-extra` | Multi-driver sandbox, boards, calendar, extra data |
| `npm run eval:agent` | 9 real-model cases in EN/HI/Hinglish (9/9 on two runs) |

**Result:** 143 tests pass; ESLint and Prettier clean.

**End-to-end pass (29 Nov):**

- every simulator scenario through the demo API (22 checks);
- every board in the browser;
- staff flows on live data: next-day case → propose → driver YES → tomorrow's planner; approval; gate-in;
- on production, *Two trucks, same time* and *Rebook to tomorrow*.

It found five bugs, each fixed with a regression test:

- future slots couldn't be inserted (`created_at` had no default);
- a fresh database had no slot templates;
- driver ETAs were ignored when a seed ETA was stamped later;
- a lost success message;
- a needless AM/PM question from the free model.

Details: [A4](appendix/A4-verification-and-readout.md).
