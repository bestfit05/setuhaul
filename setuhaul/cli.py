"""Interactive chat simulator: play several drivers, the warehouse, and watch the dock board change.

Run:  python -m setuhaul.cli            (needs ANTHROPIC_API_KEY for the agent)
Commands:
  /as DRV006            switch to a driver (or /as +91-9000010006)
  /time 11:00           set the simulated clock;  /wait 6  advances 6 minutes
  /board [FAC-JAI-01]   show the dock board
  /pending              list requests waiting for the warehouse
  /confirm APT-XXXX     warehouse confirms   |  /reject APT-XXXX [reason]
  /escalations          open hand-offs for coordinators
  /reset                restore the seed snapshot
  /quit
"""
from __future__ import annotations

import json
import sys

from . import capacity, db, escalation
from .clock import Clock, hhmm
from .db import rows

BOARD_SYMBOL = {"OCCUPIED": "##", "BLOCKED": "xx", "CLOSED": "--", "AVAILABLE": "  "}


def dock_board(conn, facility_id: str = "FAC-JAI-01", now_str: str | None = None) -> str:
    slots = rows(conn, """SELECT v.dock_code, v.dock_type, v.slot_start_ts, v.availability_status, v.slot_id,
                                 (SELECT a.shipment_id FROM appointments a WHERE a.slot_id = v.slot_id
                                  AND a.appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')) AS shp,
                                 (SELECT a.appointment_status FROM appointments a WHERE a.slot_id = v.slot_id
                                  AND a.appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')) AS st,
                                 (SELECT h.shipment_id FROM slot_holds h WHERE h.slot_id = v.slot_id
                                  AND h.hold_status = 'ACTIVE' AND h.expires_at > ?) AS held
                          FROM v_slot_availability v WHERE v.facility_id = ? ORDER BY v.dock_code, v.slot_start_ts""",
                 (now_str or "", facility_id))
    by_dock: dict[str, list] = {}
    for s in slots:
        by_dock.setdefault(f"{s['dock_code']} {s['dock_type'][:3]}", []).append(s)
    hours = sorted({hhmm(s["slot_start_ts"]) for s in slots})
    lines = ["          " + " ".join(h.ljust(7) for h in hours)]
    for dock, ss in by_dock.items():
        cells = {hhmm(s["slot_start_ts"]): s for s in ss}
        out = []
        for h in hours:
            s = cells.get(h)
            if not s:
                out.append("".ljust(7))
            elif s["held"]:
                out.append(f"H{s['held'][-4:]}".ljust(7))
            elif s["shp"]:
                mark = {"PENDING_CONFIRMATION": "?", "IN_PROGRESS": "*"}.get(s["st"], "")
                out.append(f"{s['shp'][-4:]}{mark}".ljust(7))
            else:
                out.append(f"[{BOARD_SYMBOL[s['availability_status']]}]".ljust(7))
        lines.append(f"{dock:<10}" + " ".join(out))
    lines.append("legend: 1006 = booked (SHP1006), ? pending warehouse, * unloading, H = held, [xx] blocked, [  ] open")
    return "\n".join(lines)


def main() -> None:
    from .agent import Agent

    conn = db.connect()
    clock = Clock()
    agent = Agent(conn, clock)
    phone = "+91-9000010006"
    print(__doc__)
    print(f"Clock: {hhmm(clock.now())} IST, acting as {phone}")
    while True:
        try:
            line = input(f"[{hhmm(clock.now())} {phone[-4:]}] > ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not line:
            continue
        if line.startswith("/"):
            cmd, *args = line.split()
            if cmd == "/quit":
                break
            elif cmd == "/as":
                who = args[0]
                if who.upper().startswith("DRV"):
                    r = db.row(conn, "SELECT phone FROM drivers WHERE driver_id = ?", (who.upper(),))
                    phone = r["phone"] if r else phone
                else:
                    phone = who
                print(f"Now acting as {phone}")
            elif cmd == "/time":
                clock.set(args[0])
            elif cmd == "/wait":
                clock.advance(float(args[0]))
            elif cmd == "/board":
                print(dock_board(conn, args[0] if args else "FAC-JAI-01", clock.now_str()))
            elif cmd == "/pending":
                for p in rows(conn, "SELECT appointment_id, shipment_id, booked_at FROM appointments "
                                    "WHERE appointment_status = 'PENDING_CONFIRMATION'"):
                    print(p)
            elif cmd in ("/confirm", "/reject"):
                print(capacity.warehouse_respond(conn, args[0], cmd == "/confirm", clock.now(),
                                                 reason=" ".join(args[1:]) or None))
            elif cmd == "/escalations":
                for e in escalation.open_escalations(conn):
                    print(json.dumps(e, indent=2, default=str))
            elif cmd == "/reset":
                conn.close()
                db.reset_working_db()
                conn = db.connect()
                agent = Agent(conn, clock)
                print("Seed snapshot restored.")
            else:
                print("Unknown command")
            continue
        try:
            reply = agent.handle_message(phone, line)
        except Exception as e:  # most often: no API credentials configured
            import anthropic
            if isinstance(e, (anthropic.AuthenticationError, anthropic.PermissionDeniedError)) or "api_key" in str(e).lower():
                print("Claude API credentials missing or invalid. Set ANTHROPIC_API_KEY and retry. "
                      "Slash commands (/board, /confirm, ...) still work.")
                continue
            raise
        if reply.duplicate:
            print("(duplicate message ignored)")
        else:
            for c in reply.tool_calls or []:
                print(f"   · {c['tool']}({json.dumps(c['input'])}) -> {str(c['output'])[:160]}")
            print(f"Agent: {reply.text}")


if __name__ == "__main__":
    sys.exit(main())
