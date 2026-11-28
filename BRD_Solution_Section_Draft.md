# SetuHaul BRD: revised problem and solution section (draft)

> Drop-in replacement for pages 6–9 of the current BRD ("The problem" through "New proposed process flow"). Restated brief material (pages 1–5, 10–21) should move to an appendix.
> All evidence below was queried from `setuhaul_freight_operations.db` (snapshot 4 Aug 2026, Asia/Kolkata).

---

## 1. Problem statement

When trucks run late, drivers message SetuHaul in free text. Today a human coordinator has to piece together the shipment, the current appointment, dock capacity and facility rules for every message. In a disruption, **20–35 messages arrive within 30 minutes** while only a handful of compatible replacement slots exist, so five coordinators per shift cannot answer fast enough.

The real risk is not slow answers, it is **wrong answers**:

1. **Conflicting promises** — two drivers are offered and accept the same slot.
2. **Infeasible promises** — a driver is offered a slot that their truck or load cannot use (wrong dock type, dock broken, after operating hours).
3. **Silent dead ends** — no feasible slot exists and the driver is told "we'll update you" instead of a human taking over.
4. **Wasted driver turns** — drivers are asked for facts the system already holds.

**Goal:** a conversational service that answers delayed drivers, offers only feasible slots, books them without ever double-booking, and escalates to a human with a complete record whenever no safe automatic outcome exists.

---

## 2. Facts, assumptions and unknowns

### Facts (proved from the snapshot)
| Fact | Evidence |
|---|---|
| Jaipur DC has 6 docks: D1–D4 standard, D5 reefer, D6 heavy | `docks` |
| Standard/reefer slots are 60 min; heavy (D6) slots are 90 min | `appointment_slots` durations by dock |
| 4 standard-dock shipments need **70–75 min** to unload, longer than a 60-min slot (SHP1002, SHP1005, SHP1009, SHP1014) | `shipments.expected_unload_min > 60 AND required_dock_type <> 'HEAVY'` |
| Reefer dock D5 is under maintenance 18:00–22:00; all 4 slots in that window are BLOCKED | `dock_status_events` DEVT002, `v_slot_availability` |
| SHP1015 (reefer, ETA 18:30) therefore has no feasible slot that day | THR005 / EXC005 already ESCALATED |
| 2 shipments are CRITICAL priority, 6 HIGH, 9 NORMAL, 4 LOW | `shipments.priority_code` |
| One driver (DRV004) has two active shipments and sent a message with no shipment linked | THR010, EXC010 `shipment_id IS NULL` |
| One delay report arrived twice through a messaging retry | EXC001 / EXC009 share `dedupe_key` |
| One warehouse email **failed** and must not count as confirmation | OM004 `delivery_status = 'FAILED'` |
| There is **no live GPS** data | Brief; no location table exists |

### Data issues (for the data audit)
| Issue | Query that proves it |
|---|---|
| Every `appointments.booked_at` (12 rows) is **earlier** than its `shipments.created_at` — `created_at` looks like a bulk-load timestamp, not a real creation time | `SELECT a.appointment_id FROM appointments a JOIN shipments s USING(shipment_id) WHERE a.booked_at < s.created_at;` |
| Slot length (60 min) is shorter than the unload time for 4 standard loads — one booking can spill into the next slot | `SELECT shipment_id, expected_unload_min FROM shipments WHERE expected_unload_min > 60 AND required_dock_type <> 'HEAVY';` |
| Facility contact CON005 has no email, so email confirmations to it cannot be sent | `SELECT * FROM facility_contacts WHERE email IS NULL;` |
| "Next pickup" is not stored anywhere; it appears only in free text (MSG003) | `grep pickup` over schema returns no column |
| The unique indexes stop two active appointments per slot, but **not** a slot shown to two drivers, a hold that never expires, or a booking that overlaps a dock breakdown created after the booking | Schema review of `ux_active_appointment_per_slot` |

### Assumptions (to confirm with SetuHaul)
- A driver-declared ETA is trusted as given, adjusted by its confidence level (Section 6.2).
- A held slot can be reserved for **5 minutes** while the driver decides.
- Warehouse confirmation for a new slot is expected within **15 minutes**; after that the request escalates.
- A 30-minute buffer after ETA is enough for gate-in and yard movement.

### Unknowns (the snapshot cannot tell us)
- Daily volumes, average waiting time and coordinator hours — the snapshot is a single day.
- Whether customers accept a later delivery for CRITICAL loads, or penalties apply.
- Each driver's next commitment (must be asked in chat).

---

## 3. Solution overview

Four layers, each with one job. The LLM only talks; code decides.

