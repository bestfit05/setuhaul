"""Conversation records: threads, messages, ETA updates and structured exceptions, written to the seed tables."""
from __future__ import annotations

from datetime import datetime, timedelta

from . import config
from .clock import fmt_ts, hhmm
from .db import new_id, row, rows, write_txn

OPEN_THREAD_STATES = ("OPEN", "WAITING_FOR_DRIVER", "WAITING_FOR_WAREHOUSE")


def driver_by_phone(conn, phone: str) -> dict | None:
    digits = "".join(ch for ch in phone if ch.isdigit())[-10:]
    for d in rows(conn, "SELECT * FROM drivers"):
        if "".join(ch for ch in d["phone"] if ch.isdigit())[-10:] == digits:
            return d
    return None


def active_shipments(conn, driver_id: str) -> list[dict]:
    return rows(conn, f"""SELECT s.shipment_id, s.order_reference, s.current_status, s.priority_code,
                                 f.city AS destination_city, s.latest_eta_ts
                          FROM shipments s JOIN facilities f ON f.facility_id = s.destination_facility_id
                          WHERE s.driver_id = ? AND s.current_status NOT IN ({",".join("?" * len(config.CLOSED_SHIPMENT_STATES))})
                          ORDER BY s.latest_eta_ts""", (driver_id, *config.CLOSED_SHIPMENT_STATES))


def is_duplicate(conn, driver_id: str, text: str, now: datetime, external_message_id: str | None) -> bool:
    """A messaging retry delivers the same message twice. Match on the channel id, or same text within 2 minutes."""
    if external_message_id and row(conn, "SELECT 1 FROM chat_messages WHERE external_message_id = ?",
                                   (external_message_id,)):
        return True
    recent = rows(conn, """SELECT m.message_text, m.message_ts FROM chat_messages m
                           JOIN chat_threads t ON t.thread_id = m.thread_id
                           WHERE t.driver_id = ? AND m.sender_type = 'DRIVER' AND m.message_ts BETWEEN ? AND ?""",
                  (driver_id, fmt_ts(now - timedelta(minutes=2)), fmt_ts(now)))
    norm = " ".join(text.lower().split())
    return any(" ".join(r["message_text"].lower().split()) == norm for r in recent)


def get_or_open_thread(conn, driver_id: str, now: datetime) -> dict:
    t = row(conn, f"""SELECT * FROM chat_threads WHERE driver_id = ?
                      AND thread_status IN ({",".join("?" * len(OPEN_THREAD_STATES))})
                      AND thread_id IN (SELECT thread_id FROM agent_sessions)
                      ORDER BY opened_at DESC LIMIT 1""", (driver_id, *OPEN_THREAD_STATES))
    if t:
        return t
    thread_id = new_id("THR")
    with write_txn(conn):
        conn.execute("""INSERT INTO chat_threads(thread_id, driver_id, shipment_id, opened_at, thread_status, thread_intent)
                        VALUES (?,?, NULL, ?, 'OPEN', 'UNKNOWN')""", (thread_id, driver_id, fmt_ts(now)))
    return row(conn, "SELECT * FROM chat_threads WHERE thread_id = ?", (thread_id,))


def add_message(conn, thread_id: str, sender_type: str, sender_ref: str, text: str, now: datetime, *,
                external_message_id: str | None = None, is_duplicate: bool = False,
                requires_review: bool = False) -> str:
    mid = new_id("MSG")
    with write_txn(conn):
        conn.execute("""INSERT INTO chat_messages(chat_message_id, thread_id, sender_type, sender_reference, message_text,
                        message_ts, external_message_id, is_duplicate, requires_human_review)
                        VALUES (?,?,?,?,?,?,?,?,?)""",
                     (mid, thread_id, sender_type, sender_ref, text, fmt_ts(now), external_message_id,
                      int(is_duplicate), int(requires_review)))
    return mid


