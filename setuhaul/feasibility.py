"""Feasibility: decides, in code, whether a slot can serve a shipment. The LLM never decides this.

Rules (BRD section 6.1):
  F1 facility       slot is at the shipment's destination facility
  F2 dock type      reefer loads -> reefer dock, heavy loads -> heavy dock, else the required type
  F3 weight         load weight <= dock max weight
  F4 status         dock ACTIVE and slot OPEN
  F5 dock events    no breakdown / maintenance / manual block overlapping the unload window
  F6 arrival        slot starts after effective ETA + confidence buffer (and not in the past)
  F7 driver limit   unload finishes before the driver's latest acceptable time
  F8 duration       unload fits the slot, or the next slot on the same dock is also usable
  F9 hours          start not after the facility's last-new-start rule; finish before close
  F10 unclaimed     no active appointment or live hold by another shipment
"""
from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from . import config
from .clock import fmt_ts, hhmm, parse_ts
from .db import row, rows

RULE_TEXT = {
    "F1": "slot is at a different facility",
    "F2": "dock type does not accept this load",
    "F3": "load is heavier than the dock allows",
    "F4": "dock or slot is not open",
    "F5": "dock is blocked by a breakdown, maintenance or manual block",
    "F6": "slot starts before the truck can realistically be at the dock",
    "F7": "unloading would finish after the driver's latest acceptable time",
    "F8": "unload takes longer than the slot and the next slot is not free",
    "F9": "outside operating hours (after the last allowed start or past closing)",
    "F10": "slot is already booked or held for another truck",
}


@dataclass
class ShipmentContext:
    shipment_id: str
    order_reference: str
    driver_id: str
    facility_id: str
    facility_name: str
    priority: str
    required_dock_type: str
    temperature_control: bool
    weight_kg: int
    unload_min: int
    status: str
    effective_eta: str
    eta_source: str
    eta_confidence: str
    current_appointment: dict | None
    checkin: dict | None
    product_category: str
    customer_name: str

    @property
    def at_facility(self) -> bool:
        return bool(self.checkin and self.checkin.get("gate_in_ts") and not self.checkin.get("gate_out_ts"))

    def to_dict(self) -> dict:
        appt = self.current_appointment
        return {
            "shipment_id": self.shipment_id,
            "order_reference": self.order_reference,
            "facility": self.facility_name,
            "facility_id": self.facility_id,
            "status": self.status,
            "priority": self.priority,
            "required_dock_type": self.required_dock_type,
            "temperature_control": self.temperature_control,
            "load_weight_kg": self.weight_kg,
            "expected_unload_min": self.unload_min,
            "product": self.product_category,
            "customer": self.customer_name,
            "latest_eta": hhmm(self.effective_eta),
            "eta_source": self.eta_source,
            "eta_confidence": self.eta_confidence,
            "current_appointment": None if not appt else {
                "appointment_id": appt["appointment_id"],
                "status": appt["appointment_status"],
                "dock": appt["dock_code"],
                "window": f"{hhmm(appt['slot_start_ts'])}-{hhmm(appt['slot_end_ts'])}",
                "slot_id": appt["slot_id"],
            },
            "at_facility": self.at_facility,
            "yard_state": self.checkin.get("queue_state") if self.checkin else None,
        }