| Layer | Does | Never does |
|---|---|---|
| **Conversation agent** (LLM) | Reads the driver's message, asks only for missing facts, explains options, calls tools, keeps context across turns | Invents availability, decides priority, says "booked" before the database confirms |
| **Business tools** (deterministic code) | Looks up the driver and shipment, checks feasibility, searches slots, holds/confirms/releases, escalates | Interprets free text |
| **Capacity layer** (database + transactions) | Stores slot state; makes every hold and booking atomic | Allows two active claims on one slot |
| **Human operations** | Handles no-slot cases, safety, penalties, disputed data | Is bypassed on a high-risk decision |

An **optional scheduling tool** (Section 10) can propose a facility-wide sequence, but the agent can work without it.

**Channel:** WhatsApp in production. For the prototype, a scripted chat simulator stands in for WhatsApp.

---

## 4. Conversation layer

### 4.1 Message handling flow

1. **De-duplicate.** If `external_message_id` or the dedupe key (driver + shipment + minute) was already processed, mark it DUPLICATE and do not act again.
2. **Identify the driver** by phone number (`drivers.phone`, unique).
   - Unknown number → polite reply, route to a human.
   - Known driver, **one** active shipment → link automatically.
   - Known driver, **two or more** active shipments (DRV004) → ask one question: *"Is this about the Jaipur delivery (SHP1004) or the Gurgaon one?"*
   - Shipment CANCELLED (SHP1019) → tell the driver plainly; offer nothing.
3. **Classify intent:** report delay, ask options only, early arrival, check status, other.
4. **Look up before asking.** Fetch current appointment, latest ETA, priority, dock type, unload time and check-in state.
5. **Ask only what is missing** (Section 4.2).
6. **Call tools** and present results.
7. **Write back** structured state: `driver_exceptions`, `eta_updates`, thread status.

### 4.2 What to ask vs. what to look up

| Ask the driver (only they know) | Look up (never ask) |
|---|---|
| Is the breakdown fixed? | Which shipment (unless ambiguous) |
| Is "90 minutes" repair time or total arrival delay? | Current appointment and dock |
| Latest time you can finish unloading? (next pickup) | Priority, dock type, unload duration |
| Do you want to see options, or book one? | Which docks and slots are compatible |
| | Whether the truck has already checked in |

**Rule:** the agent may not call `search_slots` until it has a usable ETA. It may not call `hold_slot` until the driver has said they want to book.

### 4.3 Intents the agent handles itself (no human)

| Intent | Seed case | Agent behaviour |
|---|---|---|
| Report delay | THR001, THR002 | Clarify → search → offer options → hold → confirm |
| Ask options only | THR011 | Search and show options; **no hold**; say "these aren't reserved" |
| Early arrival | THR007 / SHP1003 | Offer an earlier slot only if free and it displaces no one; otherwise keep the existing slot |
| Check status | THR008 | Read the appointment and confirmation status; report it honestly |
| Ambiguous shipment | THR010 | One clarifying question |
| Cancelled shipment | THR012 | Explain; close the thread |

Only "other" messages and the escalation triggers in Section 8 go to a human.

---

## 5. Tools (agent ↔ code contract)

| Tool | Input | Output |
|---|---|---|
| `identify_driver` | phone | driver, list of active shipments |
| `get_shipment_context` | shipment_id | priority, dock type, weight, unload min, current appointment, latest ETA + confidence, check-in state |
| `record_eta` | shipment_id, eta, confidence, reason | eta_update_id |
| `search_feasible_slots` | shipment_id, earliest_ts, latest_finish_ts | ranked list of slots, each with a reason it is feasible |
| `hold_slot` | shipment_id, slot_id | hold_id + expiry, or `SLOT_TAKEN` |
| `confirm_booking` | hold_id | appointment_id with status, or `HOLD_EXPIRED` / `NO_LONGER_FEASIBLE` |
| `release_hold` | hold_id | ok |
| `escalate` | shipment_id, reason, context | handoff_id |

Every tool returns structured JSON. The agent explains results in words; it never edits them.

---

## 6. Capacity layer

### 6.1 Feasibility rules (all must pass)

A slot is feasible for a shipment only if **every** rule below is true. This replaces the BRD's previous constraint list.

| # | Rule | Source |
|---|---|---|
| F1 | Slot is at the shipment's destination facility | `shipments.destination_facility_id` |
| F2 | Dock type matches: reefer loads → REEFER dock; loads > 25,000 kg → HEAVY dock; otherwise STANDARD (or the required type) | RULE003, RULE004, `required_dock_type` |
| F3 | Load weight ≤ `docks.max_vehicle_weight_kg` | `docks` |
| F4 | `docks.dock_status = 'ACTIVE'` and `appointment_slots.slot_status = 'OPEN'` | schema |
| F5 | No `dock_status_events` of type BREAKDOWN, MAINTENANCE or MANUAL_BLOCK **overlaps the slot's time window** (`CAPACITY_REDUCTION` warns but does not block; `REOPENED` ends a block) | DEVT001–003 |
| F6 | Slot start ≥ effective ETA + 30-min gate/yard buffer | assumption, Section 2 |
| F7 | Slot start + unload time ≤ driver's latest acceptable finish (if given) | `driver_exceptions.latest_acceptable_ts` |
| F8 | Unload fits: if unload time > slot length, the **next slot on the same dock must also be free**, and both are booked | data issue, Section 2 |
| F9 | Slot start ≤ 21:00; later starts need manual approval | RULE005 |
| F10 | No active claim on the slot (HELD, PENDING_CONFIRMATION, CONFIRMED, IN_PROGRESS) | capacity state |

