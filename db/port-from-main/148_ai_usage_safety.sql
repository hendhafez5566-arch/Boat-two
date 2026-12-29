-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/015_ai_usage_safety.sql
-- Original number: 015
-- Source commit: 3aea9dc7 (main)
-- Ported number: 148. Body below is byte-identical to the original.

REVOKE EXECUTE ON FUNCTION public.ai_usage_admin_page(date, uuid) FROM app_user;
ALTER FUNCTION public.ai_usage_admin_page(date, uuid) SECURITY INVOKER;

ALTER TABLE ai_usage
  ADD COLUMN token_overshoot bigint NOT NULL DEFAULT 0 CHECK (token_overshoot >= 0),
  ADD COLUMN unbilled_tokens bigint NOT NULL DEFAULT 0 CHECK (unbilled_tokens >= 0),
  ADD COLUMN token_blocked_at timestamptz;

CREATE TABLE ai_token_rejections (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day date NOT NULL,
  reason text NOT NULL,
  PRIMARY KEY (tenant_id, day)
);
ALTER TABLE ai_token_rejections ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_token_rejections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_token_rejections
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT INSERT ON ai_token_rejections TO app_user;
