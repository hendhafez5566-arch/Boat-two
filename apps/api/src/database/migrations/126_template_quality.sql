ALTER TABLE whatsapp_templates ADD COLUMN IF NOT EXISTS quality_score text
  CHECK (quality_score IN ('GREEN', 'YELLOW', 'RED', 'UNKNOWN'));
