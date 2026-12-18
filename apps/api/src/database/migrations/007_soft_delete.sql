ALTER TABLE channels ADD COLUMN deleted_at timestamptz;

CREATE OR REPLACE FUNCTION channel_lookup(p_type text, p_external_id text)
RETURNS TABLE (id uuid, tenant_id uuid, type text, name text, status text, credentials_enc text, settings jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.tenant_id, c.type, c.name, c.status, c.credentials_enc, c.settings
  FROM channels c
  WHERE c.type = p_type AND c.external_id = p_external_id AND c.deleted_at IS NULL
$$;
