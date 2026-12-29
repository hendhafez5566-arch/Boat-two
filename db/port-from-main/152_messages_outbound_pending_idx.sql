-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/019_messages_outbound_pending_idx.sql
-- Original number: 019
-- Source commit: 3aea9dc7 (main)
-- Ported number: 152. Body below is byte-identical to the original.

-- concurrent-index: messages_outbound_pending_idx
CREATE INDEX CONCURRENTLY IF NOT EXISTS messages_outbound_pending_idx ON messages(dispatch_available_at, seq)
  WHERE direction = 'out' AND status = 'queued' AND NOT is_internal;
