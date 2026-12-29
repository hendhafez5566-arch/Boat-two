-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/012_ai_reservation_audit.sql
-- Original number: 012
-- Source commit: 3aea9dc7 (main)
-- Ported number: 145. Body below is byte-identical to the original.

CREATE TABLE ai_reservation_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  reservation_ids uuid[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_reservation_audit_tenant_created_idx ON ai_reservation_audit(tenant_id, created_at DESC);
ALTER TABLE ai_reservation_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_reservation_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_reservation_audit
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON ai_reservation_audit TO app_user;
