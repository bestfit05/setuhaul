"""The tools the conversation agent may call. Each one is deterministic code returning structured JSON.

The driver's identity is fixed by code from the phone number before the model runs; tools refuse to act on
shipments that do not belong to that driver.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field

from . import capacity, chat_store, escalation
from .clock import Clock, hhmm, parse_ts
from .feasibility import load_shipment


def _tool(name: str, description: str, properties: dict, required: list[str]) -> dict:
    return {
        "name": name,
        "description": description,
        "strict": True,
        "input_schema": {"type": "object", "properties": properties, "required": required,
                         "additionalProperties": False},
    }


SHIP = {"type": "string", "description": "Shipment id, e.g. SHP1006"}
TIME = {"type": ["string", "null"], "description": "Wall-clock time today as HH:MM (24h), or null if not given"}

TOOL_DEFINITIONS = [
    _tool("get_driver_context",
          "Returns the verified driver (identified from their phone number) and every active shipment assigned "
          "to them, with destination and current appointment. Call this first in every new conversation.",
          {}, []),
    _tool("get_shipment_context",
          "Returns everything the backend knows about one of the driver's shipments: priority, load, dock type "
          "needed, unload time, current appointment, latest ETA and confidence, and whether the truck is already "
          "at the facility. Use this instead of asking the driver for these facts.",
          {"shipment_id": SHIP}, ["shipment_id"]),
    _tool("record_delay",
          "Records a driver-declared delay: new ETA, how sure the driver is, the cause, and any timing limits "
          "the driver gave. Call this once the driver has given a usable arrival time.",
          {"shipment_id": SHIP,
           "declared_eta": {"type": "string", "description": "New arrival time at the facility gate, HH:MM (24h)"},
           "confidence": {"type": "string", "enum": ["HIGH", "MEDIUM", "LOW"],
                          "description": "HIGH = exact time; MEDIUM = 'around'; LOW = vague or a range"},
           "reason_code": {"type": "string", "enum": ["TRAFFIC", "BREAKDOWN", "WEATHER", "LATE_DEPARTURE",
                                                      "LOADING_DELAY", "ROUTE_ISSUE", "OTHER"]},
           "delay_minutes": {"type": ["integer", "null"], "description": "Delay vs. plan in minutes, if stated"},
           "earliest_time": TIME,
           "latest_finish_time": {**TIME, "description": "Latest time unloading must be finished (e.g. next pickup), HH:MM or null"},
           "note": {"type": "string", "description": "One-line summary in plain words"}},
          ["shipment_id", "declared_eta", "confidence", "reason_code", "delay_minutes", "earliest_time",
           "latest_finish_time", "note"]),
    _tool("search_slots",
          "Finds slots that are feasible for this shipment right now (dock type, weight, dock breakdowns, "
          "operating hours, unload duration, other bookings). Showing options does NOT reserve them. If none "
          "are returned, the result explains why every other slot failed.",
          {"shipment_id": SHIP, "earliest_time": TIME, "latest_finish_time": TIME},
          ["shipment_id", "earliest_time", "latest_finish_time"]),
    _tool("hold_slot",
          "Reserves one slot for this shipment for a few minutes while the driver decides. Only call when the "
          "driver has chosen an option and wants to book it. May return SLOT_TAKEN if another truck got it first.",
          {"shipment_id": SHIP, "slot_id": {"type": "string", "description": "slot_id from search_slots"}},
          ["shipment_id", "slot_id"]),
    _tool("confirm_booking",
          "Turns a hold into a booking request sent to the warehouse. Only call after the driver explicitly "
          "agrees. Result is PENDING_CONFIRMATION until the warehouse confirms; the old booking stays valid "
          "until then. Re-checks feasibility and may return HOLD_EXPIRED or NO_LONGER_FEASIBLE.",
          {"hold_id": {"type": "string"}}, ["hold_id"]),
    _tool("release_hold",
          "Releases a hold the driver no longer wants, so other trucks can use the slot.",
          {"hold_id": {"type": "string"}}, ["hold_id"]),
    _tool("check_booking_status",
          "Returns the shipment's current appointment, any pending request to the warehouse and how long it has waited.",
          {"shipment_id": SHIP}, ["shipment_id"]),
    _tool("set_conversation_intent",
          "Records which shipment and intent this conversation is about.",
          {"shipment_id": {"type": ["string", "null"]},
           "intent": {"type": "string", "enum": ["REPORT_DELAY", "ASK_SLOT_OPTIONS", "CHECK_STATUS",
                                                 "EARLY_ARRIVAL", "GENERAL_QUESTION", "UNKNOWN"]}},
          ["shipment_id", "intent"]),
    _tool("escalate_to_human",
          "Hands the case to an operations coordinator with a complete record. Use when no feasible slot exists, "
          "a start after the facility's last allowed time is needed, there is a safety issue, a penalty or "
          "customer-commitment decision, contradictory data, or the request stays unclear.",
          {"shipment_id": {"type": ["string", "null"]},
           "reason_code": {"type": "string", "enum": list(escalation.REASONS)},
           "summary": {"type": "string", "description": "What the coordinator needs to know, in 1-3 sentences"}},
          ["shipment_id", "reason_code", "summary"]),
]


@dataclass
class ToolContext:
    conn: object
    clock: Clock
    driver_id: str
    thread_id: str
    # remembered per shipment: driver time limits, last options shown, last failure reasons
    constraints: dict = field(default_factory=dict)
    last_search: dict = field(default_factory=dict)


class ToolError(Exception):
    pass


def _own_shipment(ctx: ToolContext, shipment_id: str):
    ship = load_shipment(ctx.conn, shipment_id)
    if not ship or ship.driver_id != ctx.driver_id:
        raise ToolError(f"{shipment_id} is not one of this driver's shipments.")
    return ship


def _t(ctx: ToolContext, value):
    return ctx.clock.resolve(value) if value else None


def run_tool(ctx: ToolContext, name: str, args: dict) -> dict:
    """Execute a tool call. Errors come back as {'error': ...} so the model can recover."""
    try:
        return _dispatch(ctx, name, args or {})
    except (ToolError, capacity.CapacityError, ValueError) as e:
        return {"error": str(e)}


def _dispatch(ctx: ToolContext, name: str, a: dict) -> dict:
    conn, now = ctx.conn, ctx.clock.now()
    if name == "get_driver_context":
        from .db import row
        d = row(conn, "SELECT driver_id, driver_name, carrier_id, driver_status FROM drivers WHERE driver_id = ?",
                (ctx.driver_id,))
        ships = []
        for s in chat_store.active_shipments(conn, ctx.driver_id):
            ctxs = load_shipment(conn, s["shipment_id"]).to_dict()
            ships.append({k: ctxs[k] for k in ("shipment_id", "order_reference", "facility", "status", "priority",
                                                 "latest_eta", "current_appointment", "at_facility")})
        return {"driver": d, "current_time": hhmm(now), "active_shipments": ships,
                "note": "If more than one shipment is active and the message does not make clear which one, ask."}

    if name == "get_shipment_context":
        return _own_shipment(ctx, a["shipment_id"]).to_dict()

    if name == "set_conversation_intent":
        if a.get("shipment_id"):
            _own_shipment(ctx, a["shipment_id"])
        chat_store.link_thread(conn, ctx.thread_id, a.get("shipment_id"), a["intent"])
        return {"ok": True}

    if name == "record_delay":
        ship = _own_shipment(ctx, a["shipment_id"])
        if ship.status in ("COMPLETED", "CANCELLED"):
            raise ToolError(f"{ship.shipment_id} is {ship.status}; no delay can be recorded.")
        eta = ctx.clock.resolve(a["declared_eta"])
        earliest, latest = _t(ctx, a.get("earliest_time")), _t(ctx, a.get("latest_finish_time"))
        ctx.constraints[ship.shipment_id] = {"earliest": earliest, "latest_finish": latest}
        etype = {"BREAKDOWN": "BREAKDOWN", "TRAFFIC": "TRAFFIC", "WEATHER": "WEATHER"}.get(a["reason_code"], "DELAY")
        res = chat_store.record_delay(conn, shipment_id=ship.shipment_id, driver_id=ctx.driver_id,
                                      thread_id=ctx.thread_id, now=now, declared_eta=eta,
                                      confidence=a["confidence"], reason_code=a["reason_code"], exception_type=etype,
                                      delay_min=a.get("delay_minutes"), earliest=earliest, latest_finish=latest,
                                      note=a.get("note", ""))
        appt = ship.current_appointment
        if appt:
            res["current_slot"] = f"{appt['dock_code']} {hhmm(appt['slot_start_ts'])}-{hhmm(appt['slot_end_ts'])}"
            res["current_slot_still_workable"] = parse_ts(appt["slot_start_ts"]) >= eta
        return res

    if name == "search_slots":
        ship = _own_shipment(ctx, a["shipment_id"])
        saved = ctx.constraints.get(ship.shipment_id, {})
        earliest = _t(ctx, a.get("earliest_time")) or saved.get("earliest")
        latest = _t(ctx, a.get("latest_finish_time")) or saved.get("latest_finish")
        res = capacity.find_options(conn, ship.shipment_id, now, driver_earliest=earliest, latest_finish=latest)
        ctx.last_search[ship.shipment_id] = res
        if res["options"]:
            chat_store.set_exception_status(conn, ctx.thread_id, "SLOT_OPTIONS_SHARED")
        return res

    if name == "hold_slot":
        ship = _own_shipment(ctx, a["shipment_id"])
        saved = ctx.constraints.get(ship.shipment_id, {})
        res = capacity.hold_slot(conn, ship.shipment_id, a["slot_id"], now, thread_id=ctx.thread_id,
                                 driver_earliest=saved.get("earliest"), latest_finish=saved.get("latest_finish"))
        if res["status"] != "HELD":
            # Give the model fresh alternatives immediately so the driver hears a next step, not just "no".
            res["alternatives"] = capacity.find_options(conn, ship.shipment_id, now,
                                                        driver_earliest=saved.get("earliest"),
                                                        latest_finish=saved.get("latest_finish"))["options"]
        return res

    if name == "confirm_booking":
        from .db import row
        h = row(conn, "SELECT shipment_id FROM slot_holds WHERE hold_id = ? LIMIT 1", (a["hold_id"],))
        if not h:
            raise ToolError("Unknown hold_id.")
        _own_shipment(ctx, h["shipment_id"])
        saved = ctx.constraints.get(h["shipment_id"], {})
        res = capacity.confirm_booking(conn, a["hold_id"], now, latest_finish=saved.get("latest_finish"))
        if res["status"] == "PENDING_CONFIRMATION":
            chat_store.set_exception_status(conn, ctx.thread_id, "WAITING_CONFIRMATION")
            chat_store.link_thread(conn, ctx.thread_id, h["shipment_id"], None, "WAITING_FOR_WAREHOUSE")
        elif res["status"] in ("HOLD_EXPIRED", "NO_LONGER_FEASIBLE", "SLOT_TAKEN"):
            res["alternatives"] = capacity.find_options(conn, h["shipment_id"], now,
                                                        driver_earliest=saved.get("earliest"),
                                                        latest_finish=saved.get("latest_finish"))["options"]
        return res

    if name == "release_hold":
        return capacity.release_hold(conn, a["hold_id"], now)

    if name == "check_booking_status":
        _own_shipment(ctx, a["shipment_id"])
        return capacity.booking_status(conn, a["shipment_id"], now)

    if name == "escalate_to_human":
        sid = a.get("shipment_id")
        if sid:
            _own_shipment(ctx, sid)
        last = ctx.last_search.get(sid or "", {})
        saved = ctx.constraints.get(sid or "", {})
        res = escalation.escalate(
            conn, now, reason_code=a["reason_code"], summary=a["summary"], shipment_id=sid,
            driver_id=ctx.driver_id, thread_id=ctx.thread_id,
            options_tried=last.get("options", []), why_failed=last.get("why_other_slots_failed", []),
            driver_constraints={k: hhmm(v) for k, v in saved.items() if v})
        return {"handoff_id": res["handoff_id"], "reason": res["reason"],
                "coordinator_notified": True, "tell_driver": "A coordinator has the full record; the driver does not need to repeat anything."}

    raise ToolError(f"Unknown tool {name}")


def tool_result_json(result: dict) -> str:
    return json.dumps(result, default=str)
