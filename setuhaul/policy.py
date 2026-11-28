"""Optional facility scheduling tool: a transparent dispatch rule over ALL trucks at one facility.

It reads structured state only (never free text) and PROPOSES a sequence; nothing is booked. Changes to a slot a
driver was already told about still go through the agent and the driver.

Objective in plain words: get every truck that needs a new slot onto the earliest feasible dock, serving more
important and harder-to-place loads first, while never moving work already unloading or already confirmed.

Allocation order (BRD section 8):
  1. trucks unloading are fixed (never considered)      2. confirmed, still-workable appointments are kept
  3. priority CRITICAL > HIGH > NORMAL > LOW            4. physically at the gate before in transit
  5. harder to place first (reefer / heavy)             6. tighter driver deadline first
  7. earliest effective ETA (first come, first served)
"""
from __future__ import annotations

from datetime import datetime

from . import config
from .clock import hhmm, parse_ts
from .db import row, rows
from .feasibility import earliest_start, load_shipment, search


def needs_new_slot(conn, sid: str, now: datetime) -> tuple[bool, str]:
    ship = load_shipment(conn, sid)
    if ship.status in config.CLOSED_SHIPMENT_STATES or ship.status == "IN_DOCK":
        return False, "fixed or closed"
    appt = ship.current_appointment
    if not appt:
        return True, "no current appointment"
    if appt["appointment_status"] == "IN_PROGRESS":
        return False, "unloading (fixed)"
    if parse_ts(appt["slot_start_ts"]) < earliest_start(ship, now):
        return True, f"will miss {appt['dock_code']} {hhmm(appt['slot_start_ts'])}"
    return False, "current appointment still workable"


def _latest_finish(conn, sid: str):
    e = row(conn, """SELECT latest_acceptable_ts FROM driver_exceptions WHERE shipment_id = ?
                     AND latest_acceptable_ts IS NOT NULL ORDER BY reported_at DESC LIMIT 1""", (sid,))
    return parse_ts(e["latest_acceptable_ts"]) if e else None


def policy_key(conn, ship, now):
    lf = _latest_finish(conn, ship.shipment_id)
    hard = 0 if ship.required_dock_type in ("REEFER", "HEAVY") or ship.temperature_control else 1
    return (-config.PRIORITY_RANK[ship.priority], 0 if ship.at_facility else 1, hard,
            lf.isoformat() if lf else "9999", ship.effective_eta)


def fcfs_key(conn, ship, now):
    return (ship.effective_eta,)


def propose_sequence(conn, facility_id: str, now: datetime, *, rule: str = "policy",
                     shipment_ids: list[str] | None = None) -> dict:
    ids = shipment_ids or [r["shipment_id"] for r in rows(
        conn, "SELECT shipment_id FROM shipments WHERE destination_facility_id = ?", (facility_id,))]
    movers, kept = [], []
    for sid in ids:
        need, why = needs_new_slot(conn, sid, now)
        (movers if need else kept).append((sid, why))
    ships = [load_shipment(conn, sid) for sid, _ in movers]
    keyfn = policy_key if rule == "policy" else fcfs_key
    ships.sort(key=lambda s: keyfn(conn, s, now))

    # Slots held by trucks that are being moved are free for the plan (blocked overrun slots stay blocked).
    released = frozenset(load_shipment(conn, sid).current_appointment["slot_id"] for sid, _ in movers
                         if load_shipment(conn, sid).current_appointment)
    taken: set[str] = set()
    plan, unplaced = [], []
    for s in ships:
        res = search(conn, s, now, latest_finish=_latest_finish(conn, s.shipment_id), limit=500, released=released)
        choice = next((o for o in res.options if not taken.intersection(o.slot_ids)), None)
        earliest = parse_ts(res.earliest)
        if not choice:
            unplaced.append({"shipment_id": s.shipment_id, "priority": s.priority,
                             "why": res.explain_rejections() or ["no compatible dock"]})
            continue
        taken.update(choice.slot_ids)
        wait = (parse_ts(choice.start) - earliest).total_seconds() / 60
        plan.append({"shipment_id": s.shipment_id, "priority": s.priority, "dock": choice.dock_code,
                     "start": hhmm(choice.start), "end": hhmm(choice.end), "ready_at": hhmm(earliest),
                     "wait_min": round(wait), "slot_ids": choice.slot_ids})
    weighted = sum(p["wait_min"] * config.PRIORITY_RANK[p["priority"]] for p in plan)
    return {
        "rule": rule, "facility_id": facility_id, "plan": plan, "unplaced": unplaced,
        "kept_as_is": kept,
        "metrics": {
            "trucks_placed": len(plan), "trucks_unplaced": len(unplaced),
            "total_wait_min": sum(p["wait_min"] for p in plan),
            "priority_weighted_wait": weighted,
            "critical_wait_min": sum(p["wait_min"] for p in plan if p["priority"] == "CRITICAL"),
        },
    }