Unload time defaults to `facilities.default_unload_min` (60) only if `shipments.expected_unload_min` is missing.

### 6.2 ETA and confidence

Effective ETA = latest `eta_updates` row (via `v_latest_eta`). Confidence adjusts the buffer:

| Confidence | Example phrase | Buffer added to ETA |
|---|---|---|
| HIGH | "11:20, I'm at the toll plaza" | 30 min |
| MEDIUM | "around 11" | 45 min |
| LOW | "maybe two hours, not sure" | Ask one more question; if still vague, 60 min and flag for review |

### 6.3 Slot state model

| State | Meaning | Who moves it | What the driver hears |
|---|---|---|---|
| AVAILABLE | Feasible and unclaimed | — | Shown as an option: "not reserved yet" |
| HELD | Reserved for one driver for **5 min** | `hold_slot` | "I'm holding D2 at 14:00 for you for 5 minutes. Shall I book it?" |
| PENDING_CONFIRMATION | Driver said yes; waiting for the warehouse | `confirm_booking` | "Requested. I'll confirm as soon as the warehouse does." |
| CONFIRMED | Warehouse confirmed; system of record updated | warehouse reply | "Confirmed: D2, 14:00–15:00." |
| EXPIRED / RELEASED | Hold timed out or driver declined | timer / `release_hold` | "That hold has lapsed. Want me to check again?" |
| REJECTED | Warehouse declined | warehouse reply | Reason + next options |

**Showing is not reserving. Reserving is not confirming.** The driver hears "confirmed" only in the CONFIRMED state. A FAILED email (OM004) never moves a booking to CONFIRMED.

When a new booking is confirmed, the old appointment gets `is_current = 0` and the new one stores `replaced_appointment_id`, so history is kept.

---

## 7. Concurrency: how double booking is prevented

### 7.1 Mechanism
1. **Holds are rows, not memory.** A `slot_holds` table stores `slot_id, shipment_id, expires_at`, with a unique partial index: one live hold per slot.
2. **Every hold and booking is one transaction** (`BEGIN IMMEDIATE` in SQLite):
   - re-check feasibility rules F1–F10 inside the transaction;
   - insert the hold or appointment;
   - commit.
   If the unique index rejects the insert, the transaction rolls back and the tool returns `SLOT_TAKEN`.
3. **Re-check at confirmation.** `confirm_booking` re-runs feasibility. If a dock broke down or the hold expired since the option was shown, it returns `NO_LONGER_FEASIBLE` or `HOLD_EXPIRED`.
4. **Expired holds are released** by a check run on every read, so a slot is never locked by an abandoned chat.

### 7.2 What each driver hears (the brief's "Many drivers, one slot" case)
- **Driver A** (first commit): "Done — D2 at 18:00 is held for you. Shall I book it?"
- **Driver B** (second commit): "Sorry, D2 at 18:00 was just taken by another truck. The next options for your truck are D4 at 18:00 and D2 at 19:00. Want me to hold one?"

### 7.3 Integrity proof (deliverable 5)
A test fires **10 concurrent** `hold_slot` calls for the same slot from 10 threads/processes, then 10 concurrent `confirm_booking` calls.

**Pass condition:** exactly 1 success; 9 `SLOT_TAKEN`; `SELECT slot_id, COUNT(*) FROM appointments WHERE appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS') GROUP BY slot_id HAVING COUNT(*) > 1` returns **zero rows**. The test is repeated 100 times.

---

## 8. Allocation policy when capacity is short

When more than one shipment wants the same feasible slot **at the same moment** (for example the scheduling tool ranking waiting requests), the order is:

1. **Trucks already unloading** (IN_PROGRESS) are never moved.
2. **Existing confirmed appointments** are not taken away to serve a new request.
3. **Priority:** CRITICAL > HIGH > NORMAL > LOW.
4. **Physically present** (gated-in) before still in transit, for the same priority.
5. **Hardest to place** first: reefer and heavy loads have fewer docks.
6. **Tighter driver deadline** (earlier latest-acceptable finish, such as a next pickup).
7. **Earliest request time** (first come, first served).

