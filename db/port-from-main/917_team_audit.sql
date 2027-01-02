-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/024_team_audit.sql
-- Original number: 024
-- Source commit: 3aea9dc7 (main)
-- Ported number: 917. Body below is byte-identical to the original.

ALTER TABLE invitations ADD COLUMN revoked_at timestamptz;
WITH duplicates AS (
  SELECT id, row_number() OVER (
    PARTITION BY tenant_id, lower(email) ORDER BY expires_at DESC, created_at DESC, id
  ) AS rank FROM invitations WHERE accepted_at IS NULL
)
UPDATE invitations SET revoked_at = now()
WHERE id IN (SELECT id FROM duplicates WHERE rank > 1);
CREATE UNIQUE INDEX invitations_pending_email ON invitations (tenant_id, lower(email))
WHERE accepted_at IS NULL AND revoked_at IS NULL;

ALTER TABLE channels ADD COLUMN created_by uuid, ADD COLUMN updated_by uuid;
ALTER TABLE inbox_settings ADD COLUMN updated_by uuid;
CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_user_id uuid,
  actor_label text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_events USING
  (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE INDEX audit_events_tenant_latest ON audit_events (tenant_id, created_at DESC, id DESC);
GRANT SELECT, INSERT ON audit_events TO app_user;

CREATE OR REPLACE FUNCTION public.auth_find_invitation(p_hash text)
RETURNS TABLE (id uuid, tenant_id uuid, email text, role text, expires_at timestamptz, accepted_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT i.id, i.tenant_id, i.email, i.role, i.expires_at, i.accepted_at
  FROM public.invitations i WHERE i.token_hash = p_hash
    AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at > now()
$$;
