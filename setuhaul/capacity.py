"""Capacity layer: hold -> request -> confirm -> release. Every state change is one atomic transaction.

State model (BRD section 6.3):
  AVAILABLE --hold_slot--> HELD (expires after HOLD_TTL_MIN)
  HELD --confirm_booking--> PENDING_CONFIRMATION (new appointment, is_current=0; old appointment kept)
  PENDING_CONFIRMATION --warehouse_respond(accept)--> CONFIRMED (new becomes current, old cancelled)
  PENDING_CONFIRMATION --warehouse_respond(reject)--> REJECTED (old appointment untouched)
  HELD --timeout / release_hold--> EXPIRED / RELEASED

A driver never loses a valid booking until the replacement is confirmed by the warehouse.
Two drivers can never both hold or book one slot: the check runs inside BEGIN IMMEDIATE, and the partial
unique indexes (ux_active_hold_per_slot, ux_active_appointment_per_slot) reject any second claim even if a
bug skipped the check.
"""
from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta

from . import config
from .clock import fmt_ts, hhmm, parse_ts
from .db import audit, new_id, row, rows, write_txn
from .feasibility import RULE_TEXT, check_slot_by_id, load_shipment, search


class CapacityError(Exception):
    pass


def _expire_stale_holds(conn: sqlite3.Connection, now_str: str) -> int:
    cur = conn.execute("""UPDATE slot_holds SET hold_status = 'EXPIRED', closed_at = ?
                          WHERE hold_status = 'ACTIVE' AND expires_at <= ?""", (now_str, now_str))
    return cur.rowcount


def option_view(chk) -> dict:
    return {
        "slot_id": chk.slot_id,
        "dock": chk.dock_code,
        "dock_type": chk.dock_type,
        "start": hhmm(chk.start),
        "end": hhmm(chk.end),
        "uses_two_slots": len(chk.slot_ids) > 1,
    }


def find_options(conn, shipment_id: str, now: datetime, *, driver_earliest: datetime | None = None,
                 latest_finish: datetime | None = None, limit: int = config.MAX_OPTIONS) -> dict:
    ship = load_shipment(conn, shipment_id)
    if not ship:
        raise CapacityError(f"Unknown shipment {shipment_id}")
    if ship.status in config.CLOSED_SHIPMENT_STATES:
        return {"shipment_id": shipment_id, "options": [], "reason": f"Shipment is {ship.status}; nothing to book."}
    res = search(conn, ship, now, driver_earliest=driver_earliest, latest_finish=latest_finish, limit=limit)
    return {
        "shipment_id": shipment_id,
        "searched_from": hhmm(res.earliest),
        "compatible_docks": res.compatible_docks,
        "options": [option_view(o) for o in res.options],
        "why_other_slots_failed": res.explain_rejections(),
        "note": "Options are NOT reserved until hold_slot succeeds.",
    }


def hold_slot(conn, shipment_id: str, slot_id: str, now: datetime, *, thread_id: str | None = None,
              driver_earliest: datetime | None = None, latest_finish: datetime | None = None,
              actor: str = "agent") -> dict:
    now_str = fmt_ts(now)
    expires = fmt_ts(now + timedelta(minutes=config.HOLD_TTL_MIN))
    try:
        with write_txn(conn):
            _expire_stale_holds(conn, now_str)
            ship = load_shipment(conn, shipment_id)
            if not ship:
                raise CapacityError(f"Unknown shipment {shipment_id}")
            chk = check_slot_by_id(conn, ship, slot_id, now, driver_earliest=driver_earliest,
                                   latest_finish=latest_finish)
            if not chk.feasible:
                status = "SLOT_TAKEN" if "F10" in chk.failed else "NOT_FEASIBLE"
                return {"status": status, "slot_id": slot_id,
                        "reasons": [RULE_TEXT[c] for c in chk.failed]}
            # One live hold per shipment: picking a new option releases the previous hold.
            conn.execute("""UPDATE slot_holds SET hold_status = 'RELEASED', closed_at = ?
                            WHERE shipment_id = ? AND hold_status = 'ACTIVE'""", (now_str, shipment_id))
            hold_id = new_id("HOLD")
            for sid in chk.slot_ids:
                conn.execute("""INSERT INTO slot_holds(hold_id, slot_id, shipment_id, thread_id, hold_status,
                                created_at, expires_at) VALUES (?,?,?,?, 'ACTIVE', ?, ?)""",
                             (hold_id, sid, shipment_id, thread_id, now_str, expires))
            audit(conn, now_str, actor, "HOLD", {"hold_id": hold_id, "shipment_id": shipment_id, "slots": chk.slot_ids})
    except sqlite3.IntegrityError:
        # The unique index caught a concurrent claim that slipped past the check.
        return {"status": "SLOT_TAKEN", "slot_id": slot_id, "reasons": [RULE_TEXT["F10"]]}
    return {"status": "HELD", "hold_id": hold_id, "slot_id": slot_id, "dock": chk.dock_code,
            "start": hhmm(chk.start), "end": hhmm(chk.end), "expires_at": hhmm(expires),
            "hold_minutes": config.HOLD_TTL_MIN}


