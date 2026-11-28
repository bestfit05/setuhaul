"""Central configuration. Every policy number lives here so the decision register can point at one place."""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEED_DB = ROOT / "SetuHaul_Data_Package" / "setuhaul_freight_operations.db"
WORKING_DB = Path(os.environ.get("SETUHAUL_DB", ROOT / "data" / "setuhaul_working.db"))

# Simulated "now". The snapshot was taken on 4 Aug 2026 around 09:40 IST.
DEFAULT_NOW = os.environ.get("SETUHAUL_NOW", "2026-08-04T09:40:00+05:30")
TZ_OFFSET = "+05:30"

# ---- Capacity policy (see BRD section 6) ----
HOLD_TTL_MIN = 5                      # a held slot is reserved this long while the driver decides
WAREHOUSE_CONFIRM_SLA_MIN = 15        # pending confirmation older than this escalates
ETA_BUFFER_MIN = {"HIGH": 30, "MEDIUM": 45, "LOW": 60}   # gate + yard buffer after ETA, by confidence
BLOCKING_DOCK_EVENTS = ("BREAKDOWN", "MAINTENANCE", "MANUAL_BLOCK")
HEAVY_WEIGHT_KG_DEFAULT = 25000       # overridden by facility_rules HEAVY_DOCK_REQUIRED_KG
MAX_OPTIONS = 3

# Active appointment states that occupy a slot (mirrors ux_active_appointment_per_slot)
ACTIVE_APPOINTMENT_STATES = ("PENDING_CONFIRMATION", "CONFIRMED", "IN_PROGRESS")
CLOSED_SHIPMENT_STATES = ("COMPLETED", "CANCELLED")

PRIORITY_RANK = {"CRITICAL": 4, "HIGH": 3, "NORMAL": 2, "LOW": 1}

# ---- LLM ----
MODEL = os.environ.get("SETUHAUL_MODEL", "claude-opus-5-5")
EFFORT = os.environ.get("SETUHAUL_EFFORT", "medium")
MAX_TOOL_ROUNDS = 12
