# 04 · Implementation: high-level design

This document explains **how** SetuHaul is built, with diagrams first and detail second. For the line-by-line reference, see [A2 Technical reference](appendix/A2-technical-reference.md). For a guided tour of the code, see [`web/src/README.md`](../web/src/README.md).

## 1. System context

```mermaid
flowchart LR
  Driver(["🚚 Driver<br/>WhatsApp"]):::person
  Planner(["🧑‍💼 Planner / Coordinator / Admin<br/>Web browser"]):::person

  subgraph Providers["External providers"]
    WA["WhatsApp<br/>Meta Cloud API or Twilio"]
    LLM["AI model<br/>Anthropic SDK → OpenRouter"]
  end

  subgraph SetuHaul["SetuHaul (Next.js on Vercel, region sin1)"]
    APP["Web app + API routes"]
    WORKER["Background worker<br/>inbox · outbox · expiry"]
  end

  DB[("PostgreSQL (Neon)<br/>system of record")]

  Driver <--> WA
  WA -- "signed webhook" --> APP
  WORKER -- "send reply" --> WA
  Planner <--> APP
  APP <--> DB
  WORKER <--> DB
  WORKER -- "interpret message" --> LLM
  classDef person fill:#eef2ff,stroke:#315cfc,color:#0e1832
```

**Trust boundaries:** webhooks are signature-checked (HMAC); a driver is identified only by an enrolled phone number, never by IDs typed in a message; every staff action re-checks role and facility on the server; secrets live only in server environment variables.

## 2. Layered architecture

```mermaid
flowchart TB
  subgraph Edge["Entry points"]
    WH["/api/whatsapp/webhook<br/>/api/twilio/whatsapp"]
    UI["Staff pages + server actions<br/>(app/)"]
    DEMO["/api/demo<br/>Demo studio sandbox"]
  end
  subgraph Conversation["Conversation"]
    CONV["channels/conversation<br/>identity · dedupe · takeover · language"]
    AGENT["agent/run<br/>bounded tool loop (≤10 steps)"]
    FB["agent/fallback<br/>guided EN/HI/Hinglish flow"]
    TOOLS["agent/tools<br/>11 zod-validated, driver-scoped tools"]
  end
  subgraph Domain["Domain (business rules + transactions)"]
    BOOK["booking<br/>hold · approve · reject · expire"]
    ESC["escalation"]
    OUT["outbox"]
    AUD["audit"]
  end
  ENGINE["engine/ (pure)<br/>slot search + rules F1–F11"]
  DB[("PostgreSQL<br/>exclusion constraint · advisory locks")]

  WH --> CONV
  CONV --> AGENT --> TOOLS
  CONV --> FB --> TOOLS
  TOOLS --> BOOK & ESC
  UI --> BOOK & ESC
  DEMO --> ENGINE
  BOOK --> ENGINE
  BOOK & ESC & OUT & AUD --> DB
```

Dependencies point **down only**. The engine is pure (no network, no writes), which makes it fast to test and impossible for the AI to bypass.

## 3. The main flow: delay → safe options → approval → confirmation

```mermaid
sequenceDiagram
  autonumber
  actor D as Driver (WhatsApp)
  participant W as Webhook
  participant Q as Inbox + Worker
  participant A as AI agent
  participant T as Tools
  participant E as Rule engine
  participant DB as PostgreSQL
  actor P as Planner (web)

  D->>W: "Traffic hai, 11:30 tak pahunchunga"
  W->>DB: verify signature, store event (dedupe)
  W-->>D: 200 OK (fast acknowledgement)
  Q->>A: process message (enrolled driver, language)
  A->>T: recordValidatedEtaUpdate(11:30)
  A->>T: findFeasibleSlotOptions()
  T->>E: search with all 11 rules
  E-->>T: A. D2 12:00 · B. D4 12:00 (+ why others failed)
  A-->>Q: reply in Hinglish (via outbox)
  Q->>D: "A. D2 12:00–12:45 · B. D4 12:00–12:45"
  D->>Q: "A"
  A->>T: requestReplacementHold(A)
  T->>DB: lock dock · re-check · insert 30-min hold
  P->>DB: Approve (server action)
  DB->>DB: lock · re-check rules · swap appointment · queue message (one transaction)
  Q->>D: "Confirmed: D2 12:00–12:45"
```

If the engine finds **no** safe option, step 8 opens an escalation case with the full context instead, and the driver is told a coordinator will follow up.

## 4. Booking request lifecycle

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: driver picks a shown option<br/>(re-checked, 30-min hold)
  PENDING_APPROVAL --> APPROVED: planner approves<br/>(rules re-checked)
  PENDING_APPROVAL --> REJECTED: planner rejects (reason required)
  PENDING_APPROVAL --> EXPIRED: hold timed out
  PENDING_APPROVAL --> WITHDRAWN: driver withdraws
  PENDING_APPROVAL --> CONFLICT: outage / competing booking found at approval
  PENDING_APPROVAL --> PROPOSED_TO_DRIVER: planner suggests another slot
  PROPOSED_TO_DRIVER --> APPROVED: driver accepts
  PROPOSED_TO_DRIVER --> WITHDRAWN: driver declines
  APPROVED --> [*]
  REJECTED --> [*]
  EXPIRED --> [*]
  WITHDRAWN --> [*]
  CONFLICT --> [*]