def load_shipment(conn: sqlite3.Connection, shipment_id: str) -> ShipmentContext | None:
    s = row(conn, """
        SELECT s.*, f.facility_name, e.effective_eta_ts, e.eta_source, e.eta_confidence
        FROM shipments s
        JOIN facilities f ON f.facility_id = s.destination_facility_id
        LEFT JOIN v_latest_eta e ON e.shipment_id = s.shipment_id
        WHERE s.shipment_id = ?""", (shipment_id,))
    if not s:
        return None
    appt = row(conn, f"""
        SELECT a.*, sl.slot_start_ts, sl.slot_end_ts, sl.dock_id, d.dock_code
        FROM appointments a
        JOIN appointment_slots sl ON sl.slot_id = a.slot_id
        JOIN docks d ON d.dock_id = sl.dock_id
        WHERE a.shipment_id = ? AND a.is_current = 1
          AND a.appointment_status IN ({",".join("?" * len(config.ACTIVE_APPOINTMENT_STATES))})""",
        (shipment_id, *config.ACTIVE_APPOINTMENT_STATES))
    checkin = row(conn, "SELECT * FROM facility_checkins WHERE shipment_id = ?", (shipment_id,))
    return ShipmentContext(
        shipment_id=s["shipment_id"], order_reference=s["order_reference"], driver_id=s["driver_id"],
        facility_id=s["destination_facility_id"], facility_name=s["facility_name"],
        priority=s["priority_code"], required_dock_type=s["required_dock_type"],
        temperature_control=bool(s["temperature_control_required"]), weight_kg=s["load_weight_kg"],
        unload_min=s["expected_unload_min"] or _facility(conn, s["destination_facility_id"])["default_unload_min"],
        status=s["current_status"],
        effective_eta=s["effective_eta_ts"] or s["latest_eta_ts"] or s["original_eta_ts"],
        eta_source=s["eta_source"] or "ORIGINAL_PLAN", eta_confidence=s["eta_confidence"] or "HIGH",
        current_appointment=appt, checkin=checkin,
        product_category=s["product_category"], customer_name=s["customer_name"],
    )


def _facility(conn, facility_id: str) -> dict:
    return row(conn, "SELECT * FROM facilities WHERE facility_id = ?", (facility_id,))


def facility_rules(conn, facility_id: str) -> dict[str, str]:
    return {r["rule_type"]: r["rule_value"] for r in rows(conn,
            "SELECT rule_type, rule_value FROM facility_rules WHERE facility_id = ? AND active_flag = 1",
            (facility_id,))}


def required_dock_types(ship: ShipmentContext, heavy_kg: int) -> set[str]:
    if ship.temperature_control or ship.required_dock_type == "REEFER":
        return {"REEFER"}
    if ship.required_dock_type == "HEAVY" or ship.weight_kg > heavy_kg:
        return {"HEAVY"}
    if ship.required_dock_type == "STANDARD":
        return {"STANDARD"}
    return {"STANDARD", "HEAVY"}  # ANY: never consume the scarce reefer dock


def earliest_start(ship: ShipmentContext, now: datetime, driver_earliest: datetime | None = None) -> datetime:
    if ship.at_facility:
        base = now  # gate-in is evidence the truck is here
    else:
        buffer = config.ETA_BUFFER_MIN.get(ship.eta_confidence, 45)
        base = max(now, parse_ts(ship.effective_eta) + timedelta(minutes=buffer))
    if driver_earliest:
        base = max(base, driver_earliest)
    return base


@dataclass
class SlotCheck:
    slot_id: str
    feasible: bool
    failed: list[str] = field(default_factory=list)
    slot_ids: list[str] = field(default_factory=list)   # slots consumed (2 if unload overruns one slot)
    dock_code: str = ""
    dock_type: str = ""
    start: str = ""
    end: str = ""


def _blocking_events(conn, dock_id: str) -> list[tuple[datetime, datetime]]:
    events = rows(conn, "SELECT * FROM dock_status_events WHERE dock_id = ? ORDER BY event_start_ts", (dock_id,))
    reopen = [parse_ts(e["event_start_ts"]) for e in events if e["event_type"] == "REOPENED"]
    windows = []
    for e in events:
        if e["event_type"] not in config.BLOCKING_DOCK_EVENTS:
            continue
        start = parse_ts(e["event_start_ts"])
        end = parse_ts(e["event_end_ts"]) if e["event_end_ts"] else datetime.max.replace(tzinfo=start.tzinfo)
        later_reopen = [r for r in reopen if start < r < end]
        if later_reopen:
            end = min(later_reopen)
        windows.append((start, end))
    return windows


