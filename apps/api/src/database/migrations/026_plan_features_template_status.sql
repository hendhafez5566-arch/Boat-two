UPDATE plans
SET features = features - ARRAY['white_label', 'api_access', 'broadcasts']
WHERE features ?| ARRAY['white_label', 'api_access', 'broadcasts'];

ALTER TABLE whatsapp_templates
  DROP CONSTRAINT whatsapp_templates_status_check,
  ADD CONSTRAINT whatsapp_templates_status_check
    CHECK (status IN ('draft','pending','approved','rejected','paused','disabled','in_appeal','limit_exceeded','unknown')),
  ADD COLUMN provider_status text;
