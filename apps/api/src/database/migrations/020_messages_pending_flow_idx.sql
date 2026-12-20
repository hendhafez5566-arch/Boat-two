-- concurrent-index: messages_pending_flow_idx
CREATE INDEX CONCURRENTLY IF NOT EXISTS messages_pending_flow_idx ON messages(conversation_id, seq) WHERE flow_pending;