def release_hold(conn, hold_id: str, now: datetime, actor: str = "agent") -> dict:
    now_str = fmt_ts(now)
    with write_txn(conn):
        n = conn.execute("""UPDATE slot_holds SET hold_status = 'RELEASED', closed_at = ?
                            WHERE hold_id = ? AND hold_status = 'ACTIVE'""", (now_str, hold_id)).rowcount
        audit(conn, now_str, actor, "RELEASE", {"hold_id": hold_id, "rows": n})
    return {"status": "RELEASED" if n else "NOTHING_TO_RELEASE", "hold_id": hold_id}


def confirm_booking(conn, hold_id: str, now: datetime, *, actor: str = "agent",
                    latest_finish: datetime | None = None) -> dict:
    """Driver said yes. Re-check feasibility, then create a PENDING_CONFIRMATION appointment."""
    now_str = fmt_ts(now)
    try:
        with write_txn(conn):
            holds = rows(conn, "SELECT * FROM slot_holds WHERE hold_id = ? ORDER BY hold_row_id", (hold_id,))
            if not holds:
                return {"status": "UNKNOWN_HOLD", "hold_id": hold_id}
            if holds[0]["hold_status"] != "ACTIVE" or holds[0]["expires_at"] <= now_str:
                conn.execute("""UPDATE slot_holds SET hold_status = 'EXPIRED', closed_at = ?
                                WHERE hold_id = ? AND hold_status = 'ACTIVE'""", (now_str, hold_id))
                return {"status": "HOLD_EXPIRED", "hold_id": hold_id,
                        "message": "The hold lapsed before confirmation. Search again."}
            shipment_id, primary_slot = holds[0]["shipment_id"], holds[0]["slot_id"]
            ship = load_shipment(conn, shipment_id)
            # Re-check: the world may have changed since the option was shown (breakdown, cancellation...).
            chk = check_slot_by_id(conn, ship, primary_slot, now, own_hold_id=hold_id, latest_finish=latest_finish)
            if not chk.feasible or set(chk.slot_ids) != {h["slot_id"] for h in holds}:
                conn.execute("""UPDATE slot_holds SET hold_status = 'RELEASED', closed_at = ?
                                WHERE hold_id = ?""", (now_str, hold_id))
                return {"status": "NO_LONGER_FEASIBLE", "hold_id": hold_id,
                        "reasons": [RULE_TEXT[c] for c in chk.failed] or ["slot layout changed"]}
            # Withdraw any earlier unconfirmed chat request for this shipment, it is superseded.
            conn.execute("""UPDATE appointments SET appointment_status = 'CANCELLED', cancelled_at = ?,
                            cancellation_reason = 'Superseded by a newer driver request', updated_at = ?
                            WHERE shipment_id = ? AND is_current = 0 AND appointment_status = 'PENDING_CONFIRMATION'""",
                         (now_str, now_str, shipment_id))
            old = ship.current_appointment
            appt_id = new_id("APT")
            conn.execute("""INSERT INTO appointments(appointment_id, shipment_id, slot_id, appointment_status,
                            booking_source, is_current, booked_at, replaced_appointment_id, updated_at)
                            VALUES (?,?,?, 'PENDING_CONFIRMATION', 'DRIVER_CHAT', ?, ?, ?, ?)""",
                         (appt_id, shipment_id, primary_slot, 0 if old else 1, now_str,
                          old["appointment_id"] if old else None, now_str))
            for h in holds[1:]:  # overrun slot is blocked against this appointment
                conn.execute("""UPDATE appointment_slots SET slot_status = 'BLOCKED', block_reason = ?
                                WHERE slot_id = ? AND slot_status = 'OPEN'""", (f"OVERRUN:{appt_id}", h["slot_id"]))
            conn.execute("""UPDATE slot_holds SET hold_status = 'CONVERTED', closed_at = ? WHERE hold_id = ?""",
                         (now_str, hold_id))
            conn.execute("""INSERT INTO operational_messages(operational_message_id, shipment_id, appointment_id,
                            channel, sender_address, recipient_address, subject, message_body, sent_at, delivery_status)
                            VALUES (?,?,?, 'INTERNAL', 'exception-service', 'warehouse-planner', ?, ?, ?, 'QUEUED')""",
                         (new_id("OM"), shipment_id, appt_id, f"Slot request for {shipment_id}",
                          f"Driver requests {chk.dock_code} {hhmm(chk.start)}-{hhmm(chk.end)} "
                          f"(replaces {old['appointment_id'] if old else 'none'}). Please confirm.", now_str))
            audit(conn, now_str, actor, "REQUEST", {"appointment_id": appt_id, "hold_id": hold_id})
    except sqlite3.IntegrityError:
        return {"status": "SLOT_TAKEN", "hold_id": hold_id, "reasons": [RULE_TEXT["F10"]]}
    return {"status": "PENDING_CONFIRMATION", "appointment_id": appt_id, "dock": chk.dock_code,
            "start": hhmm(chk.start), "end": hhmm(chk.end),
            "replaces": old["appointment_id"] if old else None,
            "previous_booking_kept_until_confirmed": bool(old),
            "warehouse_sla_minutes": config.WAREHOUSE_CONFIRM_SLA_MIN}


