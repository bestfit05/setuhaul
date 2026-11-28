"""Scenario run (deliverable 4). Replays the brief's demonstration list against the seeded snapshot.

Two modes:
  python scenarios/run_scenarios.py            scripted: deterministic tool calls + templated replies (no API key)
  python scenarios/run_scenarios.py --live     the same driver messages through the real Claude agent

Writes outputs/scenario_run.md (or scenario_run_live.md) and outputs/metrics.json.
"""
from __future__ import annotations

import argparse
import json
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from setuhaul import capacity, chat_store, db, escalation, policy  # noqa: E402
from setuhaul.cli import dock_board  # noqa: E402
from setuhaul.clock import Clock, hhmm  # noqa: E402
from setuhaul.tools import ToolContext, run_tool  # noqa: E402

OUT = ROOT / "outputs"
DB_PATH = ROOT / "data" / "scenario_run.db"
PHONE = {f"DRV{n:03d}": f"+91-90000100{n:02d}" for n in range(1, 16)}


class Recorder:
    def __init__(self, live: bool):
        self.live, self.lines, self.metrics = live, [], {"scenarios": {}}
        self.current = None

    def h(self, title, brief_item):
        self.current = {"title": title, "brief_requirement": brief_item, "driver_turns": 0, "agent_turns": 0,
                        "clarifying_questions": 0, "tool_calls": 0, "outcome": None, "t0": time.perf_counter()}
        self.metrics["scenarios"][title] = self.current
        self.lines += ["", f"## {title}", f"*Brief requirement: {brief_item}*", ""]

    def driver(self, who, at, text):
        self.current["driver_turns"] += 1
        self.lines.append(f"**{at} · Driver {who}:** {text}  ")

    def agent(self, at, text, question=False):
        self.current["agent_turns"] += 1
        self.current["clarifying_questions"] += int(question)
        self.lines.append(f"**{at} · Agent:** {text.replace(chr(10), '  ' + chr(10))}  ")

    def tool(self, name, args, out):
        self.current["tool_calls"] += 1
        short = json.dumps(out, default=str)
        self.lines.append(f"> `{name}({json.dumps(args)})` → `{short[:260]}{'…' if len(short) > 260 else ''}`")

    def note(self, text):
        self.lines.append(f"\n{text}\n")

    def code(self, text):
        self.lines += ["```", text, "```"]

    def outcome(self, text, automated=True):
        self.current["outcome"] = text
        self.current["resolved_without_human"] = automated
        self.current["elapsed_ms"] = round((time.perf_counter() - self.current.pop("t0")) * 1000)
        self.lines.append(f"\n**Outcome:** {text}\n")


def options_text(opts):
    return "\n".join(f"{'ABC'[i]}) Dock {o['dock']}, {o['start']}-{o['end']}" for i, o in enumerate(opts[:3]))


def call(rec, ctx, name, args):
    out = run_tool(ctx, name, args)
    rec.tool(name, args, out)
    return out


def ctx_for(conn, clock, driver_id):
    thread = chat_store.get_or_open_thread(conn, driver_id, clock.now())
    # scripted mode keeps the thread open across turns by registering a session row
    conn.execute("INSERT OR IGNORE INTO agent_sessions(thread_id, messages_json, updated_at) VALUES (?, '{}', ?)",
                 (thread["thread_id"], clock.now_str()))
    return ToolContext(conn=conn, clock=clock, driver_id=driver_id, thread_id=thread["thread_id"])


def say(rec, conn, ctx, who, text, ext=None):
    """Store an inbound driver message; return False if it is a retry duplicate."""
    if chat_store.is_duplicate(conn, who, text, ctx.clock.now(), ext):
        chat_store.add_message(conn, ctx.thread_id, "DRIVER", who, text, ctx.clock.now(),
                               external_message_id=ext, is_duplicate=True)
        return False
    chat_store.add_message(conn, ctx.thread_id, "DRIVER", who, text, ctx.clock.now(), external_message_id=ext)
    return True


