-- Public demonstrations never write operational reservations, shipments or messages.
-- The opaque cookie identifies one short-lived sandbox, persisted across refreshes.
CREATE TABLE demo_sessions (
  session_id UUID PRIMARY KEY,
  state JSONB NOT NULL CHECK (jsonb_typeof(state) = 'object'),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '2 hours'
);
CREATE INDEX demo_sessions_expiry ON demo_sessions(expires_at);
