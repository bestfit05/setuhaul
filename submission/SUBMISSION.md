# SetuHaul: submission

> **A late truck driver sends one WhatsApp message, in English, Hindi or Hinglish, and gets a dock time that really works.**
> AI reads the message, a rule engine (11 fixed rules) decides which times are safe, a planner approves with one click, and PostgreSQL makes a double booking impossible. When nothing is safe, a coordinator gets the full case, with tomorrow's first safe slot ready to offer.

| Field | Answer |
|---|---|
| **Name** | Tushar Verma |
| **Repo link** | https://github.com/bestfit05/setuhaul |
| **Live demo link** | https://setuhaul-ops.vercel.app → **Demo studio** (no login) |
| **Stack used** | Next.js 16 · React 19 · TypeScript · Tailwind 4 · PostgreSQL (Neon) · Anthropic SDK with strict tool use (OpenRouter free model by default; Claude Haiku / Sonnet / Opus 5.5 supported) · better-auth · Meta WhatsApp Cloud API and Twilio adapters · Vercel · vitest |

## At a glance

| | Result |
|---|---|
| Double bookings under a 10-driver race × 50 rounds | **0** (exactly 1 booking per round) |
| Automated tests | **143 passing** (isolated test database, real concurrency) |
| Live AI evaluation, EN / HI / Hinglish | **9 of 9**, two consecutive runs |
| Scenarios written against the supplied data | 36, each covered by a test or a browser run |
| AI cost at SetuHaul's volume (750 exceptions a month) | $0 on the free model · ≈ $2.50 a month on Claude Haiku 5.5 |
| Supplied schema | Ported unchanged: same 18 tables, 4 views and column names; import counts verified |

## Try it in 2 minutes

1. Open https://setuhaul-ops.vercel.app and click **Demo studio**.
2. Pick **Delay to approval**, tap the suggested driver message, choose slot **A**, then click **Approve** on the planner desk.
3. Pick **Two trucks, same time** to watch the second driver get refused and offered fresh slots.
4. Open **Dock planner**: your simulation is drawn there. Switch to **Tomorrow** to see the next-day plan.

---

## 1. Problem Definition Sheet and data audit

**Link:**

