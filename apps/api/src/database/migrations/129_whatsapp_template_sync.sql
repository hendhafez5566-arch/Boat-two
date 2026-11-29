ALTER TABLE channels
  ADD COLUMN template_sync_due_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN template_sync_lease uuid,
  ADD COLUMN template_sync_cursor text,
  ADD COLUMN template_sync_completed_at timestamptz;

CREATE INDEX whatsapp_template_sync_due
  ON channels (template_sync_due_at, id)
  WHERE type = 'whatsapp' AND status = 'active' AND credentials_enc IS NOT NULL;

-- The worker discovers channel identifiers globally, then claims and writes under tenant RLS.
CREATE FUNCTION whatsapp_template_sync_due(p_channel uuid, p_limit integer)
RETURNS TABLE(id uuid, tenant_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT channels.id, channels.tenant_id FROM channels
  WHERE type = 'whatsapp' AND status = 'active' AND credentials_enc IS NOT NULL
    AND template_sync_due_at <= now()
    AND (p_channel IS NULL OR channels.id = p_channel)
  ORDER BY template_sync_due_at, channels.id
  LIMIT LEAST(GREATEST(p_limit, 1), 25)
$$;
REVOKE ALL ON FUNCTION whatsapp_template_sync_due(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION whatsapp_template_sync_due(uuid, integer) TO app_user;
