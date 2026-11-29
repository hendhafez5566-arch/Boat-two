CREATE TABLE whatsapp_template_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES whatsapp_templates(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  action text NOT NULL CHECK (action IN ('created', 'updated')),
  snapshot jsonb NOT NULL
);

CREATE INDEX whatsapp_template_history_recent
  ON whatsapp_template_history (tenant_id, template_id, saved_at DESC, id DESC);

ALTER TABLE whatsapp_template_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_template_history FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON whatsapp_template_history
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT ON whatsapp_template_history TO app_user;

CREATE FUNCTION record_whatsapp_template_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ignored_fields text[] := ARRAY['id', 'tenant_id', 'channel_id', 'updated_at', 'provider_id', 'revision', 'organization_revision'];
  snapshot jsonb := to_jsonb(NEW) - ignored_fields;
BEGIN
  IF TG_OP = 'UPDATE' AND snapshot = (to_jsonb(OLD) - ignored_fields) THEN
    RETURN NEW;
  END IF;
  INSERT INTO whatsapp_template_history (template_id, tenant_id, action, snapshot)
  VALUES (NEW.id, NEW.tenant_id, CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END, snapshot);
  RETURN NEW;
END;
$$;

CREATE TRIGGER whatsapp_template_history_after_write
  AFTER INSERT OR UPDATE ON whatsapp_templates
  FOR EACH ROW EXECUTE FUNCTION record_whatsapp_template_history();
