-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/026_plan_features_template_status.sql
-- Original number: 026
-- Source commit: 3aea9dc7 (main)
-- Ported number: 919. Body below is byte-identical to the original.

UPDATE plans
SET features = features - ARRAY['white_label', 'api_access', 'broadcasts']
WHERE features ?| ARRAY['white_label', 'api_access', 'broadcasts'];

ALTER TABLE whatsapp_templates
  DROP CONSTRAINT whatsapp_templates_status_check,
  ADD CONSTRAINT whatsapp_templates_status_check
    CHECK (status IN ('draft','pending','approved','rejected','paused','disabled','in_appeal','limit_exceeded','unknown')),
  ADD COLUMN provider_status text;