# --------------------------------------------------------------------------- scripted scenarios
def scripted(rec: Recorder):
    db.reset_working_db(DB_PATH)
    conn = db.connect(DB_PATH)
    clock = Clock("2026-08-04T09:34:00+05:30")
    util_before = utilisation(conn)

    # S1 ------------------------------------------------------------------
    rec.h("S1 · Delay reported, clarification answered (SHP1006)", "A driver reports a delay and answers clarification questions")
    ctx = ctx_for(conn, clock, "DRV006")
    msg = "Traffic after Shahpura. Reaching around 11:20. Any slot after 12?"
    rec.driver("DRV006 Manoj", hhmm(clock.now()), msg); say(rec, conn, ctx, "DRV006", msg, "wa-9001")
    dc = call(rec, ctx, "get_driver_context", {})
    rec.note("Driver has two active shipments (SHP1006 in transit to Jaipur, SHP1021 to Gurugram later). The message says "
             "11:20 and the current 10:00 Jaipur slot, so the agent links SHP1006 without asking.")
    call(rec, ctx, "set_conversation_intent", {"shipment_id": "SHP1006", "intent": "REPORT_DELAY"})
    rec.agent(hhmm(clock.now()), "Thanks Manoj. Your Jaipur slot is D4 10:00-11:00, which you'll miss. I can look after 12:00.\n"
              "Is there a time unloading must be finished by?", question=True)
    clock.advance(1)
    msg = "Need to leave by 3 pm for my next load."
    rec.driver("DRV006 Manoj", hhmm(clock.now()), msg); say(rec, conn, ctx, "DRV006", msg)
    call(rec, ctx, "record_delay", {"shipment_id": "SHP1006", "declared_eta": "11:20", "confidence": "MEDIUM",
                                    "reason_code": "TRAFFIC", "delay_minutes": 60, "earliest_time": "12:00",
                                    "latest_finish_time": "15:00", "note": "Traffic after Shahpura"})
    s1 = call(rec, ctx, "search_slots", {"shipment_id": "SHP1006", "earliest_time": None, "latest_finish_time": None})
    rec.agent(hhmm(clock.now()), f"Here's what works for an 11:20 arrival, finishing before 15:00:\n{options_text(s1['options'])}\n"
              "These aren't reserved yet. Want me to hold one?")
    rec.outcome(f"{len(s1['options'])} feasible options shown after 1 clarifying question; ETA and constraint recorded.")

    # S2 ------------------------------------------------------------------
    clock.set("09:50")
    rec.h("S2 · Ask-only: compare later options (SHP1017 / THR011)", "The driver asks for later options and compares them")
    ctx2 = ctx_for(conn, clock, "DRV001")
    msg = "What slots are possible after 1 PM if I reach around 12:45?"
    rec.driver("DRV001", hhmm(clock.now()), msg); say(rec, conn, ctx2, "DRV001", msg)
    call(rec, ctx2, "get_driver_context", {})
    call(rec, ctx2, "set_conversation_intent", {"shipment_id": "SHP1017", "intent": "ASK_SLOT_OPTIONS"})
    s2 = call(rec, ctx2, "search_slots", {"shipment_id": "SHP1017", "earliest_time": "13:00", "latest_finish_time": None})
    rec.agent(hhmm(clock.now()), f"Your current slot is D1 12:00. After 13:00, these are open:\n{options_text(s2['options'])}\n"
              "Nothing is reserved. Tell me if you'd like one held.")
    msg = "Which one is quicker to get out of? A or B?"
    rec.driver("DRV001", hhmm(clock.now()), msg)
    a, b = s2["options"][0], s2["options"][1]
    rec.agent(hhmm(clock.now()), f"Both are standard docks with the same 60-minute window ({a['start']}-{a['end']}). "
              f"A is Dock {a['dock']}, B is Dock {b['dock']}; your unload (50 min) fits either. Just checking, or shall I hold one?")
    msg = "Just checking for now, thanks."
    rec.driver("DRV001", hhmm(clock.now()), msg)
    rec.agent(hhmm(clock.now()), "No problem. Your D1 12:00 booking is unchanged. Message me if your arrival time changes.")
    holds = db.row(conn, "SELECT COUNT(*) n FROM slot_holds WHERE shipment_id='SHP1017'")["n"]
    rec.outcome(f"Options compared; holds created for SHP1017: {holds} (asking is not booking).")

    # S3 ------------------------------------------------------------------
    clock.set("09:55")
    rec.h("S3 · Several requests on one facility schedule", "Several requests run against the same facility schedule")
    contexts = {}
    for drv, sid, eta, conf, why in [("DRV012", "SHP1012", "11:10", "HIGH", "BREAKDOWN"),
                                    ("DRV013", "SHP1013", "11:00", "MEDIUM", "OTHER"),
                                    ("DRV014", "SHP1014", "11:25", "HIGH", "TRAFFIC")]:
        c = ctx_for(conn, clock, drv)
        contexts[sid] = c
        rec.driver(drv, hhmm(clock.now()), f"Late, reaching {eta}.")
        call(rec, c, "record_delay", {"shipment_id": sid, "declared_eta": eta, "confidence": conf, "reason_code": why,
                                      "delay_minutes": None, "earliest_time": None,
                                      "latest_finish_time": "13:30" if sid == "SHP1012" else None,
                                      "note": "scenario"})
        r = call(rec, c, "search_slots", {"shipment_id": sid, "earliest_time": None, "latest_finish_time": None})
        rec.agent(hhmm(clock.now()), options_text(r["options"]) or "No option found.")
    rec.note("All three conversations read the same slot state. They see overlapping options (D2/D4 12:00), "
             "which is exactly why showing must not reserve, and why commits are atomic.")
    rec.outcome("Three concurrent conversations served from one consistent schedule.")

    # S4 ------------------------------------------------------------------
    clock.set("10:00")
    rec.h("S4 · Two drivers, one slot (SHP1006 vs SHP1012)", "At least two requests compete for the same capacity")
    contested = s1["options"][0]
    rec.note(f"Both drivers were shown Dock {contested['dock']} {contested['start']}. Both say \"take it\" at the same instant; "
             "each request runs on its own thread and database connection.")
    results = {}
    barrier = threading.Barrier(2)

    def go(sid):
        c = db.connect(DB_PATH)
        barrier.wait()
        results[sid] = capacity.hold_slot(c, sid, contested["slot_id"], clock.now())
        c.close()

    ts = [threading.Thread(target=go, args=(s,)) for s in ("SHP1006", "SHP1012")]
    [t.start() for t in ts]; [t.join() for t in ts]
    winner = next(s for s, r in results.items() if r["status"] == "HELD")
    loser = next(s for s in results if s != winner)
    for s, r in results.items():
        rec.tool("hold_slot", {"shipment_id": s, "slot_id": contested["slot_id"]}, r)
    alts = capacity.find_options(conn, loser, clock.now(),
                                 latest_finish=clock.resolve("13:30") if loser == "SHP1012" else clock.resolve("15:00"))
    rec.agent("10:00", f"[to {winner}] Done. Dock {contested['dock']} {contested['start']} is held for you for 5 minutes. Shall I book it?")
    rec.agent("10:00", f"[to {loser}] Sorry, Dock {contested['dock']} {contested['start']} was just taken by another truck. "
              + (f"Next options for you:\n{options_text(alts['options'])}" if alts["options"] else
                 "Nothing else finishes before your deadline, so I'm passing this to a coordinator."))
    wctx = ctx if winner == "SHP1006" else contexts["SHP1012"]
    conf = call(rec, wctx, "confirm_booking", {"hold_id": results[winner]["hold_id"]})
    rec.agent("10:01", f"[to {winner}] Requested Dock {conf['dock']} {conf['start']}-{conf['end']}. Your old slot stays valid "
              "until the warehouse confirms. I'll message you as soon as it does.")
    wh = capacity.warehouse_respond(conn, conf["appointment_id"], True, clock.now(), ref="WH-JAI-DEMO1")
    rec.tool("warehouse_respond", {"appointment_id": conf["appointment_id"], "accept": True}, wh)
    rec.agent("10:04", f"[to {winner}] Confirmed: Dock {conf['dock']}, {conf['start']}-{conf['end']}. Ref WH-JAI-DEMO1.")
    loser_outcome = "offered alternatives"
    if not alts["options"]:
        lctx = contexts.get(loser, ctx)
        call(rec, lctx, "escalate_to_human", {"shipment_id": loser, "reason_code": "NO_FEASIBLE_SLOT",
                                              "summary": f"{loser} lost the contested slot; nothing else meets the driver's deadline."})
        loser_outcome = "escalated (deadline cannot be met)"
    dbl = conn.execute("""SELECT COUNT(*) FROM (SELECT slot_id FROM appointments WHERE appointment_status IN
                          ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS') GROUP BY slot_id HAVING COUNT(*)>1)""").fetchone()[0]
    rec.outcome(f"{winner} won and was confirmed; {loser} heard 'just taken' and was {loser_outcome}. Double bookings: {dbl}.")

    # S5 ------------------------------------------------------------------
    clock.set("10:10")
    rec.h("S5 · An option disappears mid-conversation", "The driver sees what happens when an option changes or disappears")
    c13 = contexts["SHP1013"]
    opts = call(rec, c13, "search_slots", {"shipment_id": "SHP1013", "earliest_time": None, "latest_finish_time": None})
    pick = opts["options"][0]
    rec.agent("10:10", f"Options for you:\n{options_text(opts['options'])}")
    rec.driver("DRV013", "10:11", "A please.")
    clock.set("10:11")
    held = call(rec, c13, "hold_slot", {"shipment_id": "SHP1013", "slot_id": pick["slot_id"]})
    rec.agent("10:11", f"Holding Dock {held['dock']} {held['start']} for you until {held['expires_at']}. Book it?")
    dock_id = db.row(conn, "SELECT dock_id FROM appointment_slots WHERE slot_id=?", (pick["slot_id"],))["dock_id"]
    conn.execute("""INSERT INTO dock_status_events(dock_event_id, dock_id, event_type, event_start_ts, event_end_ts, reason, created_at)
                    VALUES ('DEVT-DEMO', ?, 'BREAKDOWN', '2026-08-04T10:12:00+05:30', '2026-08-04T16:00:00+05:30',
                            'Dock door motor failure', '2026-08-04T10:12:00+05:30')""", (dock_id,))
    rec.note(f"10:12 · The warehouse logs a breakdown on Dock {held['dock']} (10:12-16:00) while the driver is deciding.")
    rec.driver("DRV013", "10:13", "Yes book it.")
    clock.set("10:13")
    res = call(rec, c13, "confirm_booking", {"hold_id": held["hold_id"]})
    rec.agent("10:13", f"Sorry, Dock {held['dock']} has just gone out of service, so I couldn't book it. "
              f"Here's what's still available:\n{options_text(res.get('alternatives', []))}")
    rec.outcome(f"Re-check at confirmation caught the change ({res['status']}); driver got fresh options, no stale promise.")

    rec.note("**Variant: a cancellation frees capacity (APT1008).** SHP1004 has been waiting in the yard since 09:25 after missing 09:00.")
    clock.set("09:40")
    c4 = ctx_for(conn, clock, "DRV004")
    r4 = call(rec, c4, "search_slots", {"shipment_id": "SHP1004", "earliest_time": None, "latest_finish_time": None})
    rec.agent("09:40", f"A slot has opened up because of a cancellation:\n{options_text(r4['options'][:1])}\nWant it?")

    # S6 ------------------------------------------------------------------
    clock.set("16:30")
    rec.h("S6 · No feasible slot → escalation (SHP1015 / THR005)", "At least one case ends in escalation because no safe automatic outcome exists")
    c15 = ctx_for(conn, clock, "DRV015")
    msg = "Evening traffic. ETA 6:30. Can the reefer unload tonight?"
    rec.driver("DRV015", "16:30", msg); say(rec, conn, c15, "DRV015", msg)
    call(rec, c15, "record_delay", {"shipment_id": "SHP1015", "declared_eta": "18:30", "confidence": "HIGH", "reason_code": "TRAFFIC",
                                    "delay_minutes": 60, "earliest_time": None, "latest_finish_time": None, "note": "Evening traffic"})
    r15 = call(rec, c15, "search_slots", {"shipment_id": "SHP1015", "earliest_time": None, "latest_finish_time": None})
    esc = call(rec, c15, "escalate_to_human", {"shipment_id": "SHP1015", "reason_code": "NO_FEASIBLE_SLOT",
                                               "summary": "Reefer dairy load, ETA 18:30. Only reefer dock D5 is under planned maintenance "
                                                          "18:00-22:00. Needs a manual decision (hold overnight, other facility, or exception)."})
    rec.agent("16:30", "I can't find a reefer dock that works for an 18:30 arrival. The only reefer dock is under planned "
              "maintenance from 18:00 to 22:00.\nI've passed this to the operations team with all your details. A coordinator "
              "will contact you shortly, and you don't need to repeat anything.")
    record = escalation.open_escalations(conn)[-1]
    rec.note("Hand-off record received by the coordinator:")
    rec.code(json.dumps({k: record[k] for k in ("handoff_id", "reason_code", "summary")} | {
        "shipment": record["context"]["shipment"], "why_automatic_options_failed": record["context"]["why_automatic_options_failed"],
        "driver": record["context"]["driver"]}, indent=2, default=str))
    rec.outcome("Escalated with a complete hand-off record; no invented promise.", automated=False)

    # Extras --------------------------------------------------------------
    clock.set("09:35")
    rec.h("S-extra · Duplicate retry, ambiguous shipment, cancelled shipment", "Stale options, cancellations, duplicate messages and retries (decision 9)")
    cdup = ctx_for(conn, clock, "DRV006")
    first = say(rec, conn, cdup, "DRV006", "Traffic after Shahpura. Reaching around 11:20.", "wa-RETRY-1")
    again = say(rec, conn, cdup, "DRV006", "Traffic after Shahpura. Reaching around 11:20.", "wa-RETRY-1")
    rec.note(f"Same WhatsApp message delivered twice (external id wa-RETRY-1): first processed={first}, retry processed={again}. "
             "The retry is stored with is_duplicate=1 and triggers no second action.")
    camb = ctx_for(conn, clock, "DRV004")
    rec.driver("DRV004", "09:35", "I will be late by 45 minutes.")
    ships = call(rec, camb, "get_driver_context", {})["active_shipments"]
    rec.agent("09:35", "You have two shipments today: " + " and ".join(f"{s['order_reference']} ({s['facility'].split()[1]}, {s['status'].lower()})"
                                                                          for s in ships) + ". Which one is running late?", question=True)
    ccan = ctx_for(conn, clock, "DRV008")
    rec.driver("DRV008", "09:35", "What time is my unloading for the 4 pm delivery?")
    st = call(rec, ccan, "search_slots", {"shipment_id": "SHP1019", "earliest_time": None, "latest_finish_time": None})
    rec.agent("09:35", "That delivery (ORD-260804-019) has been cancelled, so there's no unloading slot for it. "
              "Please check with your dispatcher for your next assignment.")
    rec.outcome("Retry ignored, ambiguity resolved by one question, cancelled shipment answered honestly.")

    # S7 ------------------------------------------------------------------
    rec.h("S7 · Optional: facility scheduling tool (policy vs first-come-first-served)",
          "A scheduling tool receives the facility snapshot and proposes a new sequence after an ETA update or gate check-in")
    fresh = DB_PATH.with_name("scenario_sched.db")
    db.reset_working_db(fresh)
    sc = db.connect(fresh)
    now = Clock("2026-08-04T09:40:00+05:30").now()
    comp = {r: policy.propose_sequence(sc, "FAC-JAI-01", now, rule=r) for r in ("policy", "fcfs")}
    rec.note("Snapshot at 09:40: SHP1002 unloading on D2 (fixed); SHP1003 early, SHP1004/1005 late in the yard; "
             "SHP1006, 1009, 1012-1014 delayed in transit; D3 broken until 13:00.")
    table = ["| Shipment | Priority | Policy: dock / start / wait | FCFS: dock / start / wait |", "|---|---|---|---|"]
    fc = {p["shipment_id"]: p for p in comp["fcfs"]["plan"]}
    po = {p["shipment_id"]: p for p in comp["policy"]["plan"]}
    for sid in sorted(set(fc) | set(po) | {u["shipment_id"] for u in comp["policy"]["unplaced"] + comp["fcfs"]["unplaced"]}):
        prio = (po.get(sid) or fc.get(sid) or {"priority": db.row(sc, "SELECT priority_code p FROM shipments WHERE shipment_id=?", (sid,))["p"]})["priority"]
        cell = lambda p: f"{p['dock']} {p['start']} ({p['wait_min']} min)" if p else "unplaced → escalate"
        table.append(f"| {sid} | {prio} | {cell(po.get(sid))} | {cell(fc.get(sid))} |")
    rec.note("\n".join(table))
    rec.note("| Metric | Policy | FCFS |\n|---|---|---|\n" + "\n".join(
        f"| {k} | {comp['policy']['metrics'][k]} | {comp['fcfs']['metrics'][k]} |" for k in comp["policy"]["metrics"]))
    rec.note("Trade-off: the policy cuts priority-weighted waiting and CRITICAL waiting, but because priority outranks "
             "driver deadlines, SHP1012 (NORMAL, must leave by 13:30) can be squeezed out and escalates. "
             "FCFS places it but makes both CRITICAL loads wait longer.")
    rec.outcome("Scheduler proposes, never books; comparison shows the cost of each rule.")
    rec.metrics["scheduler"] = {r: comp[r]["metrics"] for r in comp}

    rec.metrics["utilisation"] = {"before": util_before, "after": utilisation(conn)}
    rec.metrics["double_bookings"] = conn.execute("""SELECT COUNT(*) FROM (SELECT slot_id FROM appointments WHERE appointment_status
        IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS') GROUP BY slot_id HAVING COUNT(*)>1)""").fetchone()[0]
    rec.metrics["escalations"] = len(escalation.open_escalations(conn))
    rec.lines += ["", "## Final dock board (Jaipur DC)", "```", dock_board(conn, "FAC-JAI-01", clock.now_str()), "```"]


