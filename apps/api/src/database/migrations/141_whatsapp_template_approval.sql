-- Main's draft, pending, approved, rejected, paused, disabled, in_appeal,
-- limit_exceeded and unknown map to uppercase. SUBMITTING, SUBMISSION_UNKNOWN
-- and ARCHIVED are local states with no equivalent on main.
ALTER TABLE whatsapp_templates
  ADD COLUMN IF NOT EXISTS provider_status text,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by uuid;

UPDATE whatsapp_templates SET provider_status = status
WHERE upper(status) NOT IN ('DRAFT', 'SUBMITTING', 'SUBMISSION_UNKNOWN', 'ARCHIVED', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'LIMIT_EXCEEDED', 'UNKNOWN');
UPDATE whatsapp_templates SET status = upper(status)
WHERE status <> upper(status) AND upper(status) IN ('DRAFT', 'SUBMITTING', 'SUBMISSION_UNKNOWN', 'ARCHIVED', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'LIMIT_EXCEEDED', 'UNKNOWN');
UPDATE whatsapp_templates SET status = 'UNKNOWN'
WHERE status NOT IN ('DRAFT', 'SUBMITTING', 'SUBMISSION_UNKNOWN', 'ARCHIVED', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'LIMIT_EXCEEDED', 'UNKNOWN');
UPDATE whatsapp_templates SET rejection_reason = error
WHERE status = 'REJECTED' AND rejection_reason IS NULL AND error IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'whatsapp_templates'::regclass
                 AND conname = 'whatsapp_templates_status_vocabulary') THEN
    ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_status_vocabulary
      CHECK (status IN ('DRAFT', 'SUBMITTING', 'SUBMISSION_UNKNOWN', 'ARCHIVED', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'LIMIT_EXCEEDED', 'UNKNOWN'));
  END IF;
END $$;

ALTER TABLE channels ADD COLUMN IF NOT EXISTS waba_id text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'channels'::regclass
                 AND conname = 'channels_waba_id_format') THEN
    ALTER TABLE channels ADD CONSTRAINT channels_waba_id_format CHECK (waba_id ~ '^[0-9]{1,32}$');
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS channels_waba_id_live ON channels (waba_id)
  WHERE type = 'whatsapp' AND deleted_at IS NULL AND waba_id IS NOT NULL;

CREATE OR REPLACE FUNCTION channel_lookup_waba(p_waba_id text)
RETURNS TABLE (id uuid, tenant_id uuid, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.tenant_id, c.status FROM public.channels c
  WHERE c.type = 'whatsapp' AND c.deleted_at IS NULL AND c.waba_id = p_waba_id
$$;
REVOKE ALL ON FUNCTION channel_lookup_waba(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION channel_lookup_waba(text) TO app_user;
