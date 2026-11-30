CREATE TABLE catalog_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  outbound_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  selection jsonb NOT NULL,
  terms jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','review')),
  order_id uuid REFERENCES commerce_orders(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE catalog_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog_quotes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON catalog_quotes USING
  (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON catalog_quotes TO app_user;
