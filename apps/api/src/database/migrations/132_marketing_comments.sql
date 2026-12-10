CREATE TABLE marketing_comment_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name text NOT NULL,
  provider_post_id text,
  keywords text[] NOT NULL DEFAULT '{}',
  exclusions text[] NOT NULL DEFAULT '{}',
  reply text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_comment_rules_channel_idx ON marketing_comment_rules (tenant_id, channel_id) WHERE enabled;
ALTER TABLE marketing_comment_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_comment_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON marketing_comment_rules
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON marketing_comment_rules TO app_user;

CREATE TABLE marketing_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  provider_comment_id text NOT NULL,
  provider_post_id text NOT NULL,
  author_name text,
  provider_author_id text,
  body text NOT NULL,
  rule_id uuid REFERENCES marketing_comment_rules(id) ON DELETE SET NULL,
  automation_status text CHECK (automation_status IN ('attempted','sent','review')),
  reply_body text,
  provider_reply_id text,
  replied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel_id, provider_comment_id)
);

CREATE INDEX marketing_comments_tenant_date_idx ON marketing_comments (tenant_id, created_at DESC, id);
CREATE INDEX marketing_comments_reply_cooldown_idx ON marketing_comments (channel_id, provider_author_id, created_at DESC)
  WHERE automation_status IS NOT NULL;
ALTER TABLE marketing_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_comments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON marketing_comments
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON marketing_comments TO app_user;
