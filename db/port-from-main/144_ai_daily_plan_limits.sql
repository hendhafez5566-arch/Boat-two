-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/011_ai_daily_plan_limits.sql
-- Original number: 011
-- Source commit: 3aea9dc7 (main)
-- Ported number: 144. Body below is byte-identical to the original.

WITH defaults AS (
  SELECT id, GREATEST(50, CEIL(COALESCE((limits->>'ai_credits')::numeric, 0) / 10))::int AS daily,
         COALESCE((limits->>'ai_credits')::int, 0) AS monthly
  FROM plans
)
UPDATE plans SET limits = plans.limits || jsonb_build_object(
  'ai_daily_replies', defaults.daily,
  'ai_conversation_daily_replies', 20,
  'ai_daily_replies_max', CASE WHEN monthly = -1 THEN 500 ELSE GREATEST(daily, monthly) END,
  'ai_conversation_daily_replies_max', CASE WHEN monthly = -1 THEN 500 ELSE GREATEST(daily, monthly) END
)
FROM defaults WHERE plans.id = defaults.id;

ALTER TABLE ai_settings
  ADD COLUMN daily_reply_limit integer CHECK (daily_reply_limit > 0),
  ADD COLUMN conversation_daily_reply_limit integer CHECK (conversation_daily_reply_limit > 0);