def _claimed_by_other(conn, slot_id: str, shipment_id: str, now_str: str, own_hold_id: str | None,
                      released: frozenset = frozenset()) -> bool:
    if slot_id in released:  # what-if planning: this slot's current owner is being moved anyway
        return False
    appt = row(conn, f"""SELECT shipment_id FROM appointments WHERE slot_id = ?
                         AND appointment_status IN ({",".join("?" * len(config.ACTIVE_APPOINTMENT_STATES))})""",
               (slot_id, *config.ACTIVE_APPOINTMENT_STATES))
    if appt and appt["shipment_id"] != shipment_id:
        return True
    hold = row(conn, """SELECT hold_id, shipment_id FROM slot_holds
                        WHERE slot_id = ? AND hold_status = 'ACTIVE' AND expires_at > ?""", (slot_id, now_str))
    if hold and hold["hold_id"] != own_hold_id and hold["shipment_id"] != shipment_id:
        return True
    return False


def check_slot(conn, ship: ShipmentContext, slot: dict, now: datetime, *, earliest: datetime,
               latest_finish: datetime | None = None, own_hold_id: str | None = None,
               _rules: dict | None = None, _facility_row: dict | None = None,
               released: frozenset = frozenset()) -> SlotCheck:
    rules = _rules if _rules is not None else facility_rules(conn, ship.facility_id)
    fac = _facility_row or _facility(conn, ship.facility_id)
    heavy_kg = int(rules.get("HEAVY_DOCK_REQUIRED_KG", config.HEAVY_WEIGHT_KG_DEFAULT))
    now_str = fmt_ts(now)
    start, end = parse_ts(slot["slot_start_ts"]), parse_ts(slot["slot_end_ts"])
    failed: list[str] = []
    slot_ids = [slot["slot_id"]]

    if slot["facility_id"] != ship.facility_id:
        failed.append("F1")
    if slot["dock_type"] not in required_dock_types(ship, heavy_kg):
        failed.append("F2")
    if ship.temperature_control and not slot["supports_refrigerated"]:
        failed.append("F2") if "F2" not in failed else None
    if ship.weight_kg > slot["max_vehicle_weight_kg"]:
        failed.append("F3")
    if slot["dock_status"] != "ACTIVE" or slot["slot_status"] != "OPEN":
        failed.append("F4")
    if start < earliest:
        failed.append("F6")

    # F8: does the unload fit? If not, we need the next contiguous slot on the same dock.
    unload_end = start + timedelta(minutes=ship.unload_min)
    if unload_end > end:
        nxt = row(conn, """SELECT sl.*, d.dock_status FROM appointment_slots sl JOIN docks d ON d.dock_id = sl.dock_id
                           WHERE sl.dock_id = ? AND sl.slot_start_ts = ?""", (slot["dock_id"], slot["slot_end_ts"]))
        if (not nxt or nxt["slot_status"] != "OPEN"
                or _claimed_by_other(conn, nxt["slot_id"], ship.shipment_id, now_str, own_hold_id, released)
                or unload_end > parse_ts(nxt["slot_end_ts"])):
            failed.append("F8")
        else:
            slot_ids.append(nxt["slot_id"])

    for ev_start, ev_end in _blocking_events(conn, slot["dock_id"]):
        if start < ev_end and unload_end > ev_start:
            failed.append("F5")
            break

    if latest_finish and unload_end > latest_finish:
        failed.append("F7")

    last_start = rules.get("LAST_NEW_START_TIME")
    close = start.replace(hour=int(fac["close_time"][:2]), minute=int(fac["close_time"][3:5]))
    if last_start:
        ls = start.replace(hour=int(last_start[:2]), minute=int(last_start[3:5]))
        if start > ls:
            failed.append("F9")
    if unload_end > close and "F9" not in failed:
        failed.append("F9")

    if any(_claimed_by_other(conn, sid, ship.shipment_id, now_str, own_hold_id, released) for sid in slot_ids[:1]):
        failed.append("F10")

    return SlotCheck(slot_id=slot["slot_id"], feasible=not failed, failed=failed, slot_ids=slot_ids,
                     dock_code=slot["dock_code"], dock_type=slot["dock_type"],
                     start=slot["slot_start_ts"], end=fmt_ts(max(end, unload_end)) if len(slot_ids) > 1 else slot["slot_end_ts"])


