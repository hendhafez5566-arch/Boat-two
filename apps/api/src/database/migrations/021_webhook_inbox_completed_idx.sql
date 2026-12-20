-- concurrent-index: webhook_inbox_completed_idx
CREATE INDEX CONCURRENTLY IF NOT EXISTS webhook_inbox_completed_idx ON webhook_inbox(completed_at, id) WHERE completed_at IS NOT NULL;
