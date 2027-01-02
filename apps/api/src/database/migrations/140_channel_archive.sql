-- Applied by apps/api/src/database/migrate.ts.
-- Supersedes db/port-from-main/140_soft_delete.sql and
-- db/port-from-main/142_reusable_channel_identifier.sql for now; that directory
-- is not read by any migration runner. The port stage decides reconciliation.

ALTER TABLE channels ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE OR REPLACE FUNCTION channel_lookup(p_type text, p_external_id text)
RETURNS TABLE (id uuid, tenant_id uuid, type text, name text, status text, credentials_enc text, settings jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.tenant_id, c.type, c.name, c.status, c.credentials_enc, c.settings
  FROM channels c
  WHERE c.type = p_type AND c.external_id = p_external_id AND c.deleted_at IS NULL
$$;

ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_type_external_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS channels_live_type_external_id_key
  ON channels (type, external_id) WHERE deleted_at IS NULL;
