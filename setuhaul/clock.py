"""Simulated clock. The snapshot is frozen in time, so 'now' is controllable for demos and tests."""
from __future__ import annotations

import re
from datetime import datetime, timedelta

from . import config


def parse_ts(value: str) -> datetime:
    return datetime.fromisoformat(value)


def fmt_ts(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


def hhmm(value: str | datetime | None) -> str | None:
    if value is None:
        return None
    dt = parse_ts(value) if isinstance(value, str) else value
    return dt.strftime("%H:%M")


class Clock:
    def __init__(self, now: str | None = None):
        self._now = parse_ts(now or config.DEFAULT_NOW)

    def now(self) -> datetime:
        return self._now

    def now_str(self) -> str:
        return fmt_ts(self._now)

    def set(self, value: str) -> None:
        self._now = self.resolve(value)

    def advance(self, minutes: float) -> None:
        self._now = self._now + timedelta(minutes=minutes)

    def resolve(self, value: str) -> datetime:
        """Accept a full ISO timestamp or a wall-clock time like '14:30', '2 pm', '6:30pm' on today's date."""
        value = value.strip()
        if "T" in value:
            return parse_ts(value)
        m = re.fullmatch(r"(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?", value.lower())
        if not m:
            raise ValueError(f"Unrecognised time: {value!r}. Use HH:MM (24h) or an ISO timestamp.")
        hour, minute, ampm = int(m.group(1)), int(m.group(2) or 0), m.group(3)
        if ampm:
            if hour == 12:
                hour = 0
            if ampm.startswith("p"):
                hour += 12
        if not (0 <= hour <= 23 and 0 <= minute <= 59):
            raise ValueError(f"Time out of range: {value!r}")
        return self._now.replace(hour=hour, minute=minute, second=0, microsecond=0)
