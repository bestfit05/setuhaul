-- 002: tables the application adds on top of the supplied snapshot. None of these exist in the seed.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------- settings, policy, clocks ----------
CREATE TABLE app_settings (
    key         TEXT PRIMARY KEY,
    value       JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  TEXT
);

-- ---------- staff access (auth tables are created by better-auth's migration) ----------
CREATE TABLE staff_roles (
    user_id     TEXT PRIMARY KEY,               -- better-auth "user".id
    role        TEXT NOT NULL CHECK (role IN ('ADMIN','PLANNER','COORDINATOR')),
    display_name TEXT NOT NULL,
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE staff_facility_scopes (
    user_id      TEXT NOT NULL REFERENCES staff_roles(user_id) ON DELETE CASCADE,
    facility_id  TEXT NOT NULL REFERENCES facilities(facility_id),
    PRIMARY KEY (user_id, facility_id)
);

-- ---------- driver channel enrollment ----------
-- A driver is authorised only through an enrolled channel identity, never from text in a message.
CREATE TABLE channel_identities (
    identity_id      TEXT PRIMARY KEY,
    driver_id        TEXT NOT NULL REFERENCES drivers(driver_id),
    channel          TEXT NOT NULL CHECK (channel IN ('WHATSAPP','SIMULATOR')),
    external_id      TEXT NOT NULL,              -- WhatsApp: wa_id (E.164 digits). Simulator: sim-<driver_id>
    phone_e164       TEXT,
    environment      TEXT NOT NULL DEFAULT 'TEST' CHECK (environment IN ('TEST','LIVE')),
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    opted_in_at      TIMESTAMPTZ,
    enrolled_by      TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (channel, external_id)
);

-- ---------- conversation state (extends seed chat_threads) ----------
CREATE TABLE conversation_state (
    thread_id             TEXT PRIMARY KEY REFERENCES chat_threads(thread_id),
    channel               TEXT NOT NULL CHECK (channel IN ('WHATSAPP','SIMULATOR')),
    identity_id           TEXT REFERENCES channel_identities(identity_id),
    mode                  TEXT NOT NULL DEFAULT 'AGENT' CHECK (mode IN ('AGENT','HUMAN')),
    assigned_to           TEXT,                   -- staff user id during takeover
    preferred_language    TEXT CHECK (preferred_language IN ('en','hi','hinglish')),
    language_confirmed    BOOLEAN NOT NULL DEFAULT FALSE,
    agent_messages        JSONB NOT NULL DEFAULT '[]'::jsonb,  -- model transcript (append-only)
    shown_options         JSONB,                  -- the exact options last shown, for "the second one"
    shown_options_at      TIMESTAMPTZ,            -- real time
    fallback_step         TEXT,                   -- guided deterministic flow position
    last_driver_message_at TIMESTAMPTZ,           -- real time; WhatsApp 24h service window
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Structured interpretation of driver messages, with provenance (model or fallback).
CREATE TABLE interpretations (
    interpretation_id   TEXT PRIMARY KEY,
    thread_id           TEXT NOT NULL REFERENCES chat_threads(thread_id),
    driver_id           TEXT NOT NULL REFERENCES drivers(driver_id),
    shipment_id         TEXT REFERENCES shipments(shipment_id),
    intent              TEXT NOT NULL,
    language            TEXT,
    eta_ts              TIMESTAMPTZ,
    eta_range_end_ts    TIMESTAMPTZ,
    uncertainty         TEXT CHECK (uncertainty IN ('LOW','MEDIUM','HIGH')),
    duration_kind       TEXT CHECK (duration_kind IN ('ARRIVAL_DELAY','REPAIR_TIME','UNKNOWN')),
    earliest_start_ts   TIMESTAMPTZ,
    latest_finish_ts    TIMESTAMPTZ,
    explicit_consent    BOOLEAN NOT NULL DEFAULT FALSE,
    source_message_ids  TEXT[] NOT NULL DEFAULT '{}',
    missing_fields      TEXT[] NOT NULL DEFAULT '{}',
    next_action         TEXT,
    provenance          TEXT NOT NULL,            -- e.g. 'model:claude-opus-5-5' or 'fallback:guided-v1'
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- booking requests and interval reservations ----------
CREATE TABLE booking_requests (
    request_id               TEXT PRIMARY KEY,
    request_type             TEXT NOT NULL CHECK (request_type IN ('RESCHEDULE','CANCEL')),
    shipment_id              TEXT NOT NULL REFERENCES shipments(shipment_id),
    thread_id                TEXT REFERENCES chat_threads(thread_id),
    status                   TEXT NOT NULL CHECK (status IN
        ('PENDING_APPROVAL','PROPOSED_TO_DRIVER','APPROVED','REJECTED','EXPIRED','WITHDRAWN','CONFLICT')),
    slot_id                  TEXT REFERENCES appointment_slots(slot_id),
    dock_id                  TEXT REFERENCES docks(dock_id),
    service_start            TIMESTAMPTZ,
    service_end              TIMESTAMPTZ,
    replaces_appointment_id  TEXT REFERENCES appointments(appointment_id),
    resulting_appointment_id TEXT REFERENCES appointments(appointment_id),
    requested_by             TEXT NOT NULL,           -- 'driver:DRV006' | 'planner:<user id>'
    reason                   TEXT,
    decided_by               TEXT,
    decision_reason          TEXT,
    expires_at               TIMESTAMPTZ NOT NULL,    -- REAL time
    evaluated_at_demo        TIMESTAMPTZ NOT NULL,    -- demo-clock time the option was evaluated
    idempotency_key          TEXT UNIQUE,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at               TIMESTAMPTZ,
    version                  INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX ix_requests_status ON booking_requests(status, created_at);
-- One open request per shipment at a time.
CREATE UNIQUE INDEX ux_open_request_per_shipment ON booking_requests(shipment_id)
    WHERE status IN ('PENDING_APPROVAL','PROPOSED_TO_DRIVER');

-- Every active claim on dock time is a reservation interval. The exclusion constraint makes overlapping
-- active intervals on one dock impossible, across connections and serverless instances.
CREATE TABLE reservations (
    reservation_id   TEXT PRIMARY KEY,
    dock_id          TEXT NOT NULL REFERENCES docks(dock_id),
    during           TSTZRANGE NOT NULL,
    kind             TEXT NOT NULL CHECK (kind IN ('REQUEST','BOOKING')),
    status           TEXT NOT NULL CHECK (status IN ('ACTIVE','RELEASED','EXPIRED','CONVERTED')),
    shipment_id      TEXT NOT NULL REFERENCES shipments(shipment_id),
    request_id       TEXT REFERENCES booking_requests(request_id),
    appointment_id   TEXT REFERENCES appointments(appointment_id),
    legacy_interval  BOOLEAN NOT NULL DEFAULT FALSE,   -- imported from seed: slot window, not true service time
    expires_at       TIMESTAMPTZ,                      -- REAL time, REQUEST only
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_at      TIMESTAMPTZ,
    CONSTRAINT ex_no_overlapping_active_dock_time
        EXCLUDE USING gist (dock_id WITH =, during WITH &&) WHERE (status = 'ACTIVE')
);
CREATE INDEX ix_reservations_active ON reservations(dock_id) WHERE status = 'ACTIVE';

-- ---------- escalations / exception cases ----------
CREATE TABLE escalation_cases (
    case_id         TEXT PRIMARY KEY,
    shipment_id     TEXT REFERENCES shipments(shipment_id),
    driver_id       TEXT REFERENCES drivers(driver_id),
    thread_id       TEXT REFERENCES chat_threads(thread_id),
    facility_id     TEXT REFERENCES facilities(facility_id),
    reason_code     TEXT NOT NULL,
    summary         TEXT NOT NULL,
    context         JSONB NOT NULL,
    status          TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED')),
    urgency         TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (urgency IN ('LOW','MEDIUM','HIGH','CRITICAL')),
    owner_user_id   TEXT,
    next_action     TEXT,
    resolution      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at     TIMESTAMPTZ
);
CREATE INDEX ix_cases_open ON escalation_cases(status, created_at);

-- ---------- inbox (inbound events) ----------
CREATE TABLE inbound_events (
    event_id          TEXT PRIMARY KEY,             -- provider message id (wamid) or status id: dedupe key
    channel           TEXT NOT NULL,
    event_kind        TEXT NOT NULL CHECK (event_kind IN ('MESSAGE','STATUS','UNSUPPORTED')),
    external_sender   TEXT,
    provider_ts       TIMESTAMPTZ,                  -- timestamp reported by provider (ordering)
    payload           JSONB NOT NULL,
    status            TEXT NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED','PROCESSING','DONE','FAILED','IGNORED')),
    attempts          INTEGER NOT NULL DEFAULT 0,
    locked_until      TIMESTAMPTZ,
    last_error        TEXT,
    correlation_id    TEXT NOT NULL,
    received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at      TIMESTAMPTZ
);
CREATE INDEX ix_inbound_pending ON inbound_events(status, received_at) WHERE status IN ('RECEIVED','PROCESSING','FAILED');

-- ---------- outbox (outbound messages) ----------
CREATE TABLE outbound_messages (
    outbound_id          TEXT PRIMARY KEY,
    thread_id            TEXT REFERENCES chat_threads(thread_id),
    channel              TEXT NOT NULL CHECK (channel IN ('WHATSAPP','SIMULATOR')),
    recipient            TEXT NOT NULL,
    body                 TEXT NOT NULL,
    message_kind         TEXT NOT NULL DEFAULT 'SESSION_TEXT' CHECK (message_kind IN ('SESSION_TEXT','TEMPLATE')),
    template_name        TEXT,
    status               TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN
        ('PENDING','SENDING','SENT','DELIVERED','READ','FAILED','BLOCKED','UNCERTAIN')),
    attempts             INTEGER NOT NULL DEFAULT 0,
    next_attempt_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_until         TIMESTAMPTZ,
    provider_message_id  TEXT UNIQUE,
    last_status_ts       TIMESTAMPTZ,                  -- provider timestamp of latest applied status
    last_error           TEXT,
    caused_by            TEXT,                         -- e.g. request id / case id
    correlation_id       TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at              TIMESTAMPTZ
);
CREATE INDEX ix_outbox_due ON outbound_messages(status, next_attempt_at) WHERE status IN ('PENDING','FAILED','UNCERTAIN');

-- ---------- usage caps (zero-cost mode) ----------
CREATE TABLE usage_counters (
    counter_key   TEXT NOT NULL,       -- 'model_calls', 'model_input_tokens', 'whatsapp_sends'
    period        DATE NOT NULL,
    value         BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (counter_key, period)
);

-- ---------- audit ----------
CREATE TABLE audit_events (
    audit_id        BIGSERIAL PRIMARY KEY,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor           TEXT NOT NULL,       -- 'driver:DRV006', 'planner:<id>', 'agent', 'system'
    action          TEXT NOT NULL,
    entity_type     TEXT,
    entity_id       TEXT,
    reason          TEXT,
    before_state    JSONB,
    after_state     JSONB,
    correlation_id  TEXT
);
CREATE INDEX ix_audit_entity ON audit_events(entity_type, entity_id);
