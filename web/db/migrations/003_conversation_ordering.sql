-- 003: ordering guard so an older (out-of-order) message can never override a newer ETA.
ALTER TABLE conversation_state ADD COLUMN last_eta_source_ts TIMESTAMPTZ;
ALTER TABLE conversation_state ADD COLUMN pending_proposal_request_id TEXT REFERENCES booking_requests(request_id);
-- Provider message id is unique per channel when present (inbound dedupe at the business-record level too).
CREATE UNIQUE INDEX ux_chat_messages_external_id ON chat_messages(external_message_id)
    WHERE external_message_id IS NOT NULL AND NOT is_duplicate;
