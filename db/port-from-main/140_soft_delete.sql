-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/007_soft_delete.sql
-- Original number: 007
-- Source commit: 3aea9dc7 (main)
-- Ported number: 140. Body below is byte-identical to the original.

ALTER TABLE channels ADD COLUMN deleted_at timestamptz;

CREATE OR REPLACE FUNCTION channel_lookup(p_type text, p_external_id text)
RETURNS TABLE (id uuid, tenant_id uuid, type text, name text, status text, credentials_enc text, settings jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.tenant_id, c.type, c.name, c.status, c.credentials_enc, c.settings
  FROM channels c
  WHERE c.type = p_type AND c.external_id = p_external_id AND c.deleted_at IS NULL
$$;
