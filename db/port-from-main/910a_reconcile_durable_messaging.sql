-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/017a_reconcile_durable_messaging.sql
-- Original number: 017a
-- Source commit: 3aea9dc7 (main)
-- Ported number: 910a. Body below is byte-identical to the original.

-- Reconcile databases that already applied the original 017 before running 018–020.
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS resend_of uuid,
  ADD COLUMN IF NOT EXISTS delivery_uncertain boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS flow_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS flow_available_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.webhook_inbox
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS dead_letter_at timestamptz;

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
  FROM next WHERE job.id = next.id RETURNING job.id, job.event, job.attempts
$$;

CREATE OR REPLACE FUNCTION public.messaging_finish_webhook(p_id bigint, p_attempt integer, p_retry_seconds integer, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE public.webhook_inbox
  SET lease_until = NULL,
      completed_at = CASE WHEN p_retry_seconds IS NULL OR attempts >= 8 THEN now() END,
      last_error = left(p_error, 500),
      dead_letter_at = CASE WHEN p_error IS NOT NULL AND attempts >= 8 THEN now() END,
      available_at = now() + (coalesce(p_retry_seconds, 0) * interval '1 second')
  WHERE id = p_id AND attempts = p_attempt AND completed_at IS NULL
$$;

CREATE OR REPLACE FUNCTION public.messaging_flow_jobs(max_jobs integer)
RETURNS TABLE(tenant_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT job.tenant_id, job.id FROM public.messages AS job
  WHERE job.flow_pending AND job.flow_available_at <= now() AND NOT EXISTS (
    SELECT 1 FROM public.messages AS previous
    WHERE previous.conversation_id = job.conversation_id AND previous.flow_pending AND previous.seq < job.seq
  )
  ORDER BY job.seq LIMIT least(greatest(max_jobs, 1), 50)
$$;

CREATE OR REPLACE FUNCTION public.messaging_maintain_webhooks()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE public.webhook_inbox SET completed_at = now(), dead_letter_at = now(), lease_until = NULL,
    last_error = COALESCE(last_error, 'Worker lease expired on final attempt')
  WHERE completed_at IS NULL AND attempts >= 8 AND lease_until <= now();
  DELETE FROM public.webhook_inbox WHERE id IN (
    SELECT id FROM public.webhook_inbox
    WHERE completed_at < now() - interval '30 days' ORDER BY id LIMIT 1000
  );
$$;

DROP FUNCTION IF EXISTS public.messaging_finish_webhook(bigint, integer, integer);
REVOKE ALL ON FUNCTION public.messaging_finish_webhook(bigint, integer, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_finish_webhook(bigint, integer, integer, text) TO app_user;
REVOKE ALL ON FUNCTION public.messaging_maintain_webhooks() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_maintain_webhooks() TO app_user;
