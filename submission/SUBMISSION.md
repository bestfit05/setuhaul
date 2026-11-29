# SetuHaul · Hackathon submission

> **One late truck, one WhatsApp message, one safe new dock time.**
> AI reads the driver's message (English, Hindi or Hinglish), a rule engine with 11 fixed rules decides which times are safe, a planner approves with one click, and PostgreSQL makes a double booking impossible. When nothing is safe, a coordinator gets the full case, with tomorrow's first safe slot ready to offer.

## Key links

| | |
|---|---|
| **Repository** | [github.com/bestfit05/setuhaul](https://github.com/bestfit05/setuhaul) |
| **Live demo** | [setuhaul-ops.vercel.app](https://setuhaul-ops.vercel.app) → Demo studio, no login |
| **Presentation deck** | [Deck PDF, 25 slides](https://github.com/bestfit05/setuhaul/blob/main/presentation/SetuHaul-deck.pdf) |
| **PRD** | [01 · Product Requirements Document](https://github.com/bestfit05/setuhaul/blob/main/docs/01-PRD.md) |
| **Implementation** | [02 · Implementation](https://github.com/bestfit05/setuhaul/blob/main/docs/02-Implementation.md) |
| **Scenario video** | [setuhaul-scenarios.mp4, 2:42](https://github.com/bestfit05/setuhaul/blob/main/submission/setuhaul-scenarios.mp4) |

## Form fields

| Field | Answer |
|---|---|
| **Name** | Tushar Verma |
| **Repo link** | https://github.com/bestfit05/setuhaul |
| **Live demo link** | https://setuhaul-ops.vercel.app |
| **Stack used** | Next.js 16 · React 19 · TypeScript · Tailwind 4 · PostgreSQL (Neon) · Anthropic SDK with strict tool use (OpenRouter free model by default; Claude Haiku / Sonnet / Opus 5.5 supported) · better-auth · Meta WhatsApp Cloud API and Twilio adapters · Vercel · vitest |

## At a glance

| Measure | Result |
|---|---|
| Double bookings under a 10-driver race × 50 rounds | **0** (exactly 1 booking per round) |
| Automated tests | **143 passing** |
| Live AI evaluation, EN / HI / Hinglish | **9 / 9**, two consecutive runs |
| Scenarios written against the supplied data | **36** |
| AI cost at SetuHaul's volume (750 exceptions a month) | **$0** on the free model · **≈ $2.50 a month** on Claude Haiku 5.5 |
| Supplied schema | Ported unchanged: 18 tables, 4 views, identical columns; import counts verified |

---

## 1 · Problem Definition Sheet and data audit

**Links:** [PRD Part A: the problem](https://github.com/bestfit05/setuhaul/blob/main/docs/01-PRD.md#part-a--the-problem) · [Data audit with queries](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A0-problem-discovery-notes.md#4-data-audit-reproducible) · [audit.sql](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/evidence/audit.sql)

**Problem statement.** Every driver message must end in exactly one of four outcomes: a clear request, safe options, an approved booking, or a complete handover to a person. The warehouse must never be promised something it can't deliver.

**Top data issue: bookings that overrun their slot.**

- **What:** SHP1002 needs 70 minutes of unloading, and SHP1005, SHP1009 and SHP1014 need 75 minutes each. All four are booked into 60-minute slots, so each runs into the next truck's time on the same door.
- **Why it slips through:** the supplied constraint `ux_active_appointment_per_slot` only stops two bookings on the same slot row, so it can't see this overlap.
- **Fix:** a time-range exclusion constraint on the true unload interval. The seed bookings are kept and flagged, not hidden.

**Other findings (12 in total):**

- a confirmed booking on a broken door (APT1005, D3);
- 6 trucks whose latest ETA is after their slot start;
- 4 active loads with no booking;
- a chat not linked to a shipment (THR010);
- a duplicate delay report (EXC009);
- a failed driver message (OM004).

## 2 · Decision register

**Links:** [Decision register D1–D16](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A4-verification-and-readout.md#5-decision-register) · [Business rules in the PRD](https://github.com/bestfit05/setuhaul/blob/main/docs/01-PRD.md#5-business-rules-and-decisions)

**How competing requests are ordered:**

- **Driver chat: the first committed pick wins.** Showing options reserves nothing. Picking one takes a 30-minute hold, under a per-door lock, after every rule is re-checked. Anyone who picks the same time a moment later is told it was just taken and gets fresh safe options. A held time is never taken away from a driver.
- **Planner approval queue:** requests are sorted by
  1. priority (CRITICAL > HIGH > NORMAL > LOW);
  2. truck already on site;
  3. hard to place (reefer or heavy);
  4. tighter driver deadline;
  5. earliest request;
  6. request ID.
- **The AI is never allowed to apply its own order.** The rule is simple enough that a planner can explain any decision to a driver.

## 3 · Prototype: how to run it (one command)

From the repository root (needs Node 22+ and a local PostgreSQL 17):

```bash
./run.sh
```

It sets up the local database, imports the supplied snapshot (plus an optional 5–6 Aug demo plan), creates demo staff accounts, and starts http://localhost:3000. It never touches a remote database. To run the tests: `cd web && npm test`

## 4 · Scenario run video

**Link:** [setuhaul-scenarios.mp4, 2 min 42 s](https://github.com/bestfit05/setuhaul/blob/main/submission/setuhaul-scenarios.mp4), recorded on the live app with a caption for every step (also in this ZIP).

| Time | Scenario | What it shows |
|---|---|---|
| 0:08 | Delay to approval | Only safe slots are offered → the driver picks one, which is held → the planner approves → the Dock planner updates |
| 0:37 | Hindi conversation | The same safe slots; replies and confirmation in Hindi |
| 0:58 | Two trucks, same time | The first pick wins; the second driver is refused and re-offered; both are approved from one queue |
| 1:40 | Nothing safe today | Escalation → tomorrow offered → the driver says yes → tomorrow's Dock planner |
| 2:14 | Breakdown before approval | Approval re-checks every rule → refused, existing booking unchanged |

**Which case escalates, and why: SHP1015, a reefer (refrigerated) load arriving at Jaipur in the evening.**

- Reefer loads can only use D5, which is under maintenance 18:00–22:00.
- No unload may start after 21:00.

So no same-day time passes the rules, and the assistant does not guess. It opens a coordinator case with the constraints, the reason each door failed, and the earliest safe slot tomorrow (D5, the next morning). The coordinator offers it and the driver agrees.

Other cases that go to a person: safety or emergency, a request for a person, contradictory data, a message still unclear after two questions, and failed notifications.

## 5 · Integrity test

**Links:** [concurrency.test.ts](https://github.com/bestfit05/setuhaul/blob/main/web/tests/concurrency.test.ts) · [Run output, 29 Nov 2026](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/evidence/integrity-run-2026-11-29.txt)

| Requests sent | Bookings made | Double bookings |
|---|---|---|
| **500**: 10 trucks request the same door and time at the same instant, on separate connections, × 50 rounds | **50**: exactly 1 per round; the other 9 each round were refused and offered other times | **0** |

Approval vs hold expiry and approval vs driver withdrawal also pass 50/50. As a backstop, the database itself rejects any overlapping insert (error 23P01). To re-run: `cd web && RACE_ROUNDS=50 npx vitest run tests/concurrency.test.ts`

## 6 · Client readout

**Links:** [One-page client readout](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A4-verification-and-readout.md#7-client-readout) · [Presentation deck, 25 slides](https://github.com/bestfit05/setuhaul/blob/main/presentation/SetuHaul-deck.pdf)

The deck covers the problem, the data audit, requirements, the driver's journey, the planner's journey (approvals, priority, dock planner, boards, tomorrow), safety, proof and next steps.

## Optional scheduling tool

**Partly attempted.** `setuhaul/policy.py`, a Python prototype, proposes a facility-wide sequence for every truck that needs a new slot, using the same priority order as the planner queue. Scenario S7 in `scenarios/run_scenarios.py` compares it with first-come-first-served. It only proposes, never books, and is not wired into the web app. In the web app, the **Dock planner** shows any day up to 14 ahead, and when today is full it puts tomorrow's first safe slot on the coordinator's case automatically.

## What does not work yet

- **Live WhatsApp round trip (not verified).** The Meta and Twilio adapters are built and tested, but no real message has completed the round trip: the Twilio free trial has no webhook setting and refuses free-text replies (error 21654), and Meta registration is incomplete. The Demo studio runs the same engine and booking code, but it is not WhatsApp verification.
- **Free-model speed.** About 45 s per turn, with occasional misreads; explicit times and options from the strict parser override it. Claude Haiku 5.5 (≈ $2.50 a month) is recommended for production.
- **Not built yet:** planner reminders before holds expire, a facility-wide optimiser inside the web app, and browser end-to-end test automation.
