# 01 · Problem discovery

## 1. Business context

SetuHaul Logistics is a third-party logistics company moving full-truckload freight across North and West India. The figures below come from the brief and set the scale to design for. They are **not** measurements taken by this application.

| Measure | Brief figure |
|---|---|
| Loads coordinated per day | 280–360 |
| Destination facilities / dock doors | 6 / 32 |
| Receiving appointments per day | 190–240 |
| Driver exception messages | 15–25 a day. 20–35 within 30 minutes during a disruption |
| Operations coordinators per shift | 5 |
| Live GPS | none |

**Test data:** a snapshot dated 4 Aug 2026 (Asia/Kolkata). It has 18 tables, 21 shipments, 2 facilities, 9 docks, 106 slots and 20 appointments. These counts were validated on import ([06 §2](appendix/A4-verification-and-readout.md#2-automated-test-results)).

## 2. The problem in operational terms

A late truck breaks a chain of commitments: dock, unloading labour, and the customer's stock. Today, coordinators reconcile each driver message by hand against shipments, dock capacity, gate check-ins and facility rules. When a disruption sends many drivers at once, four things go wrong:

1. **Conflicting promises.** Two conversations read the same open slot, both drivers say yes, and only one promise can be true.
2. **Infeasible promises.** The offered slot doesn't fit the truck: wrong dock type, a broken dock, outside hours, or an unload that runs past the slot.
3. **Dead ends.** No slot fits, and the driver hears "we'll update you" instead of a person taking ownership.
4. **Wasted effort.** Drivers are asked for facts the backend already holds.

**Problem statement:** turn a driver conversation into one of four outcomes: a validated operational request, feasible options, an approved capacity commitment, or a complete human handoff. Never make a promise the warehouse can't honour.

## 3. Facts, estimates, assumptions and unknowns

| Type | Statement | Source |
|---|---|---|
| Fact | Jaipur DC has 6 docks: D1–D4 standard, D5 reefer, D6 heavy. Gurugram has 3 standard docks. | `docks` |
| Fact | Standard and reefer slots are 60 minutes. D6 slots are 90 minutes. | `appointment_slots` |
| Fact | No new unload may start after 21:00 (RULE005). Loads over 25,000 kg need the heavy dock (RULE004). Reefer loads need D5 (RULE003). | `facility_rules` |
| Fact | D3 is broken 09:15–13:00. D5 is under maintenance 18:00–22:00. | `dock_status_events` |
| Estimate | An ETA is a driver or plan estimate with a confidence level. It is never a measurement. | `eta_updates.confidence_code` |
| Assumption | Gate and yard buffer after ETA: 30 minutes at HIGH confidence, 45 at MEDIUM, 60 at LOW. | Policy ([02](02-prd.md) §4) |
| Assumption | A pending request may hold capacity for 30 real minutes while it waits for a planner. | Policy |
| Unknown | Real daily volumes, waiting times and coordinator hours. The snapshot covers one day. | — |
| Unknown | Penalties and customer tolerance for later delivery of CRITICAL loads. | Needs the business |
| Unknown | Each driver's next commitment. It is not stored, so it must be asked in chat. | Seed MSG003 mentions one in free text |

## 4. Data audit (reproducible)

Run these queries against the imported PostgreSQL database (`npm run db:seed`). Results were captured on 28 Nov 2026.

| # | Finding | Result | Query |
|---|---|---|---|
| A1 | Every appointment's `booked_at` is earlier than its shipment's `created_at`. `created_at` looks like a bulk-load time. | 12 rows | `SELECT count(*) FROM appointments a JOIN shipments s USING(shipment_id) WHERE a.booked_at < s.created_at;` |
| A2 | Active bookings whose unload time exceeds their 60-minute slot | SHP1002 (70 min), SHP1005, SHP1009, SHP1014 (75 min each) | `...WHERE s.expected_unload_min*60 > extract(epoch FROM sl.slot_end_ts - sl.slot_start_ts)` (full query in `docs/appendix/evidence/audit.sql`) |
| A3 | Facility contact with no email | CON005 | `SELECT contact_id FROM facility_contacts WHERE email IS NULL;` |
| A4 | Operational message that failed, so it is not a confirmation | OM004 (reefer exception for SHP1015) | `SELECT * FROM operational_messages WHERE delivery_status='FAILED';` |
| A5 | Truck still on a dock past its expected unload end | SHP1002 on D2: started 08:08, 70-minute unload, no end recorded | `SELECT ... FROM facility_checkins WHERE dock_in_ts IS NOT NULL AND unload_end_ts IS NULL;` |
| A6 | Duplicate delay report from a messaging retry | EXC009 | `SELECT * FROM driver_exceptions WHERE exception_status='DUPLICATE';` |
| A7 | Conversation not linked to a shipment (the driver has two) | THR010 (DRV004) | `SELECT thread_id FROM chat_threads WHERE shipment_id IS NULL;` |
| A8 | Confirmed appointment on a dock that is broken during its slot | APT1005, D3 09:00 | join `appointments`, `appointment_slots`, `dock_status_events` on an overlapping range |
| A9 | Active shipments with no current appointment | SHP1012, SHP1016, SHP1018, SHP1021 | `NOT EXISTS (current active appointment)` |
| A10 | Latest ETA is after the appointment start, so the slot will be missed | SHP1004, 1005, 1006, 1014, 1015, 1017 | `v_inbound_operational_state WHERE effective_eta_ts > slot_start_ts` |
| A11 | No-show history | APT1018 | `appointment_status='NO_SHOW'` |
| A12 | Conversation about a cancelled shipment | THR012 → SHP1019 | join `chat_threads` and `shipments` where status is CANCELLED |

**What the supplied constraints do *not* cover:** `ux_active_appointment_per_slot` stops two bookings on the same slot row, but it does not stop:

- **overlapping service time on one dock.** A 75-minute unload in a 60-minute slot overlaps the next slot's booking.
- **a held option being shown to two drivers.**
- **a booking that collides with an outage logged later.**

The application adds an interval exclusion constraint (`ex_no_overlapping_active_dock_time`) and re-validates feasibility at hold time and again at approval ([04 §6](appendix/A2-technical-reference.md#6-integrity-transactions-and-concurrency)). Deliberately infeasible seed bookings, history and cancellations are kept as they are.

## 5. Alternatives considered

| Option | Verdict |
|---|---|
| Let an LLM pick slots from a list | Rejected. Capacity is a structured decision, and a model guess can't be the source of truth. |
| Facility-wide optimiser first (OR-Tools / Timefold) | Deferred. The brief marks it optional. Safe single-request booking is mandatory, and the earlier Python prototype showed a transparent dispatch rule is explainable. |
| Book automatically, no planner | Rejected for the MVP. A warehouse planner approves every replacement (policy, [02](02-prd.md) §4). |
| Separate NoSQL store for chat payloads | Rejected. PostgreSQL JSONB covers it, and authoritative state stays in one transactional store. |
| eve agent runtime | Not adopted. Its durability relies on Vercel Workflow, and it targets general agents with sandboxes, which this agent must not have. A bounded tool loop on the official Anthropic SDK with state in PostgreSQL is the smallest option that fits. |

## 6. Proposed process

```mermaid
flowchart TD
    D["Driver: WhatsApp<br/>Hindi, English, Hinglish"] --> A["AI interprets and clarifies<br/>(guided fallback if no model)"]
    A --> E["Engine validates rules and capacity"]
    DB[("PostgreSQL")] <--> E
    E --> O["Suggest feasible slots (not reserved)"]
    O --> S["Driver selects → atomic expiring hold + approval request"]
    S --> P["Planner web interface"]
    E -->|"No safe option"| X["Escalation case → coordinator takeover"]
    P -->|"Propose alternative"| O2["Driver consents?"] --> C
    P -->|"Approve"| C["Revalidate + atomic booking"]
    C --> N["Outbox → driver notified in their language; schedule updated"]
```

**What the AI does, and what the rules do:** the model interprets free text, keeps context, asks only for missing facts and explains results. Code decides identity scope, feasibility, priority compliance, holds, state transitions and commitment. The database enforces integrity. A planner approves. A coordinator owns anything unsafe or ambiguous.

## 7. Scope

- **In scope:** driver conversations (WhatsApp plus a demo simulator), feasibility, requests and approval, cancellation requests, escalation and takeover, outbox notifications, the planner/coordinator/admin web app, and multi-facility scopes.
- **Not in scope (non-goals):** route optimisation, payments, autonomous safety decisions, multi-company tenancy, voice notes, and languages beyond these three.

## 8. Risks and dependencies

| Risk or dependency | Mitigation |
|---|---|
| Model inference costs money | Zero-cost mode blocks model calls until the owner sets `MODEL_COST_ACKNOWLEDGED=true`. There is a daily cap, and the guided fallback answers otherwise. |
| WhatsApp messaging costs money outside the free service window | Session replies only. Template sends are blocked in zero-cost mode, with a daily send cap. |
| Free database or hosting quotas | Neon Free (100 CU-hours a month per project, 1 GB) and Vercel Hobby. Not suitable for a commercial rollout. |
| Seed bookings that are already inconsistent (A2, A8) | Kept as legacy intervals. The planner sees them on the timeline. New bookings use true service intervals. |

## 9. Success measures

Unmeasured benefits are hypotheses until the system runs on real traffic.

| Measure | How it is collected | Status |
|---|---|---|
| Conflicting allocations | Overlap and duplicate queries ([06 §3](appendix/A4-verification-and-readout.md#3-integrity-proof)) | Measured: 0 |
| Options found infeasible at commit | `booking_requests.status='CONFLICT'` count | Measured in tests |
| Resolution without takeover | Threads resolved with no `escalation_cases` row | Collectable. No live traffic yet |
| Clarification turns | `interpretations.missing_fields`, plus turn count per thread | Collectable |
| Time to a usable outcome | First driver message → `booking_requests.created_at` | Collectable |
| Waiting time (gate-in → dock-in) | `facility_checkins` | Collectable once check-ins are recorded |
| Utilisation | Dashboard (reserved minutes ÷ open slot minutes) | Live on the dashboard |
| Hypothesis | Coordinator hours fall because most exceptions resolve in chat | Not measured |
