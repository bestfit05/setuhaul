"""Integrity proof (deliverable 5): competing requests for the same slot never produce a double booking.

Each competing driver runs on its own thread with its own database connection, released at the same instant
by a barrier, exactly like simultaneous WhatsApp conversations hitting the service.
"""
import sqlite3
import threading

import pytest

from setuhaul import capacity, db
from setuhaul.clock import Clock

# Standard-dock shipments that are in transit and can all use the contested slot.
COMPETITORS = ["SHP1006", "SHP1012", "SHP1013", "SHP1007", "SHP1004", "SHP1009", "SHP1014", "SHP1003",
               "SHP1005", "SHP1017"]

DOUBLE_BOOKING_SQL = """
SELECT slot_id, COUNT(*) AS n FROM appointments
WHERE appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')
GROUP BY slot_id HAVING COUNT(*) > 1
"""
DOUBLE_HOLD_SQL = """
SELECT slot_id, COUNT(*) AS n FROM slot_holds WHERE hold_status = 'ACTIVE' GROUP BY slot_id HAVING COUNT(*) > 1
"""


def contested_slot(conn):
    # D4 15:00 is open and fits every competitor (60-min slot, afternoon, standard dock).
    return db.row(conn, """SELECT sl.slot_id FROM appointment_slots sl JOIN docks d ON d.dock_id = sl.dock_id
                           WHERE d.dock_code='D4' AND sl.facility_id='FAC-JAI-01'
                           AND sl.slot_start_ts='2026-08-04T15:00:00+05:30'""")["slot_id"]


def race(db_path, fn, n):
    barrier = threading.Barrier(n)
    results = [None] * n

    def worker(i):
        c = db.connect(db_path)
        try:
            barrier.wait()
            results[i] = fn(c, i)
        finally:
            c.close()

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return results


@pytest.mark.parametrize("round_no", range(25))
def test_ten_drivers_one_slot_exactly_one_hold(db_path, round_no):
    db.reset_working_db(db_path)
    setup = db.connect(db_path)
    slot = contested_slot(setup)
    setup.close()
    now = Clock().resolve("09:40")
    now = now.replace(hour=9, minute=40)

    results = race(db_path, lambda c, i: capacity.hold_slot(c, COMPETITORS[i], slot, now), len(COMPETITORS))

    statuses = [r["status"] for r in results]
    assert statuses.count("HELD") == 1, statuses
    assert all(s in ("HELD", "SLOT_TAKEN") for s in statuses), statuses
    check = db.connect(db_path)
    assert check.execute(DOUBLE_HOLD_SQL).fetchall() == []
    check.close()


def test_ten_confirms_race_one_request_wins_and_nothing_double_booked(db_path):
    """Even if every driver somehow held the slot at different times, bookings can't overlap."""
    setup = db.connect(db_path)
    slot = contested_slot(setup)
    clock = Clock()
    # Driver A holds and confirms; then everyone else races for the same slot via hold+confirm.
    results = race(db_path, lambda c, i: (lambda h: capacity.confirm_booking(c, h["hold_id"], clock.now())
                                          if h["status"] == "HELD" else h)(
                                              capacity.hold_slot(c, COMPETITORS[i], slot, clock.now())),
                   len(COMPETITORS))
    winners = [r for r in results if r["status"] == "PENDING_CONFIRMATION"]
    assert len(winners) == 1, [r["status"] for r in results]
    assert setup.execute(DOUBLE_BOOKING_SQL).fetchall() == []
    setup.close()


def test_database_backstop_rejects_second_active_booking_even_without_checks(conn):
    """If application checks were bypassed, the partial unique index still refuses a second booking."""
    slot = contested_slot(conn)
    conn.execute("""INSERT INTO appointments(appointment_id, shipment_id, slot_id, appointment_status, booking_source,
                    is_current, booked_at, updated_at) VALUES ('APT-X1','SHP1012',?, 'PENDING_CONFIRMATION',
                    'DRIVER_CHAT', 0, '2026-08-04T09:40:00+05:30', '2026-08-04T09:40:00+05:30')""", (slot,))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("""INSERT INTO appointments(appointment_id, shipment_id, slot_id, appointment_status,
                        booking_source, is_current, booked_at, updated_at) VALUES ('APT-X2','SHP1013',?,
                        'PENDING_CONFIRMATION','DRIVER_CHAT', 0, '2026-08-04T09:40:00+05:30',
                        '2026-08-04T09:40:00+05:30')""", (slot,))


def test_database_backstop_rejects_second_live_hold(conn):
    slot = contested_slot(conn)
    sql = """INSERT INTO slot_holds(hold_id, slot_id, shipment_id, hold_status, created_at, expires_at)
             VALUES (?, ?, ?, 'ACTIVE', '2026-08-04T09:40:00+05:30', '2026-08-04T09:45:00+05:30')"""
    conn.execute(sql, ("HOLD-A", slot, "SHP1006"))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(sql, ("HOLD-B", slot, "SHP1012"))
