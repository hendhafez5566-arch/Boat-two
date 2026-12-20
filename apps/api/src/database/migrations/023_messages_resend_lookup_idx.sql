-- concurrent-index: messages_resend_lookup_idx
CREATE INDEX CONCURRENTLY IF NOT EXISTS messages_resend_lookup_idx ON messages(resend_of) WHERE resend_of IS NOT NULL;
