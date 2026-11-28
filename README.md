# SetuHaul driver exception service

A conversational service that answers delayed truck drivers, offers only dock slots that actually work, books
them without ever double-booking, and hands no-slot cases to a human with a complete record.

Built on the SetuHaul data package (SQLite snapshot, 4 Aug 2026, Asia/Kolkata).

## Design in one picture

| Layer | Where | Decides |
|---|---|---|
| Conversation agent (Claude) | `setuhaul/agent.py` | What to ask, which tool to call, how to word the reply. Never availability or priority. |
| Business tools | `setuhaul/tools.py` | Structured inputs and outputs; refuses shipments that aren't the driver's. |
| Feasibility rules F1–F10 | `setuhaul/feasibility.py` | Dock type, weight, dock events, ETA + buffer, driver deadline, unload duration, operating hours, other claims. |
| Capacity layer | `setuhaul/capacity.py` | Hold → request → confirm → release, each one atomic transaction. |
| Escalation | `setuhaul/escalation.py` | Hand-off record for coordinators. |
| Optional scheduler | `setuhaul/policy.py` | Proposes a facility-wide sequence (priority policy vs FCFS). Never books. |

Code owns everything risky: the driver's identity comes from the phone number, duplicate retries are dropped
before the model runs, and every capacity decision is made by SQL and Python.

### How double booking is prevented
1. Holds are rows in `slot_holds`, with a partial unique index: one live hold per slot.
2. Every hold and booking runs inside `BEGIN IMMEDIATE`. Feasibility is re-checked inside the transaction.
3. `confirm_booking` re-checks again, so a breakdown or expiry since the option was shown is caught.
4. The seed's `ux_active_appointment_per_slot` index is the last backstop. Tests prove both indexes reject a
   second claim even when application checks are bypassed.

### Slot states
`AVAILABLE → HELD (5 min) → PENDING_CONFIRMATION → CONFIRMED`, or `EXPIRED / RELEASED / REJECTED`.
The new request is stored with `is_current = 0`, so **the driver keeps the old booking until the warehouse
confirms the new one**. On confirmation the old appointment is cancelled and linked through
`replaced_appointment_id`.

## Run it

Requires Python 3.10+ (tested on 3.14.6).

```bash
python3 -m venv .venv
```

```bash
.venv/bin/pip install -r requirements.txt
```

**Tests (no API key needed), including the integrity proof:**
```bash
.venv/bin/python -m pytest -q
```

**Scenario run (no API key needed):** writes `outputs/scenario_run.md` and `outputs/metrics.json`
```bash
.venv/bin/python scenarios/run_scenarios.py
```

**Live agent (needs `ANTHROPIC_API_KEY`):**
```bash
.venv/bin/python scenarios/run_scenarios.py --live
```
```bash
.venv/bin/python -m setuhaul.cli
```
In the chat simulator: `/as DRV006` switches driver, `/time 11:00` moves the clock, `/board` shows the dock
board, `/confirm APT-…` plays the warehouse, `/escalations` shows coordinator hand-offs, `/reset` restores
the snapshot.

## Library versions

| Library | Version |
|---|---|
| Python | 3.14.6 |
| anthropic (Python SDK) | 2.14.0 |
| pytest | 9.2.0 |
| SQLite | 3.54.0 (bundled sqlite3 module) |
| Model | `claude-opus-5-5`, adaptive thinking, effort `medium` (override with `SETUHAUL_MODEL`, `SETUHAUL_EFFORT`) |

Server-side refusal fallback (`fallbacks="default"`, beta `server-side-fallback-2026-07-01`) is enabled, so a
policy decline is retried on a fallback model rather than dropping the driver's message.

## Deliverables map

| Brief deliverable | Where |
|---|---|
| 3. Working prototype | `setuhaul/` + this README |
| 4. Scenario run | `outputs/scenario_run.md` (scripted) and `outputs/scenario_run_live.md` (with `--live`) |
| 5. Integrity proof | `tests/test_concurrency.py` + the stress section of `outputs/scenario_run.md` |
| Optional scheduling tool | `setuhaul/policy.py`, section S7 of the scenario run |
| 1, 2, 6 (written) | [Product and Engineering Handbook](docs/handbook/README.md): problem discovery, requirements, design decisions and client readout |

## Results (scripted run, snapshot data)

- **Double bookings: 0.** In 100 rounds, 10 drivers each raced for one slot (hold + confirm). Every round
  had exactly one winner.
- Every scenario from the brief is covered (S1–S6), plus duplicate retries, an ambiguous shipment and a
  cancelled shipment.
- 7 of 8 scenarios were resolved without a human. The no-slot case (SHP1015) escalated with a full record.
- **Scheduler, priority policy vs first-come-first-served:** priority-weighted waiting fell from 1510 to
  1080 minutes, CRITICAL-load waiting from 105 to 45 minutes, and total waiting from 580 to 500 minutes. The
  trade-off: one deadline-bound NORMAL truck (SHP1012) goes unplaced and escalates.

## Policy numbers (all in `setuhaul/config.py`)

| Setting | Value | Why |
|---|---|---|
| Hold length | 5 min | Long enough to read three options, short enough not to block a spike |
| Warehouse confirmation SLA | 15 min | After this, `check_booking_status` flags the request as overdue, for escalation |
| ETA buffer | HIGH 30 / MEDIUM 45 / LOW 60 min | No GPS, so a vaguer ETA gets more slack |
| Heavy threshold | 25,000 kg (from RULE004) | Facility rule |
| Last new start | 21:00 (from RULE005) | Later starts escalate for manual approval |

## Known limits

- **No live Claude run has been recorded yet.** There's no API key on the build machine. The agent loop is
  tested with a scripted fake model (`tests/test_agent_loop.py`). Run `--live` with a key to record real
  transcripts.
- Warehouse confirmation is simulated: `/confirm` in the CLI, or `warehouse_respond`.
- SQLite serialises writers, which suits 20–35 messages in 30 minutes. A multi-facility deployment would
  move to Postgres and use the same pattern (`SELECT … FOR UPDATE` plus partial unique indexes).
- The scheduler is greedy and transparent, not optimal. Its comparison is in S7.
