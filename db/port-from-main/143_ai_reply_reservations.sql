-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/010_ai_reply_reservations.sql
-- Original number: 010
-- Source commit: 3aea9dc7 (main)
-- Ported number: 143. Body below is byte-identical to the original.

CREATE TABLE ai_reply_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period date NOT NULL,
  conversation_id uuid,
  reserved_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX ai_reply_reservations_tenant_period_idx ON ai_reply_reservations (tenant_id, period);
CREATE INDEX ai_reply_reservations_reserved_at_idx ON ai_reply_reservations (reserved_at);
CREATE INDEX ai_reply_reservations_tenant_day_idx ON ai_reply_reservations (tenant_id, reserved_at);
ALTER TABLE ai_reply_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_reply_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_reply_reservations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_reply_reservations TO app_user;

CREATE FUNCTION public.sweep_ai_reply_reservations() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM public.ai_reply_reservations
  WHERE (completed_at IS NULL AND reserved_at <= now() - interval '5 minutes')
     OR (completed_at IS NOT NULL AND reserved_at < now() - interval '2 days');
$$;
REVOKE ALL ON FUNCTION public.sweep_ai_reply_reservations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sweep_ai_reply_reservations() TO app_user;