In live chat, the first valid commit wins (Section 7). A higher-priority load that loses a slot is offered the next feasible slot or escalated; the agent never takes a slot away from a driver who already holds or booked it.

**Early truck does not automatically win** (SHP1003): being at the gate does not let a truck displace a scheduled or higher-priority booking.

---

## 9. Escalation and human approval

### 9.1 Triggers (always a human)

| Trigger | Example |
|---|---|
| No feasible slot in the requested window | SHP1015: reefer, D5 under maintenance from 18:00 |
| Start needed after 21:00 | RULE005 |
| Safety issue (accident, injury, unsafe vehicle) | any breakdown that isn't fixed |
| Penalty, compensation or customer commitment change | CRITICAL load missing its window |
| Contradictory data (driver says arrived, no gate-in; email failed) | OM004 |
| Warehouse hasn't confirmed within 15 minutes | OM002 still QUEUED |
| Driver still unclear after two clarifying questions | THR010 if unresolved |

### 9.2 Handoff record (what the coordinator receives)
- Shipment, driver, phone, priority, load type, weight
- Current appointment and its status
- Effective ETA, its source and confidence
- Driver constraints (latest finish, next pickup)
- Options searched and **why each failed** (rule F1–F10 that failed)
- Escalation reason and timestamp
- Link to the full chat thread

### 9.3 What the driver hears
> "I can't find a reefer dock that works for an 18:30 arrival — the only reefer dock is under maintenance from 18:00 to 22:00. I've passed this to the operations team with all your details; a coordinator will contact you within 15 minutes. You don't need to repeat anything."

---

## 10. Optional: facility scheduling tool

- **Input:** structured facility state only — trucks unloading (fixed), trucks in the yard, trucks in transit with ETA, priorities, unload durations, open/blocked slots, dock events, rules. **Never free text.**
- **Objective (plain words):** minimise weighted waiting time and missed appointments, while minimising changes to slots already told to drivers.
- **Approach:** start with the dispatch rule in Section 8 and a transparent score. Compare against OR-Tools CP-SAT only if the rule produces measurably worse results on the competing-trucks snapshot (SHP1006, SHP1012, SHP1013, SHP1014, SHP1009).
- **When it runs:** on an event (new ETA, gate-in, dock breakdown), not on a fixed 15-minute timer. It **proposes**; changes to a driver's confirmed slot go through the agent and the driver.

---

## 11. Success metrics

| Metric | Target for the prototype | How measured |
|---|---|---|
| Double or conflicting allocations | **0** | Integrity test (Section 7.3) |
| Options found infeasible at confirmation | 0 shown-and-wrong (stale cases handled with a clear message) | Re-check log |
| Share resolved without human takeover | Report the number across all scenarios | Scenario run |
| No-slot cases escalated with a complete record | 100% | Handoff record checklist |
| Driver clarification turns per resolved case | ≤ 2 | Transcript count |
| Turns / time from first message to usable outcome | Report per scenario | Transcript timestamps |
| Priority-policy violations | 0 | Check each allocation against Section 8 |
| Average driver wait after rescheduling | Report (gate-in → dock-in) | Scenario run |
| Slot utilisation | Report (slots used ÷ open slots in window) | `v_slot_availability` |

---

## 12. Scenario run plan (maps to the brief's list)

| # | Brief requirement | Seed case | Expected outcome |
|---|---|---|---|
| 1 | Delay reported, clarification questions answered | THR001 / SHP1006 | Agent asks only latest finish time; ETA recorded |
| 2 | Driver asks for later options and compares | THR011 / SHP1017 | Options shown, nothing held |
| 3 | Several requests on one facility schedule | SHP1006, SHP1012, SHP1013 | All served from the same slot state |
| 4 | Two requests compete for the same capacity | SHP1009 (CRITICAL) vs SHP1014 | One holds; the other hears "just taken" + alternatives |
| 5 | An option changes or disappears | SHP1005 (D3 breakdown) / APT1008 cancellation | Stale option rejected at confirm; new options offered |
| 6 | Escalation, no safe automatic outcome | SHP1015 / THR005 | Handoff record created; driver told plainly |
| 7 | Optional: scheduler re-sequences | SHP1002, SHP1003, SHP1004, SHP1006 | Proposed sequence with in-progress truck fixed |

Also replayed: duplicate message (THR001 / THR009), ambiguous shipment (THR010), cancelled shipment (THR012), failed email (OM004).

---

## 13. Out of scope / future

- **GPS integration** — no GPS feed exists; ETAs come from plan, driver, warehouse or ops override.
- **Planner web front end** — not needed for the prototype; the scenario run and handoff records cover visibility.
- National network optimisation, carrier selection, freight rates, customs and hazmat, autonomous safety decisions, commercial penalty approval (per the brief).