def _slots_for_facility(conn, facility_id: str, slot_id: str | None = None) -> list[dict]:
    sql = """SELECT sl.*, d.dock_code, d.dock_type, d.supports_refrigerated, d.max_vehicle_weight_kg, d.dock_status
             FROM appointment_slots sl JOIN docks d ON d.dock_id = sl.dock_id
             WHERE sl.facility_id = ?"""
    params: tuple = (facility_id,)
    if slot_id:
        sql += " AND sl.slot_id = ?"
        params += (slot_id,)
    return rows(conn, sql + " ORDER BY sl.slot_start_ts, d.dock_code", params)


def check_slot_by_id(conn, ship: ShipmentContext, slot_id: str, now: datetime, *,
                     driver_earliest: datetime | None = None, latest_finish: datetime | None = None,
                     own_hold_id: str | None = None) -> SlotCheck:
    slots = _slots_for_facility(conn, ship.facility_id, slot_id)
    if not slots:
        return SlotCheck(slot_id=slot_id, feasible=False, failed=["F1"])
    return check_slot(conn, ship, slots[0], now, earliest=earliest_start(ship, now, driver_earliest),
                      latest_finish=latest_finish, own_hold_id=own_hold_id)


@dataclass
class SearchResult:
    options: list[SlotCheck]
    earliest: str
    rejected_counts: dict[str, int]
    compatible_docks: list[str]

    def explain_rejections(self) -> list[str]:
        return [f"{n} slot(s): {RULE_TEXT[code]}" for code, n in
                sorted(self.rejected_counts.items(), key=lambda kv: -kv[1])]


def search(conn, ship: ShipmentContext, now: datetime, *, driver_earliest: datetime | None = None,
           latest_finish: datetime | None = None, limit: int = config.MAX_OPTIONS,
           own_hold_id: str | None = None, released: frozenset = frozenset()) -> SearchResult:
    rules = facility_rules(conn, ship.facility_id)
    fac = _facility(conn, ship.facility_id)
    heavy_kg = int(rules.get("HEAVY_DOCK_REQUIRED_KG", config.HEAVY_WEIGHT_KG_DEFAULT))
    wanted_types = required_dock_types(ship, heavy_kg)
    earliest = earliest_start(ship, now, driver_earliest)
    options: list[SlotCheck] = []
    rejected: dict[str, int] = {}
    compatible = set()
    for slot in _slots_for_facility(conn, ship.facility_id):
        if slot["dock_type"] not in wanted_types:
            continue  # incompatible docks are not "rejections" worth reporting slot by slot
        compatible.add(slot["dock_code"])
        if parse_ts(slot["slot_end_ts"]) <= earliest:
            continue  # already in the past for this truck
        chk = check_slot(conn, ship, slot, now, earliest=earliest, latest_finish=latest_finish,
                         own_hold_id=own_hold_id, _rules=rules, _facility_row=fac, released=released)
        if chk.feasible:
            options.append(chk)
        else:
            for code in chk.failed:
                rejected[code] = rejected.get(code, 0) + 1
    # Rank: earliest start, then single-slot bookings (waste less capacity), then dock code.
    options.sort(key=lambda c: (c.start, len(c.slot_ids), c.dock_code))
    return SearchResult(options=options[:limit], earliest=fmt_ts(earliest), rejected_counts=rejected,
                        compatible_docks=sorted(compatible))
