# SetuHaul: submission

| Field | Answer |
|---|---|
| **Name** | Tushar Verma |
| **Repo link** | https://github.com/bestfit05/setuhaul |
| **Live demo link** | https://setuhaul-ops.vercel.app (open **Demo studio**; no login needed) |
| **Stack used** | Next.js 16 (App Router) · React 19 · TypeScript · Tailwind 4 · PostgreSQL (Neon in production, 17 locally) · Anthropic SDK with tool use (OpenRouter free model by default; Claude Haiku / Sonnet / Opus 5.5 supported) · better-auth · Meta WhatsApp Cloud API and Twilio adapters · Vercel (sin1) · vitest |

The documents linked below are also inside this ZIP, under the same paths.

---

## 1. Problem Definition Sheet and data audit

**Link:**

- [docs/01-BRD-problem-discovery-and-solution.md](https://github.com/bestfit05/setuhaul/blob/main/docs/01-BRD-problem-discovery-and-solution.md): §3 problem and data audit.
- [docs/appendix/A0-problem-discovery-notes.md](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A0-problem-discovery-notes.md): facts, assumptions and unknowns, with the query for each finding.
- [docs/appendix/evidence/audit.sql](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/evidence/audit.sql): reproducible SQL.

**Top data issue found:** active bookings whose unload time is longer than their slot.

- SHP1002 needs 70 minutes; SHP1005, SHP1009 and SHP1014 need 75 minutes each; all are in 60-minute slots.
- Each one spills into the next truck's time on the same door.
- The supplied constraint (`ux_active_appointment_per_slot`) only stops two bookings on the same slot row, so it cannot see this overlap.

We added a time-range exclusion constraint on the real unload interval (`ex_no_overlapping_active_dock_time`). The seed bookings are kept and flagged, not hidden. The same audit also found:

- a confirmed booking on a broken door (APT1005, D3);
- 6 trucks whose latest ETA is after their slot start;
- a chat not linked to a shipment (THR010);
- a duplicate delay report (EXC009);
- 7 more findings, 12 in total.

## 2. Decision register

**Link:** [docs/appendix/A4-verification-and-readout.md §5](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A4-verification-and-readout.md#5-decision-register) (D1–D16). Summary in [BRD §6](https://github.com/bestfit05/setuhaul/blob/main/docs/01-BRD-problem-discovery-and-solution.md#6-business-rules-and-decisions).

**How we order competing requests:**

- **In the driver chat: first committed pick wins.** Showing options reserves nothing. Picking one takes a 30-minute hold under a per-door lock, after re-checking every rule. A second driver who picks the same time is told it was just taken and gets fresh options. A held time is never taken away from a driver.
- **In the planner's approval queue**, requests are sorted by:
  1. priority (CRITICAL > HIGH > NORMAL > LOW);
  2. truck already on site;
  3. hard to place (reefer or heavy);
  4. tighter driver deadline;
  5. earliest request;
  6. request ID.
- The AI may not apply any other order.

## 3. Prototype: how to run it (one command)

From the repository root (needs Node 22+ and a local PostgreSQL 17):

```bash
./run.sh
```

It creates `web/.env.local` and the local database, installs packages, applies migrations, imports the supplied snapshot, adds the optional 5–6 Aug demo plan, creates demo staff accounts, and starts http://localhost:3000. Tests: `cd web && npm test` (143 passing).

## 4. Scenario run video

**Link:** _<add your recording link here>_

**Which case escalates, and why:** SHP1015, Mohammed Salim's reefer (refrigerated) load to Jaipur, reports an evening arrival (seed message: "ETA 6:30, can the reefer unload tonight?").

- A reefer load can only use D5, the only reefer door.
- D5 is under maintenance from 18:00 to 22:00.
- No unload may start after 21:00.

So no same-day time passes the rules. The assistant does not guess: it opens a coordinator case with the shipment, the constraints, and the reason each door failed, plus the earliest safe slot tomorrow (D5, the next morning). The driver is told a coordinator will follow up. The coordinator clicks **Propose to driver**; the driver replies YES; the booking appears on tomorrow's Dock planner.

## 5. Integrity test

**Link:**

- [web/tests/concurrency.test.ts](https://github.com/bestfit05/setuhaul/blob/main/web/tests/concurrency.test.ts)
- run output: [docs/appendix/evidence/integrity-run-2026-11-29.txt](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/evidence/integrity-run-2026-11-29.txt)

**Result (run on 29 Nov 2026, 50 rounds):**

| Requests sent | Bookings made | Double bookings |
|---|---|---|
| 500 (10 different trucks asking for the same door and time at the same instant × 50 rounds) | 50: exactly 1 per round (the other 9 each round were refused and offered other times) | **0** (0 overlapping intervals, 0 duplicate current appointments) |

Two more races also passed 50 of 50: approval vs hold expiry, and approval vs driver withdrawal. As a backstop, a direct overlapping INSERT is rejected by the database (23P01).

## 6. Client readout

**Link:**

- [docs/appendix/A4-verification-and-readout.md §7](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A4-verification-and-readout.md#7-client-readout): one page, plain language.
- Pitch deck, 25 slides: problem → requirements → driver journey → planner journey → safety → proof: https://claude.ai/artifact/HC13caoH1MLqXkvJZZCnPN

## Optional scheduling tool

**Attempted as a prototype, not wired into the web app.** `setuhaul/policy.py` (Python) proposes a facility-wide sequence for every truck that needs a new slot, using the same priority order as the planner queue. It is compared against first-come-first-served in scenario S7 of `scenarios/run_scenarios.py`. It proposes only and never books.

The web app instead has a **Dock planner for any day**, 14 days ahead. When today is full, it puts tomorrow's first safe slot on the coordinator's case.

## What does not work yet

- **Live WhatsApp exchange (not verified end to end).** The Meta and Twilio adapters are built and covered by tests (signatures, sending, status updates), but no real message has completed the round trip. The Twilio free trial has no webhook setting and refuses free-text replies (error 21654). Meta registration is incomplete. The Demo studio simulator runs the same engine and agent, but it does not count as WhatsApp verification.
- **Model speed and reliability.** The free model takes about 45 s per turn and can misread. Explicit times and options from the strict parser override it, and a paid model (Claude Haiku 5.5, about $3 a month at SetuHaul's volume) is recommended for production.
- **Not built:** hold-expiry reminders for planners; a facility-wide optimiser in the web app; browser end-to-end test automation.
