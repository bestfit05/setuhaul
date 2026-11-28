import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from setuhaul import db  # noqa: E402
from setuhaul.clock import Clock  # noqa: E402


@pytest.fixture
def db_path(tmp_path):
    return db.reset_working_db(tmp_path / "test.db")


@pytest.fixture
def conn(db_path):
    c = db.connect(db_path)
    yield c
    c.close()


@pytest.fixture
def clock():
    return Clock("2026-08-04T09:40:00+05:30")
