CREATE TABLE marketing_lead_scoring (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 1,
  rules jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'array'),
  threshold integer NOT NULL CHECK (threshold BETWEEN 1 AND 10000)
);
ALTER TABLE marketing_lead_scoring ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_lead_scoring FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON marketing_lead_scoring
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON marketing_lead_scoring TO app_user;