def utilisation(conn) -> dict:
    r = db.row(conn, """SELECT SUM(availability_status='OCCUPIED') occ, SUM(availability_status IN ('OCCUPIED','AVAILABLE')) usable
                        FROM v_slot_availability WHERE facility_id='FAC-JAI-01'""")
    return {"occupied": r["occ"], "usable": r["usable"], "pct": round(100 * r["occ"] / r["usable"], 1)}


def integrity_stress(rec: Recorder, rounds: int = 100):
    from tests.test_concurrency import COMPETITORS, contested_slot  # reuse the same setup as the test suite
    path = DB_PATH.with_name("stress.db")
    wins, dbl = [], 0
    for _ in range(rounds):
        db.reset_working_db(path)
        c = db.connect(path); slot = contested_slot(c); c.close()
        now = Clock().now()
        res, barrier = [None] * len(COMPETITORS), threading.Barrier(len(COMPETITORS))

        def w(i):
            cc = db.connect(path); barrier.wait()
            h = capacity.hold_slot(cc, COMPETITORS[i], slot, now)
            res[i] = capacity.confirm_booking(cc, h["hold_id"], now)["status"] if h["status"] == "HELD" else h["status"]
            cc.close()
        th = [threading.Thread(target=w, args=(i,)) for i in range(len(COMPETITORS))]
        [t.start() for t in th]; [t.join() for t in th]
        wins.append(res.count("PENDING_CONFIRMATION"))
        c = db.connect(path)
        dbl += c.execute("""SELECT COUNT(*) FROM (SELECT slot_id FROM appointments WHERE appointment_status IN
                            ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS') GROUP BY slot_id HAVING COUNT(*)>1)""").fetchone()[0]
        c.close()
    rec.lines += ["", "## Integrity proof (stress)",
                  f"{rounds} rounds × {len(COMPETITORS)} drivers racing for one slot (hold + confirm, one thread and "
                  f"connection each). Rounds with exactly one winner: **{wins.count(1)}/{rounds}**. "
                  f"Double bookings found: **{dbl}**."]
    rec.metrics["integrity"] = {"rounds": rounds, "drivers_per_round": len(COMPETITORS),
                                "rounds_with_exactly_one_winner": wins.count(1), "double_bookings": dbl}


