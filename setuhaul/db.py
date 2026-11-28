"""Database access: a working copy of the seed snapshot plus the extra tables this service needs."""
from __future__ import annotations

import shutil
import sqlite3
import sys
import uuid
from contextlib import contextmanager
from pathlib import Path

from . import config

# Tables added on top of the supplied schema. The seed schema is never modified, only extended.
MIGRATIONS = """
CREATE TABLE IF NOT EXISTS slot_holds (
    hold_row_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    hold_id       TEXT NOT NULL,
    slot_id       TEXT NOT NULL REFERENCES appointment_slots(slot_id),
    shipment_id   TEXT NOT NULL REFERENCES shipments(shipment_id),
    thread_id     TEXT,
    hold_status   TEXT NOT NULL CHECK (hold_status IN ('ACTIVE','CONVERTED','EXPIRED','RELEASED')),
    created_at    TEXT NOT NULL,
    expires_at    TEXT NOT NULL,
    closed_at     TEXT
);
-- The concurrency backstop: at most one live hold per slot, enforced by the database itself.
CREATE UNIQUE INDEX IF NOT EXISTS ux_active_hold_per_slot
    ON slot_holds(slot_id) WHERE hold_status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS ix_holds_hold_id ON slot_holds(hold_id);

CREATE TABLE IF NOT EXISTS escalations (
    handoff_id     TEXT PRIMARY KEY,
    shipment_id    TEXT REFERENCES shipments(shipment_id),
    driver_id      TEXT REFERENCES drivers(driver_id),
    thread_id      TEXT,
    reason_code    TEXT NOT NULL,
    summary        TEXT NOT NULL,
    context_json   TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACKNOWLEDGED','RESOLVED')),
    created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_sessions (
    thread_id      TEXT PRIMARY KEY,
    messages_json  TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    audit_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          TEXT NOT NULL,
    actor       TEXT NOT NULL,
    action      TEXT NOT NULL,
    detail_json TEXT NOT NULL
);
"""


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8].upper()}"


def reset_working_db(path: Path | None = None) -> Path:
    """Copy the pristine seed snapshot to a working file and apply migrations."""
    path = Path(path or config.WORKING_DB)
    path.parent.mkdir(parents=True, exist_ok=True)
    for suffix in ("", "-wal", "-shm"):
        p = Path(str(path) + suffix)
        if p.exists():
            p.unlink()
    shutil.copyfile(config.SEED_DB, path)
    conn = connect(path)
    conn.executescript(MIGRATIONS)
    conn.close()
    return path


def connect(path: Path | str | None = None) -> sqlite3.Connection:
    """One connection per thread/actor. Autocommit mode; writes use explicit BEGIN IMMEDIATE."""
    path = Path(path or config.WORKING_DB)
    if not path.exists():
        reset_working_db(path)
    conn = sqlite3.connect(path, timeout=30, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.executescript(MIGRATIONS)
    return conn


@contextmanager
def write_txn(conn: sqlite3.Connection):
    """Serialise writers: BEGIN IMMEDIATE takes the write lock before we read, so check-then-write is atomic."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def rows(conn: sqlite3.Connection, sql: str, params=()) -> list[dict]:
    return [dict(r) for r in conn.execute(sql, params).fetchall()]


def row(conn: sqlite3.Connection, sql: str, params=()) -> dict | None:
    r = conn.execute(sql, params).fetchone()
    return dict(r) if r else None


def audit(conn: sqlite3.Connection, ts: str, actor: str, action: str, detail: dict) -> None:
    import json
    conn.execute(
        "INSERT INTO audit_log(ts, actor, action, detail_json) VALUES (?,?,?,?)",
        (ts, actor, action, json.dumps(detail, default=str)),
    )


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "reset":
        print(f"Working database reset: {reset_working_db()}")
    else:
        print("usage: python -m setuhaul.db reset")
