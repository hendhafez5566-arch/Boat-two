-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/021_webhook_inbox_completed_idx.sql
-- Original number: 021
-- Source commit: 3aea9dc7 (main)
-- Ported number: 154. Body below is byte-identical to the original.

-- concurrent-index: webhook_inbox_completed_idx
CREATE INDEX CONCURRENTLY IF NOT EXISTS webhook_inbox_completed_idx ON webhook_inbox(completed_at, id) WHERE completed_at IS NOT NULL;
