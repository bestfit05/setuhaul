-- Slot calendar: every dock gets a repeating daily pattern, so the planner can show and book any future day.
-- The supplied snapshot only contains slots for 4 Aug 2026; future days are materialised from these templates
-- on demand (idempotently), never by hand.

CREATE TABLE dock_slot_templates (
  dock_id       TEXT PRIMARY KEY REFERENCES docks(dock_id),
  first_start   TIME NOT NULL,
  last_end      TIME NOT NULL,
  slot_minutes  INTEGER NOT NULL CHECK (slot_minutes BETWEEN 15 AND 240),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (last_end > first_start)
);

-- Derive each dock's pattern from the reference day already in the data (first start, last end, slot length).
INSERT INTO dock_slot_templates (dock_id, first_start, last_end, slot_minutes)
SELECT dock_id,
       min((slot_start_ts AT TIME ZONE 'Asia/Kolkata')::time),
       max((slot_end_ts AT TIME ZONE 'Asia/Kolkata')::time),
       round(min(extract(epoch FROM slot_end_ts - slot_start_ts)) / 60)::int
FROM appointment_slots
GROUP BY dock_id
ON CONFLICT (dock_id) DO NOTHING;

-- One slot per dock and start time, so materialising a day twice is a no-op.
CREATE UNIQUE INDEX IF NOT EXISTS ux_slot_per_dock_start ON appointment_slots (dock_id, slot_start_ts);
CREATE INDEX IF NOT EXISTS ix_slots_facility_start ON appointment_slots (facility_id, slot_start_ts);