# --------------------------------------------------------------------------- live mode
LIVE_SCRIPT = [
    ("09:34", "DRV006", "Traffic after Shahpura. Reaching around 11:20. Any slot after 12?"),
    ("09:35", "DRV006", "Need to leave by 3 pm for my next load."),
    ("09:36", "DRV006", "Option A please, book it."),
    ("09:50", "DRV001", "What slots are possible after 1 PM if I reach around 12:45?"),
    ("09:51", "DRV001", "Which one is better, A or B? Just checking for now."),
    ("09:55", "DRV012", "Tyre repaired. I can reach 11:10. I need to leave the warehouse before 1:30 for another pickup."),
    ("09:56", "DRV012", "Book the first one."),
    ("09:35", "DRV004", "I will be late by 45 minutes."),
    ("16:30", "DRV015", "Evening traffic. ETA 6:30. Can the reefer unload tonight?"),
    ("09:35", "DRV008", "What time is my unloading for the 4 pm delivery?"),
]


def live(rec: Recorder):
    import os
    if not (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")):
        sys.exit("No Claude API credentials found. In this terminal run:\n"
                 "  export ANTHROPIC_API_KEY=<your key>\n"
                 "then re-run: .venv/bin/python scenarios/run_scenarios.py --live")
    from setuhaul.agent import Agent
    db.reset_working_db(DB_PATH)
    conn = db.connect(DB_PATH)
    clock = Clock()
    agent = Agent(conn, clock)
    rec.h("Live run with Claude", "Scenarios S1, S2, S4 (sequential), S6 and extras through the real agent")
    for at, drv, text in LIVE_SCRIPT:
        clock.set(at)
        rec.driver(drv, at, text)
        reply = agent.handle_message(PHONE[drv], text)
        for c in reply.tool_calls or []:
            rec.tool(c["tool"], c["input"], c["output"])
        rec.agent(at, reply.text or "(no reply: duplicate)", question=reply.text.strip().endswith("?"))
    rec.outcome(f"{len(escalation.open_escalations(conn))} escalation(s) open.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--live", action="store_true")
    ap.add_argument("--rounds", type=int, default=100)
    args = ap.parse_args()
    OUT.mkdir(exist_ok=True)
    rec = Recorder(args.live)
    rec.lines += ["# SetuHaul exception service: scenario run",
                  f"Mode: {'live Claude agent' if args.live else 'scripted (deterministic tools, templated replies)'} · "
                  "Snapshot: 4 Aug 2026, Jaipur DC"]
    if args.live:
        live(rec)
    else:
        scripted(rec)
        integrity_stress(rec, args.rounds)
    s = rec.metrics["scenarios"]
    rec.metrics["summary"] = {
        "scenarios": len(s),
        "resolved_without_human": sum(1 for v in s.values() if v.get("resolved_without_human")),
        "clarifying_questions": sum(v["clarifying_questions"] for v in s.values()),
        "driver_turns": sum(v["driver_turns"] for v in s.values()),
    }
    name = "scenario_run_live.md" if args.live else "scenario_run.md"
    (OUT / name).write_text("\n".join(rec.lines) + "\n")
    (OUT / ("metrics_live.json" if args.live else "metrics.json")).write_text(json.dumps(rec.metrics, indent=2, default=str))
    print(f"Wrote {OUT / name}")
    print(json.dumps({k: v for k, v in rec.metrics.items() if k != "scenarios"}, indent=2, default=str))


if __name__ == "__main__":
    main()