def link_thread(conn, thread_id: str, shipment_id: str | None, intent: str | None, status: str | None = None) -> None:
    with write_txn(conn):
        if shipment_id:
            conn.execute("UPDATE chat_threads SET shipment_id = ? WHERE thread_id = ?", (shipment_id, thread_id))
        if intent:
            conn.execute("UPDATE chat_threads SET thread_intent = ? WHERE thread_id = ?", (intent, thread_id))
        if status:
            conn.execute("UPDATE chat_threads SET thread_status = ? WHERE thread_id = ?", (status, thread_id))


def record_delay(conn, *, shipment_id: str, driver_id: str, thread_id: str, now: datetime, declared_eta: datetime,
                 confidence: str, reason_code: str, exception_type: str, delay_min: int | None,
                 earliest: datetime | None, latest_finish: datetime | None, note: str) -> dict:
    now_str = fmt_ts(now)
    dedupe_key = f"{driver_id}-{shipment_id}-{declared_eta.strftime('%Y%m%d-%H%M')}"
    existing = row(conn, "SELECT exception_id FROM driver_exceptions WHERE dedupe_key = ? AND exception_status != 'DUPLICATE'",
                   (dedupe_key,))
    eta_id = new_id("ETA")
    with write_txn(conn):
        conn.execute("""INSERT INTO eta_updates(eta_update_id, shipment_id, source_type, reported_by_driver_id,
                        declared_eta_ts, confidence_code, delay_reason_code, note, created_at)
                        VALUES (?,?, 'DRIVER_DECLARED', ?,?,?,?,?,?)""",
                     (eta_id, shipment_id, driver_id, fmt_ts(declared_eta), confidence, reason_code, note, now_str))
        conn.execute("UPDATE shipments SET latest_eta_ts = ?, updated_at = ? WHERE shipment_id = ?",
                     (fmt_ts(declared_eta), now_str, shipment_id))
        if existing:
            exc_id = existing["exception_id"]
            conn.execute("""UPDATE driver_exceptions SET earliest_acceptable_ts = COALESCE(?, earliest_acceptable_ts),
                            latest_acceptable_ts = COALESCE(?, latest_acceptable_ts) WHERE exception_id = ?""",
                         (fmt_ts(earliest) if earliest else None, fmt_ts(latest_finish) if latest_finish else None, exc_id))
        else:
            exc_id = new_id("EXC")
            conn.execute("""INSERT INTO driver_exceptions(exception_id, shipment_id, driver_id, thread_id, exception_type,
                            reported_at, reported_delay_min, declared_eta_ts, earliest_acceptable_ts, latest_acceptable_ts,
                            severity_code, exception_status, description, dedupe_key)
                            VALUES (?,?,?,?,?,?,?,?,?,?,?, 'OPEN', ?, ?)""",
                         (exc_id, shipment_id, driver_id, thread_id, exception_type, now_str, delay_min,
                          fmt_ts(declared_eta), fmt_ts(earliest) if earliest else None,
                          fmt_ts(latest_finish) if latest_finish else None,
                          "HIGH" if (delay_min or 0) >= 60 else "MEDIUM", note or "Driver-reported delay", dedupe_key))
        conn.execute("UPDATE chat_threads SET shipment_id = ?, thread_intent = 'REPORT_DELAY' WHERE thread_id = ?",
                     (shipment_id, thread_id))
    return {"eta_update_id": eta_id, "exception_id": exc_id, "declared_eta": hhmm(declared_eta),
            "confidence": confidence, "deduplicated": bool(existing)}


def set_exception_status(conn, thread_id: str, status: str) -> None:
    with write_txn(conn):
        conn.execute("""UPDATE driver_exceptions SET exception_status = ?
                        WHERE thread_id = ? AND exception_status NOT IN ('DUPLICATE','ESCALATED','RESOLVED','CANCELLED')""",
                     (status, thread_id))


def exception_constraints(conn, thread_id: str) -> dict:
    e = row(conn, """SELECT earliest_acceptable_ts, latest_acceptable_ts FROM driver_exceptions
                     WHERE thread_id = ? ORDER BY reported_at DESC LIMIT 1""", (thread_id,))
    return e or {}
