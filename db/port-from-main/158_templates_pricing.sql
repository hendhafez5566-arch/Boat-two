-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/025_templates_pricing.sql
-- Original number: 025
-- Source commit: 3aea9dc7 (main)
-- Ported number: 158. Body below is byte-identical to the original.

CREATE TABLE whatsapp_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name text NOT NULL, language text NOT NULL, category text NOT NULL,
  components jsonb NOT NULL, variable_examples jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected','paused','disabled')),
  meta_template_id text, rejected_reason text, submitted_at timestamptz,
  decided_at timestamptz, last_synced_at timestamptz, created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel_id, name, language)
);
CREATE TABLE whatsapp_template_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  template_id uuid NOT NULL,
  actor_user_id uuid, actor_label text NOT NULL,
  from_status text, to_status text NOT NULL, reason text,
  payload jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE whatsapp_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_template_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_template_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON whatsapp_templates USING
 (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON whatsapp_template_events USING
 (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_templates TO app_user;
GRANT SELECT, INSERT ON whatsapp_template_events TO app_user;
CREATE INDEX whatsapp_templates_tenant ON whatsapp_templates(tenant_id, updated_at DESC);
CREATE INDEX whatsapp_template_events_tenant ON whatsapp_template_events(tenant_id, template_id, created_at DESC);
ALTER TABLE subscriptions ADD COLUMN limits_snapshot jsonb;
UPDATE subscriptions AS subscription SET limits_snapshot = plan.limits
FROM plans AS plan
WHERE subscription.plan_id = plan.id AND plan.price_cents > 0
  AND subscription.status IN ('active', 'past_due') AND subscription.current_period_end > now();
CREATE FUNCTION public.channel_lookup_waba(p_waba_id text)
RETURNS TABLE(id uuid, tenant_id uuid, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.id, c.tenant_id, c.status FROM public.channels c
  WHERE c.type = 'whatsapp' AND c.deleted_at IS NULL AND c.settings->>'wabaId' = p_waba_id
$$;
REVOKE ALL ON FUNCTION public.channel_lookup_waba(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.channel_lookup_waba(text) TO app_user;
