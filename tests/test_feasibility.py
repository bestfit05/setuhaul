"""Feasibility rules checked against the seeded edge cases."""
from setuhaul import capacity
from setuhaul.feasibility import check_slot_by_id, load_shipment


def docks(res):
    return {o["dock"] for o in res["options"]}


def test_reefer_load_only_gets_reefer_dock(conn, clock):
    res = capacity.find_options(conn, "SHP1010", clock.now())
    assert res["options"] and docks(res) == {"D5"}


def test_heavy_load_only_gets_heavy_dock_with_90_min_slots(conn, clock):
    res = capacity.find_options(conn, "SHP1016", clock.now())
    assert docks(res) == {"D6"}
    assert all(not o["uses_two_slots"] for o in res["options"])


def test_no_feasible_slot_for_reefer_during_maintenance(conn, clock):
    # SHP1015: reefer, ETA 18:30; D5 is under maintenance 18:00-22:00.
    res = capacity.find_options(conn, "SHP1015", clock.now())
    assert res["options"] == []
    assert any("breakdown, maintenance" in w for w in res["why_other_slots_failed"])


def test_standard_load_never_offered_reefer_or_heavy_dock(conn, clock):
    res = capacity.find_options(conn, "SHP1006", clock.now())
    assert docks(res) <= {"D1", "D2", "D3", "D4"}


def test_options_start_after_eta_plus_buffer(conn, clock):
    # SHP1006 declared 11:20 with HIGH confidence -> 30 min buffer -> nothing before 11:50.
    res = capacity.find_options(conn, "SHP1006", clock.now())
    assert res["searched_from"] == "11:50"
    assert all(o["start"] >= "12:00" for o in res["options"])


def test_broken_dock_excluded_during_breakdown(conn, clock):
    # D3 hydraulic failure 09:15-13:00 (DEVT001)
    ship = load_shipment(conn, "SHP1006")
    slot_id = conn.execute("""SELECT slot_id FROM appointment_slots WHERE dock_id='DOCK-JAI-D3'
                              AND slot_start_ts='2026-08-04T12:00:00+05:30'""").fetchone()["slot_id"]
    chk = check_slot_by_id(conn, ship, slot_id, clock.now())
    assert not chk.feasible and ("F5" in chk.failed or "F4" in chk.failed)


def test_long_unload_uses_two_consecutive_slots(conn, clock):
    # SHP1009 needs 75 min on 60-min standard slots.
    res = capacity.find_options(conn, "SHP1009", clock.now())
    assert res["options"] and all(o["uses_two_slots"] for o in res["options"])


def test_driver_latest_finish_respected(conn, clock):
    res = capacity.find_options(conn, "SHP1006", clock.now(), latest_finish=clock.resolve("13:00"))
    assert all(o["end"] <= "13:00" for o in res["options"])


def test_cancelled_shipment_gets_nothing(conn, clock):
    res = capacity.find_options(conn, "SHP1019", clock.now())
    assert res["options"] == [] and "CANCELLED" in res["reason"]


def test_after_hours_start_rejected(conn, clock):
    # RULE005: no new unloading start after 21:00. Late evening search for a standard load.
    res = capacity.find_options(conn, "SHP1006", clock.now(), driver_earliest=clock.resolve("21:01"))
    assert res["options"] == []
