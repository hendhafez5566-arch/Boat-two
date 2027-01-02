-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/022_messaging_recovery.sql
-- Original number: 022
-- Source commit: 3aea9dc7 (main)
-- Ported number: 915. Body below is byte-identical to the original.


ALTER TABLE public.messages ADD COLUMN dispatch_exhausted boolean NOT NULL DEFAULT false;
ALTER TABLE public.webhook_inbox ADD COLUMN tenant_id uuid;
CREATE TABLE public.webhook_maintenance_schedule (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  next_run timestamptz NOT NULL
);
INSERT INTO public.webhook_maintenance_schedule VALUES (true, now());

CREATE OR REPLACE FUNCTION public.messaging_accept_webhook(p_provider text, p_event jsonb, p_key text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.webhook_inbox(provider, event, event_key, tenant_id)
  VALUES (p_provider, p_event, p_key, (
    SELECT candidate.tenant_id FROM public.channel_lookup(p_event->>'channelType', p_event->>'externalChannelId') AS candidate
  ))
  ON CONFLICT (event_key) DO NOTHING
$$;

CREATE OR REPLACE FUNCTION public.messaging_maintain_webhooks()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.webhook_maintenance_schedule SET next_run = now() + interval '1 hour'
    WHERE singleton AND next_run <= now();
  IF NOT FOUND THEN RETURN; END IF;
  DELETE FROM public.webhook_inbox WHERE completed_at < now() - interval '30 days';
END
$$;

CREATE FUNCTION public.messaging_reap_webhook_leases()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE public.webhook_inbox SET completed_at = now(), dead_letter_at = now(), lease_until = NULL,
    last_error = COALESCE(last_error, 'Worker lease expired on final attempt')
  WHERE completed_at IS NULL AND attempts >= 8 AND lease_until <= now()
$$;

CREATE FUNCTION public.messaging_dead_letters()
RETURNS TABLE(id bigint, channel_type text, external_id text, content jsonb, failed_at timestamptz, error text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT job.id, job.event->>'channelType', job.event->>'externalMessageId', job.event->'content',
    job.dead_letter_at, job.last_error
  FROM public.webhook_inbox AS job
  WHERE job.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND job.dead_letter_at IS NOT NULL AND job.event->>'kind' = 'message'
  ORDER BY job.dead_letter_at DESC LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.messaging_reap_webhook_leases() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_reap_webhook_leases() TO app_user;
REVOKE ALL ON FUNCTION public.messaging_dead_letters() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_dead_letters() TO app_user;

CREATE OR REPLACE FUNCTION public.messaging_claim_webhooks()
RETURNS TABLE(id bigint, event jsonb, attempts integer)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH next AS (
    SELECT job.id FROM public.webhook_inbox AS job
    WHERE job.completed_at IS NULL AND job.attempts < 8 AND job.available_at <= now() AND (job.lease_until IS NULL OR job.lease_until <= now())
    AND NOT EXISTS (
      SELECT 1 FROM public.webhook_inbox AS previous
      WHERE previous.completed_at IS NULL AND previous.id < job.id
        AND previous.event->>'channelType' = job.event->>'channelType'
        AND previous.event->>'externalChannelId' = job.event->>'externalChannelId'
        AND previous.event->>'contactExternalId' = job.event->>'contactExternalId'
    )
    ORDER BY job.id LIMIT 20 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.webhook_inbox AS job
  SET attempts = job.attempts + 1, lease_until = now() + interval '2 minutes'
  FROM next WHERE job.id = next.id RETURNING job.id, job.event || jsonb_build_object('acceptedTenantId', job.tenant_id), job.attempts
$$;
