ALTER TABLE whatsapp_templates
  ADD COLUMN folder text NOT NULL DEFAULT '',
  ADD COLUMN tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN favorite boolean NOT NULL DEFAULT false,
  ADD COLUMN organization_revision integer NOT NULL DEFAULT 1;