def warehouse_respond(conn, appointment_id: str, accept: bool, now: datetime, *, ref: str | None = None,
                      reason: str | None = None, actor: str = "warehouse") -> dict:
    now_str = fmt_ts(now)
    with write_txn(conn):
        appt = row(conn, "SELECT * FROM appointments WHERE appointment_id = ?", (appointment_id,))
        if not appt or appt["appointment_status"] != "PENDING_CONFIRMATION":
            return {"status": "NOT_PENDING", "appointment_id": appointment_id}
        if not accept:
            conn.execute("""UPDATE appointments SET appointment_status = 'REJECTED', is_current = 0,
                            cancellation_reason = ?, updated_at = ? WHERE appointment_id = ?""",
                         (reason or "Rejected by warehouse", now_str, appointment_id))
            conn.execute("""UPDATE appointment_slots SET slot_status = 'OPEN', block_reason = NULL
                            WHERE block_reason = ?""", (f"OVERRUN:{appointment_id}",))
            audit(conn, now_str, actor, "REJECT", {"appointment_id": appointment_id})
            return {"status": "REJECTED", "appointment_id": appointment_id, "reason": reason}
        old_id = appt["replaced_appointment_id"]
        if old_id:
            conn.execute("""UPDATE appointments SET appointment_status = 'CANCELLED', is_current = 0,
                            cancelled_at = ?, cancellation_reason = 'Rescheduled via driver chat', updated_at = ?
                            WHERE appointment_id = ? AND appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED')""",
                         (now_str, now_str, old_id))
            conn.execute("""UPDATE appointment_slots SET slot_status = 'OPEN', block_reason = NULL
                            WHERE block_reason = ?""", (f"OVERRUN:{old_id}",))
        conn.execute("""UPDATE appointments SET appointment_status = 'CONFIRMED', is_current = 1, confirmed_at = ?,
                        warehouse_confirmation_ref = ?, updated_at = ? WHERE appointment_id = ?""",
                     (now_str, ref or new_id("WH"), now_str, appointment_id))
        conn.execute("UPDATE shipments SET updated_at = ? WHERE shipment_id = ?", (now_str, appt["shipment_id"]))
        audit(conn, now_str, actor, "CONFIRM", {"appointment_id": appointment_id, "replaced": old_id})
    return {"status": "CONFIRMED", "appointment_id": appointment_id, "replaced": old_id}


def booking_status(conn, shipment_id: str, now: datetime) -> dict:
    ship = load_shipment(conn, shipment_id)
    if not ship:
        raise CapacityError(f"Unknown shipment {shipment_id}")
    pending = row(conn, """SELECT a.appointment_id, a.booked_at, sl.slot_start_ts, sl.slot_end_ts, d.dock_code
                           FROM appointments a JOIN appointment_slots sl USING(slot_id) JOIN docks d ON d.dock_id = sl.dock_id
                           WHERE a.shipment_id = ? AND a.appointment_status = 'PENDING_CONFIRMATION'
                           ORDER BY a.booked_at DESC LIMIT 1""", (shipment_id,))
    last = row(conn, """SELECT appointment_id, appointment_status, cancellation_reason FROM appointments
                        WHERE shipment_id = ? ORDER BY updated_at DESC LIMIT 1""", (shipment_id,))
    out = {"shipment": ship.to_dict(), "pending_request": None, "last_change": last}
    if pending:
        age = (now - parse_ts(pending["booked_at"])).total_seconds() / 60
        out["pending_request"] = {
            "appointment_id": pending["appointment_id"], "dock": pending["dock_code"],
            "window": f"{hhmm(pending['slot_start_ts'])}-{hhmm(pending['slot_end_ts'])}",
            "waiting_minutes": round(age), "overdue": age > config.WAREHOUSE_CONFIRM_SLA_MIN,
        }
    return out


def stale_pending_requests(conn, now: datetime) -> list[dict]:
    cutoff = fmt_ts(now - timedelta(minutes=config.WAREHOUSE_CONFIRM_SLA_MIN))
    return rows(conn, """SELECT appointment_id, shipment_id, booked_at FROM appointments
                         WHERE appointment_status = 'PENDING_CONFIRMATION' AND booked_at <= ?""", (cutoff,))
