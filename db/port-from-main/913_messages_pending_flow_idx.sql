-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/020_messages_pending_flow_idx.sql
-- Original number: 020
-- Source commit: 3aea9dc7 (main)
-- Ported number: 913. Body below is byte-identical to the original.

-- concurrent-index: messages_pending_flow_idx
CREATE INDEX CONCURRENTLY IF NOT EXISTS messages_pending_flow_idx ON messages(conversation_id, seq) WHERE flow_pending;
