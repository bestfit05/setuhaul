"""Human hand-off. When no safe automatic outcome exists, a coordinator receives one complete record."""
from __future__ import annotations

import json
from datetime import datetime

from .clock import fmt_ts
from .db import audit, new_id, row, rows, write_txn
from .feasibility import load_shipment

REASONS = {
    "NO_FEASIBLE_SLOT": "No compatible slot exists in the window the truck can make",
    "AFTER_HOURS_APPROVAL": "Only option starts after the facility's last allowed start; needs manual approval",
    "SAFETY": "Driver reported a safety issue (accident, injury, unsafe vehicle)",
    "PENALTY_OR_COMMITMENT": "Penalty, compensation or customer commitment decision",
    "CONTRADICTORY_DATA": "Driver statement conflicts with system records",
    "WAREHOUSE_UNRESPONSIVE": "Warehouse has not confirmed the requested slot within the SLA",
    "UNRESOLVED_AMBIGUITY": "Driver's request is still unclear after clarification",
    "UNKNOWN_SENDER": "Message from a number that is not a registered driver",
    "OUT_OF_SCOPE": "Request is outside what the exception service handles",
}


def escalate(conn, now: datetime, *, reason_code: str, summary: str, shipment_id: str | None = None,
             driver_id: str | None = None, thread_id: str | None = None, options_tried: list | None = None,
             why_failed: list | None = None, driver_constraints: dict | None = None, actor: str = "agent") -> dict:
    if reason_code not in REASONS:
        reason_code = "OUT_OF_SCOPE"
    now_str = fmt_ts(now)
    ship = load_shipment(conn, shipment_id) if shipment_id else None
    driver = row(conn, "SELECT driver_id, driver_name, phone FROM drivers WHERE driver_id = ?",
                 (driver_id or (ship.driver_id if ship else None),))
    context = {
        "reason": REASONS[reason_code],
        "driver": driver,
        "shipment": ship.to_dict() if ship else None,
        "driver_constraints": driver_constraints or {},
        "options_tried": options_tried or [],
        "why_automatic_options_failed": why_failed or [],
        "thread_id": thread_id,
        "recent_messages": rows(conn, """SELECT sender_type, message_text, message_ts FROM chat_messages
                                         WHERE thread_id = ? ORDER BY message_ts DESC LIMIT 6""", (thread_id,))[::-1]
                            if thread_id else [],
    }
    handoff_id = new_id("HND")
    with write_txn(conn):
        conn.execute("""INSERT INTO escalations(handoff_id, shipment_id, driver_id, thread_id, reason_code, summary,
                        context_json, status, created_at) VALUES (?,?,?,?,?,?,?, 'OPEN', ?)""",
                     (handoff_id, shipment_id, context["driver"]["driver_id"] if context["driver"] else None,
                      thread_id, reason_code, summary, json.dumps(context, default=str), now_str))
        if thread_id:
            conn.execute("UPDATE chat_threads SET thread_status = 'ESCALATED' WHERE thread_id = ?", (thread_id,))
            conn.execute("""UPDATE driver_exceptions SET exception_status = 'ESCALATED'
                            WHERE thread_id = ? AND exception_status NOT IN ('DUPLICATE','RESOLVED','CANCELLED')""",
                         (thread_id,))
        if shipment_id:
            conn.execute("""INSERT INTO operational_messages(operational_message_id, shipment_id, channel, sender_address,
                            recipient_address, subject, message_body, sent_at, delivery_status)
                            VALUES (?,?, 'INTERNAL', 'exception-service', 'operations-coordinator', ?, ?, ?, 'QUEUED')""",
                         (new_id("OM"), shipment_id, f"[{reason_code}] {shipment_id} needs a coordinator",
                          summary, now_str))
        audit(conn, now_str, actor, "ESCALATE", {"handoff_id": handoff_id, "reason": reason_code})
    return {"handoff_id": handoff_id, "reason_code": reason_code, "reason": REASONS[reason_code],
            "summary": summary, "context": context}


def open_escalations(conn) -> list[dict]:
    out = rows(conn, "SELECT * FROM escalations WHERE status = 'OPEN' ORDER BY created_at")
    for e in out:
        e["context"] = json.loads(e.pop("context_json"))
    return out
