-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/018_messages_idempotency_key_idx.sql
-- Original number: 018
-- Source commit: 3aea9dc7 (main)
-- Ported number: 911. Body below is byte-identical to the original.

-- concurrent-index: messages_idempotency_key_idx
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS messages_idempotency_key_idx ON messages (tenant_id, idempotency_key);