- Problem and audit: [BRD §3](https://github.com/bestfit05/setuhaul/blob/main/docs/01-BRD-problem-discovery-and-solution.md#3-problem-discovery)
- Facts, assumptions, unknowns and the query for each finding: [A0 notes](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A0-problem-discovery-notes.md)
- SQL: [audit.sql](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/evidence/audit.sql)

**Problem statement.** Every driver message must end in one of four outcomes: a clear request, safe options, an approved booking, or a complete handover to a person. The warehouse must never be promised what it can't deliver.

**Top data issue found: bookings that overrun their slot.**

- SHP1002 needs 70 minutes of unloading; SHP1005, SHP1009 and SHP1014 need 75 minutes each. All four sit in 60-minute slots.
- Each one runs into the next truck's time on the same door.
- The supplied constraint `ux_active_appointment_per_slot` only stops two bookings on the same slot row, so it can't see this overlap.

**Fix:** a time-range exclusion constraint on the true unload interval (`ex_no_overlapping_active_dock_time`). The bad seed bookings are kept and flagged, not hidden.

**Other findings (12 in total):**

- a confirmed booking on a broken door (APT1005, D3 09:15–13:00);
- 6 trucks whose latest ETA is after their slot start;
- 4 active loads with no booking;
- a chat not linked to a shipment (THR010);
- a duplicate delay report (EXC009);
- a failed driver message counted as sent (OM004).

## 2. Decision register

**Link:** [A4 §5: decisions D1–D16](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A4-verification-and-readout.md#5-decision-register) · summary in [BRD §6](https://github.com/bestfit05/setuhaul/blob/main/docs/01-BRD-problem-discovery-and-solution.md#6-business-rules-and-decisions)

**How we order competing requests:**

- **Driver chat: first committed pick wins.**
  - Showing options reserves nothing.
  - Picking one takes a 30-minute hold, under a per-door database lock, after every rule is re-checked.
  - Anyone picking the same time a moment later is told "just taken" and gets fresh safe options.
  - A held time is never taken away from a driver to give to someone else.
- **Planner approval queue: sorted in this order.**
  1. Priority (CRITICAL > HIGH > NORMAL > LOW).
  2. Truck already on site.
  3. Hard to place (reefer or heavy).
  4. Tighter driver deadline.
  5. Earliest request.
  6. Request ID (stable tie-break).
- The AI is never allowed to apply its own order.
- **Why:** it is simple enough that a planner can explain any decision to a driver, and it never breaks a promise already made.

## 3. Prototype: how to run it (one command)

From the repository root (needs Node 22+ and a local PostgreSQL 17):

```bash
./run.sh
```

It sets up `web/.env.local` and the local database, installs packages, applies migrations, imports the supplied snapshot, adds an optional 5–6 Aug demo plan, creates demo staff accounts, and starts http://localhost:3000. It never touches a remote database.

Tests: `cd web && npm test`

## 4. Scenario run video

**Link:** [submission/setuhaul-scenarios.mp4](https://github.com/bestfit05/setuhaul/blob/main/submission/setuhaul-scenarios.mp4) (2 min 42 s, 1440×1010, H.264; also in this ZIP)

Recorded on the live app (setuhaul-ops.vercel.app → Demo studio), with a caption for every step. Waits for the AI are sped up and labelled.

| Time | Scenario | What it shows |
|---|---|---|
| 0:08 | 1 · Delay to approval | Arjun texts a delay → only safe slots offered (ready 11:40, 45-min unload, done by 13:30) → he picks one, which is held → planner approves → the Dock planner updates |
| 0:37 | 2 · Hindi conversation | The same message in Hindi gives the same safe slots, with replies and confirmation in Hindi |
| 0:58 | 3 · Two trucks, same time | Pradeep picks D2 12:00 first; Arjun tries the same slot, is refused with fresh options, and takes another; the planner approves both from one queue |
| 1:40 | 4 · Nothing safe today → escalate | Reefer load, D5 under maintenance → a coordinator case with tomorrow's first safe slot → offered → driver says yes → on tomorrow's Dock planner (D5 08:00) |
| 2:14 | 5 · Breakdown before approval | The held dock breaks down → approval re-checks every rule → refused: "Existing booking unchanged" |

**Which case escalates, and why: SHP1015, a reefer (refrigerated) load to Jaipur arriving in the evening.**

- Reefer loads can only use D5, the one reefer door.
- D5 is under maintenance from 18:00 to 22:00.
- No unload may start after 21:00.

So no same-day time passes the rules, and the assistant does not guess. It opens a coordinator case with the shipment, the constraints, and why each door failed, plus the earliest safe slot tomorrow (D5, next morning). The coordinator offers it, the driver says yes, and it appears on tomorrow's Dock planner.

Other cases also go to a person: safety or emergency, a request for a person, contradictory data, still unclear after two questions, and failed notifications.

## 5. Integrity test

**Link:** [web/tests/concurrency.test.ts](https://github.com/bestfit05/setuhaul/blob/main/web/tests/concurrency.test.ts) · [run output, 29 Nov 2026](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/evidence/integrity-run-2026-11-29.txt)

| Requests sent | Bookings made | Double bookings |
|---|---|---|
| **500**: 10 different trucks request the same door and time at the same instant (separate connections), × 50 rounds | **50**: exactly 1 per round; the other 9 each round were refused and offered other times | **0**: no overlapping intervals and no duplicate current appointments |

Also 50/50: approval racing hold expiry, and approval racing driver withdrawal. As a backstop, a direct overlapping INSERT is rejected by the database itself (error 23P01).

Re-run it: `cd web && RACE_ROUNDS=50 npx vitest run tests/concurrency.test.ts`

## 6. Client readout

**Link:**

- One page, plain language: [A4 §7](https://github.com/bestfit05/setuhaul/blob/main/docs/appendix/A4-verification-and-readout.md#7-client-readout)
- Pitch deck, 25 slides, built for any audience: https://claude.ai/artifact/HC13caoH1MLqXkvJZZCnPN

The deck runs: problem → data audit → requirements → the driver's journey → the planner's journey (approvals, priority, dock planner, boards, tomorrow) → safety → proof → next steps.

## Optional scheduling tool

**Partly attempted.** `setuhaul/policy.py` (Python prototype) proposes a facility-wide sequence for every truck that needs a new slot, using the same priority order as the planner queue. Scenario S7 in `scenarios/run_scenarios.py` compares it with first-come-first-served. It proposes only and never books, and it is not wired into the web app.

In the web app, the multi-day **Dock planner** shows any day up to 14 ahead. When today is full, tomorrow's first safe slot is put on the coordinator's case automatically.

## What does not work yet

- **Live WhatsApp round trip (not verified).** The Meta and Twilio adapters are built and tested (signatures, sending, delivery statuses), but no real message has completed the round trip. The Twilio free trial has no webhook setting and refuses free-text replies (error 21654), and Meta registration is incomplete. The Demo studio runs the same engine and booking code, but it is not WhatsApp verification.
- **Free-model speed.** It takes about 45 s per turn and sometimes misreads. Explicit times and options from the strict parser override it. Claude Haiku 5.5 (≈ $2.50 a month) is recommended for production.
- **Not built yet:** hold-expiry reminders for planners, a facility-wide optimiser inside the web app, and browser end-to-end test automation.

---

**In this ZIP:**

- this file;
- the scenario video (`setuhaul-scenarios.mp4`);
- BRD and Implementation docs;
- problem discovery notes;
- verification and decision register (A4);
- data-audit SQL;
- integrity test, plus its run output;
- `run.sh`;
- the deck outline.
