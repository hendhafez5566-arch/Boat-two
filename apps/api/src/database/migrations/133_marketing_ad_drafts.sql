CREATE TABLE marketing_ad_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  body text NOT NULL,
  creative_url text,
  facebook_channel_id uuid REFERENCES channels(id) ON DELETE SET NULL,
  whatsapp_channel_id uuid REFERENCES channels(id) ON DELETE SET NULL,
  flow_id uuid REFERENCES flows(id) ON DELETE SET NULL,
  country char(2) NOT NULL,
  audience text NOT NULL DEFAULT '',
  currency char(3) NOT NULL,
  total_budget_minor integer NOT NULL CHECK (total_budget_minor > 0),
  start_date date NOT NULL,
  end_date date NOT NULL CHECK (end_date >= start_date),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_ad_drafts_tenant_date_idx ON marketing_ad_drafts (tenant_id, updated_at DESC, id);
ALTER TABLE marketing_ad_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_ad_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON marketing_ad_drafts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON marketing_ad_drafts TO app_user;
