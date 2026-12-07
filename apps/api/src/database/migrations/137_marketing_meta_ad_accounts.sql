CREATE TABLE marketing_meta_ad_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_id text NOT NULL,
  name text NOT NULL,
  currency text NOT NULL,
  credentials_enc text NOT NULL,
  UNIQUE(tenant_id, provider_id),
  UNIQUE(tenant_id, id)
);
CREATE TABLE marketing_meta_ad_routes (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  provider_ad_id text NOT NULL,
  flow_id uuid NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
  PRIMARY KEY(tenant_id, account_id, provider_ad_id),
  FOREIGN KEY(tenant_id, account_id) REFERENCES marketing_meta_ad_accounts(tenant_id,id) ON DELETE CASCADE
);
ALTER TABLE marketing_meta_ad_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_meta_ad_accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE marketing_meta_ad_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_meta_ad_routes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON marketing_meta_ad_accounts USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
CREATE POLICY tenant_isolation ON marketing_meta_ad_routes USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON marketing_meta_ad_accounts TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON marketing_meta_ad_routes TO app_user;
