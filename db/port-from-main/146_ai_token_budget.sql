-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/013_ai_token_budget.sql
-- Original number: 013
-- Source commit: 3aea9dc7 (main)
-- Ported number: 146. Body below is byte-identical to the original.

ALTER TABLE ai_reply_reservations ADD COLUMN reserved_tokens bigint NOT NULL DEFAULT 0 CHECK (reserved_tokens >= 0);

UPDATE plans SET limits = jsonb_build_object(
  'ai_tokens_per_reply', 12000,
  'ai_tokens_monthly', CASE WHEN (limits->>'ai_credits')::bigint = -1 THEN 12000000
    ELSE 12000 * COALESCE((limits->>'ai_credits')::bigint, 0) END
) || limits;
