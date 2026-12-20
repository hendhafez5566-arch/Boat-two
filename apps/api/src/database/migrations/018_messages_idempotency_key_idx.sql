-- concurrent-index: messages_idempotency_key_idx
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS messages_idempotency_key_idx ON messages (tenant_id, idempotency_key);
