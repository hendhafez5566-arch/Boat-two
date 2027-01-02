-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/014_ai_usage_admin.sql
-- Original number: 014
-- Source commit: 3aea9dc7 (main)
-- Ported number: 907. Body below is byte-identical to the original.

CREATE TABLE ai_usage_correction_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES users(id),
  period date NOT NULL,
  reason text NOT NULL,
  before_usage jsonb NOT NULL,
  after_usage jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_usage_correction_period_idx ON ai_usage_correction_audit(tenant_id, period, created_at DESC);
ALTER TABLE ai_usage_correction_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_correction_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_usage_correction_audit
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON ai_usage_correction_audit TO app_user;

CREATE FUNCTION public.ai_usage_admin_page(p_period date, p_after uuid)
RETURNS TABLE(tenant_id uuid, name text, input_tokens bigint, output_tokens bigint, replies integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT t.id, t.name, coalesce(u.input_tokens, 0), coalesce(u.output_tokens, 0), coalesce(u.replies, 0)
  FROM public.tenants AS t
  LEFT JOIN public.ai_usage AS u ON u.tenant_id = t.id AND u.period = p_period
  WHERE p_after IS NULL OR t.id > p_after
  ORDER BY t.id LIMIT 51
$$;
REVOKE ALL ON FUNCTION public.ai_usage_admin_page(date, uuid) FROM PUBLIC;
