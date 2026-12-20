-- concurrent-index: messages_outbound_pending_idx
CREATE INDEX CONCURRENTLY IF NOT EXISTS messages_outbound_pending_idx ON messages(dispatch_available_at, seq)
  WHERE direction = 'out' AND status = 'queued' AND NOT is_internal;
