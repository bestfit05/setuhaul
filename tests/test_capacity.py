"""Hold -> request -> confirm -> release lifecycle, stale options and history."""
from setuhaul import capacity
from setuhaul.db import row


def first_option(conn, clock, shipment="SHP1006"):
    return capacity.find_options(conn, shipment, clock.now())["options"][0]


def test_full_lifecycle_keeps_old_booking_until_confirmed(conn, clock):
    opt = first_option(conn, clock)
    held = capacity.hold_slot(conn, "SHP1006", opt["slot_id"], clock.now())
    assert held["status"] == "HELD"

    req = capacity.confirm_booking(conn, held["hold_id"], clock.now())
    assert req["status"] == "PENDING_CONFIRMATION" and req["replaces"] == "APT1006"
    old = row(conn, "SELECT appointment_status, is_current FROM appointments WHERE appointment_id='APT1006'")
    assert old == {"appointment_status": "CONFIRMED", "is_current": 1}  # driver not left without a slot

    done = capacity.warehouse_respond(conn, req["appointment_id"], True, clock.now())
    assert done["status"] == "CONFIRMED"
    old = row(conn, "SELECT appointment_status, is_current FROM appointments WHERE appointment_id='APT1006'")
    new = row(conn, "SELECT appointment_status, is_current, replaced_appointment_id FROM appointments "
                    "WHERE appointment_id=?", (req["appointment_id"],))
    assert old == {"appointment_status": "CANCELLED", "is_current": 0}
    assert new == {"appointment_status": "CONFIRMED", "is_current": 1, "replaced_appointment_id": "APT1006"}


def test_warehouse_rejection_leaves_old_booking(conn, clock):
    opt = first_option(conn, clock)
    held = capacity.hold_slot(conn, "SHP1006", opt["slot_id"], clock.now())
    req = capacity.confirm_booking(conn, held["hold_id"], clock.now())
    capacity.warehouse_respond(conn, req["appointment_id"], False, clock.now(), reason="No labour")
    old = row(conn, "SELECT appointment_status, is_current FROM appointments WHERE appointment_id='APT1006'")
    assert old == {"appointment_status": "CONFIRMED", "is_current": 1}
    # the rejected slot is free again for others
    again = capacity.hold_slot(conn, "SHP1012", opt["slot_id"], clock.now())
    assert again["status"] == "HELD"


def test_held_slot_not_offered_to_another_driver(conn, clock):
    opt = first_option(conn, clock)
    capacity.hold_slot(conn, "SHP1006", opt["slot_id"], clock.now())
    other = capacity.find_options(conn, "SHP1012", clock.now(), limit=50)
    assert opt["slot_id"] not in {o["slot_id"] for o in other["options"]}
    taken = capacity.hold_slot(conn, "SHP1012", opt["slot_id"], clock.now())
    assert taken["status"] == "SLOT_TAKEN"


def test_hold_expires_and_slot_returns(conn, clock):
    opt = first_option(conn, clock)
    held = capacity.hold_slot(conn, "SHP1006", opt["slot_id"], clock.now())
    clock.advance(6)  # TTL is 5 minutes
    assert capacity.confirm_booking(conn, held["hold_id"], clock.now())["status"] == "HOLD_EXPIRED"
    assert capacity.hold_slot(conn, "SHP1012", opt["slot_id"], clock.now())["status"] == "HELD"


def test_option_that_disappears_is_caught_at_confirmation(conn, clock):
    opt = first_option(conn, clock)
    held = capacity.hold_slot(conn, "SHP1006", opt["slot_id"], clock.now())
    dock_id = row(conn, "SELECT dock_id FROM appointment_slots WHERE slot_id=?", (opt["slot_id"],))["dock_id"]
    conn.execute("""INSERT INTO dock_status_events(dock_event_id, dock_id, event_type, event_start_ts, event_end_ts,
                    reason, created_at) VALUES ('DEVT-TEST', ?, 'BREAKDOWN', '2026-08-04T11:30:00+05:30',
                    '2026-08-04T15:00:00+05:30', 'Leveller failure', '2026-08-04T09:41:00+05:30')""", (dock_id,))
    res = capacity.confirm_booking(conn, held["hold_id"], clock.now())
    assert res["status"] == "NO_LONGER_FEASIBLE"
    assert any("breakdown" in r for r in res["reasons"])


def test_new_hold_releases_previous_hold_of_same_shipment(conn, clock):
    opts = capacity.find_options(conn, "SHP1006", clock.now())["options"]
    h1 = capacity.hold_slot(conn, "SHP1006", opts[0]["slot_id"], clock.now())
    capacity.hold_slot(conn, "SHP1006", opts[1]["slot_id"], clock.now())
    assert row(conn, "SELECT hold_status FROM slot_holds WHERE hold_id=?", (h1["hold_id"],))["hold_status"] == "RELEASED"


def test_two_slot_booking_blocks_overrun_slot(conn, clock):
    opt = capacity.find_options(conn, "SHP1009", clock.now())["options"][0]
    held = capacity.hold_slot(conn, "SHP1009", opt["slot_id"], clock.now())
    req = capacity.confirm_booking(conn, held["hold_id"], clock.now())
    blocked = row(conn, "SELECT COUNT(*) n FROM appointment_slots WHERE block_reason=?",
                  (f"OVERRUN:{req['appointment_id']}",))
    assert blocked["n"] == 1


def test_cancellation_frees_capacity(conn, clock):
    # APT1008 (SHP1008) was cancelled; its D2 10:00 slot is open for a truck already in the yard.
    res = capacity.find_options(conn, "SHP1004", clock.now())
    assert ("D2", "10:00") in {(o["dock"], o["start"]) for o in res["options"]}