```

The driver's **existing appointment is never cancelled until the replacement is approved**, so a failed request can never leave a truck with no slot.

## 5. How double-booking is made impossible

```mermaid
flowchart LR
  R1["Request 1"] --> L
  R2["Request 2"] --> L
  R10["… Request 10"] --> L
  L["pg_advisory_xact_lock per dock<br/>(always taken in sorted order → no deadlocks)"] --> C["Re-check rules inside<br/>the same transaction"]
  C --> X{"INSERT reservation"}
  X -- "no overlap" --> OK["✅ one winner: PENDING_APPROVAL"]
  X -- "overlap" --> NO["❌ CONFLICT<br/>(exclusion constraint on dock + time range)"]
```

Three layers protect capacity, and any one alone would catch a mistake:

1. **Advisory locks** serialise requests for the same dock.
2. **Re-validation** inside the transaction uses the latest data.
3. **A PostgreSQL exclusion constraint** (`ex_no_overlapping_active_dock_time`, btree_gist on `dock + time range` for active reservations) rejects any overlap even if the code were wrong.

Verified: 10 concurrent requests on separate connections, 50 rounds, exactly one winner each time. Approval racing expiry and approval racing withdrawal were also tested.

## 6. The rule engine (F1–F11)

| Code | Rule | Rejects a slot when… |
|---|---|---|
| F1 | Destination | the dock is at a different facility |
| F2 | Dock compatibility | the dock type doesn't accept the load (e.g. reefer needs D5, >25 t needs heavy dock D6) |
| F3 | Weight capacity | the load is heavier than the dock allows |
| F4 | Open resource | the dock or slot is closed |
| F5 | Dock outages | a breakdown, maintenance or manual block overlaps |
| F6 | Arrival readiness | it starts before the truck can be ready (ETA + buffer: 30 / 45 / 60 min for high / medium / low confidence) |
| F7 | Driver deadline | unloading would finish after the driver's latest time |
| F8 | Continuous unload time | the unload needs more consecutive free slots than exist |
| F9 | Operating hours | it is before opening, after the last allowed start (21:00) or past closing |
| F10 | Capacity commitments | another truck has already booked or requested it (unexpired holds count) |
| F11 | Physical occupancy | a truck is still physically unloading on that dock |

Options are ranked by a stable policy: earliest service, then fewer slots, then dock code, then slot ID. Every rejection carries its rule code, so the AI and the planner can explain *why* a time was refused.

## 7. The AI layer and its guardrails

| Guardrail | Implementation |
|---|---|
| Can only act through tools | 11 tools with zod schemas; every tool checks that the shipment belongs to the enrolled driver |
| Bounded | at most 10 tool steps per message, 25 s model timeout, one retry, repeat-call guard |
| Untrusted input | driver text is fenced in the prompt; "ignore your rules" attempts get `FORBIDDEN` from tools |
| Facts come from data | confirmations are generated from validated fields (`domain/i18n.ts`), not from model text |
| Always answers | if the model is unavailable, over budget or misbehaving, a deterministic guided flow (same tools) takes over |
| Cost-safe | daily call cap and monthly budget; the free OpenRouter model is used by default |

## 8. Reliable messaging

- **Inbox:** every webhook event is stored first (deduplicated by provider message ID), acknowledged, then processed by the worker. A slow model can never cause a webhook timeout.
- **Outbox:** a message to the driver is written *in the same transaction* as the booking change it announces. The worker sends it, retries with backoff, and tracks `SENT → DELIVERED → READ` (out-of-order statuses are ignored).
- **Failures don't undo bookings:** a failed confirmation opens a `NOTIFICATION_FAILED` case and can be resent without repeating the booking.

## 9. Data model (core)

```mermaid
erDiagram
  DRIVERS ||--o{ SHIPMENTS : drives
  FACILITIES ||--o{ DOCKS : has
  DOCKS ||--o{ APPOINTMENT_SLOTS : offers
  SHIPMENTS ||--o| APPOINTMENTS : "current booking"
  APPOINTMENT_SLOTS ||--o{ APPOINTMENTS : "booked in"
  SHIPMENTS ||--o{ BOOKING_REQUESTS : "change requests"
  BOOKING_REQUESTS ||--o{ RESERVATIONS : holds
  DOCKS ||--o{ RESERVATIONS : "time range (no overlap)"
  DOCKS ||--o{ DOCK_STATUS_EVENTS : outages
  DRIVERS ||--o{ CHANNEL_IDENTITIES : "enrolled numbers"
  CHAT_THREADS ||--o{ CHAT_MESSAGES : contains
  CHAT_THREADS ||--|| CONVERSATION_STATE : "mode, language, shown options"
  SHIPMENTS ||--o{ ESCALATION_CASES : "needs a person"
  CHAT_THREADS ||--o{ OUTBOUND_MESSAGES : "outbox"
```

The 18 supplied tables are imported unchanged (migration 001). Application tables are added in 002–004: `booking_requests`, `reservations`, `escalation_cases`, `inbound_events`, `outbound_messages`, `conversation_state`, `interpretations`, `channel_identities`, `staff_roles`, `audit_events`, `demo_sessions`, and others.

## 10. Demo studio: a safe public sandbox

```mermaid
flowchart LR
  V["Visitor<br/>(no login)"] --> UI["Demo studio<br/>phone + planner desk"]
  UI --> API["/api/demo<br/>(validated commands)"]
  API --> S["Session state<br/>demo_sessions (JSONB)"]
  API --> I["Interpreter<br/>AI or guided"]
  F["Original 4 Aug 2026 snapshot"] --> S
  S --> E["Same pure rule engine"]
```

Each visitor gets a private copy of the snapshot. The **same engine** evaluates every option, but nothing touches real bookings or sends real messages. The UI adds guidance on top: a five-step journey bar, a "what to do next" banner, one-tap suggested replies in the driver's language, and "what if" buttons (competing truck, dock breakdown, hold timeout).

## 11. Deployment

| Piece | Choice |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind 4, on **Vercel** (region sin1, near India) |
| Database | **Neon** PostgreSQL (sin1); migrations are versioned SQL |
| AI | Official Anthropic SDK through **OpenRouter** (free model by default; can switch to Anthropic directly) |
| WhatsApp | Meta Cloud API or Twilio, chosen by an environment variable |
| Jobs | Database-backed worker triggered after requests and by a daily cron |
| Auth | better-auth (email + password, no self sign-up), roles and facility scopes |

## 12. Scenarios we designed and tested for

Each scenario has an automated test unless marked **B** (browser run). The full catalogue with fixtures and expected transitions is in [A4 §1](appendix/A4-verification-and-readout.md#1-scenario-catalog).

| Group | Scenario | What must happen | Result |
|---|---|---|---|
| **Happy path** | Hinglish delay → options → hold → approval → notification (S1) | Old booking replaced, driver notified | ✅ |
| | Hindi delay approved in the web UI (S2) | Hindi confirmation | ✅ B |
| **Understanding** | "The second one" (S4) | Resolves to the option actually shown | ✅ |
| | Driver with two trips (S1, DRV004) | Asks which shipment before changing anything | ✅ |
| | Repair time vs arrival time ("2 hours repair") | Asks for an actual arrival time | ✅ (demo simulator test) |
| | Language switch (S26) | Keeps context, changes language | ✅ |
| **Rules** | Reefer / heavy / weight (S19) | Only compatible docks offered | ✅ |
| | Unload longer than one slot (S20) | Books consecutive slots, exact duration | ✅ |
| | Breakdown and truck overrunning a dock (S21) | Affected dock excluded | ✅ |
| | Ask-only (S3) | Showing options never reserves | ✅ |
| **Contention** | 10 drivers, one slot (S6) | Exactly 1 hold, 9 conflicts | ✅ 50/50 |
| | Approval vs expiry, approval vs withdrawal (S7, S8) | Exactly one outcome | ✅ 50/50 |
| | Option taken before the driver picks (S5) | Refreshed options, no hold | ✅ |
| | Outage after the hold (S9) | Approval refused, old booking kept | ✅ |
| **No safe answer** | No feasible slot (S11) | Escalation with full context | ✅ |
| | Driver asks for a person / takeover (S12) | Assistant silent, coordinator replies | ✅ |
| | Cancelled shipment (S18) | Clear answer, no capacity used | ✅ |
| **Reliability** | Duplicate webhook (S13), out-of-order ETA (S14) | Processed once, newest ETA kept | ✅ |
| | Failed notification (S25) | Booking kept, case opened, resend works once | ✅ |
| | AI model fails (S16) | Guided fallback answers | ✅ |
| **Security** | Prompt injection / other driver's shipment (S15) | `FORBIDDEN`, nothing changes | ✅ |
| | Unknown phone number (S17) | Learns nothing | ✅ |
| **Live** | Real model in EN/HI/Hinglish (S27) | 9/9 cases, two runs | ✅ |
| | Real WhatsApp exchange (S28) | — | 🟡 blocked by provider account |

## 13. Code quality

- **123 automated tests** in 16 files (unit, integration, concurrency, conversation, demo guidance), run against an isolated test database.
- TypeScript strict, **ESLint clean** (zero warnings), **Prettier**-formatted (120 columns).
- Every module starts with a header comment saying what it owns; `web/src/README.md` is the code map.
