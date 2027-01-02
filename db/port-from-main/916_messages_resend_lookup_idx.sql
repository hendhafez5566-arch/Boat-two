-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/023_messages_resend_lookup_idx.sql
-- Original number: 023
-- Source commit: 3aea9dc7 (main)
-- Ported number: 916. Body below is byte-identical to the original.

-- concurrent-index: messages_resend_lookup_idx
CREATE INDEX CONCURRENTLY IF NOT EXISTS messages_resend_lookup_idx ON messages(resend_of) WHERE resend_of IS NOT NULL;
