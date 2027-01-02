-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/017_durable_messaging.sql
-- Original number: 017
-- Source commit: 3aea9dc7 (main)
-- Ported number: 910. Body below is byte-identical to the original.

CREATE TABLE webhook_inbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('whatsapp', 'meta')),
  event jsonb NOT NULL,
  event_key text NOT NULL UNIQUE,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  completed_at timestamptz,
  last_error text,
  dead_letter_at timestamptz
);
CREATE INDEX webhook_inbox_pending_idx ON webhook_inbox(id) WHERE completed_at IS NULL;
CREATE FUNCTION public.messaging_accept_webhook(p_provider text, p_event jsonb, p_key text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.webhook_inbox(provider, event, event_key) VALUES (p_provider, p_event, p_key)
  ON CONFLICT (event_key) DO NOTHING
$$;

CREATE FUNCTION public.messaging_claim_webhooks()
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

CREATE FUNCTION public.messaging_finish_webhook(p_id bigint, p_attempt integer, p_retry_seconds integer, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE public.webhook_inbox
  SET lease_until = NULL,
      completed_at = CASE WHEN p_retry_seconds IS NULL OR attempts >= 8 THEN now() END,
      last_error = left(p_error, 500),
      dead_letter_at = CASE WHEN p_error IS NOT NULL AND attempts >= 8 THEN now() END,
      available_at = now() + (coalesce(p_retry_seconds, 0) * interval '1 second')
  WHERE id = p_id AND attempts = p_attempt AND completed_at IS NULL
$$;

REVOKE ALL ON FUNCTION public.messaging_accept_webhook(text, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.messaging_claim_webhooks() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.messaging_finish_webhook(bigint, integer, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_accept_webhook(text, jsonb, text) TO app_user;
GRANT EXECUTE ON FUNCTION public.messaging_claim_webhooks() TO app_user;
GRANT EXECUTE ON FUNCTION public.messaging_finish_webhook(bigint, integer, integer, text) TO app_user;

ALTER TABLE messages ADD COLUMN idempotency_key uuid,
  ADD COLUMN dispatch_started_at timestamptz,
  ADD COLUMN dispatch_available_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN dispatch_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN resend_of uuid,
  ADD COLUMN delivery_uncertain boolean NOT NULL DEFAULT false;
ALTER TABLE messages ALTER COLUMN idempotency_key SET DEFAULT gen_random_uuid();



CREATE FUNCTION public.messaging_outbound_jobs(max_jobs integer)
RETURNS TABLE(tenant_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.tenant_id, m.id FROM public.messages m
  WHERE m.direction = 'out' AND m.status = 'queued' AND NOT m.is_internal
    AND m.dispatch_available_at <= now()
    AND (m.dispatch_started_at IS NULL OR m.dispatch_started_at <= now() - interval '2 minutes')
    AND NOT EXISTS (
      SELECT 1 FROM public.messages previous WHERE previous.conversation_id = m.conversation_id
        AND previous.seq < m.seq AND previous.direction = 'out' AND previous.status = 'queued' AND NOT previous.is_internal
    )
  ORDER BY m.dispatch_available_at, m.seq
  LIMIT least(greatest(max_jobs, 1), 50)
$$;
REVOKE ALL ON FUNCTION public.messaging_outbound_jobs(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_outbound_jobs(integer) TO app_user;

ALTER TABLE messages ADD COLUMN flow_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN flow_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN flow_available_at timestamptz NOT NULL DEFAULT now();

CREATE FUNCTION public.messaging_flow_jobs(max_jobs integer)
RETURNS TABLE(tenant_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT job.tenant_id, job.id FROM public.messages AS job
  WHERE job.flow_pending AND job.flow_available_at <= now() AND NOT EXISTS (
    SELECT 1 FROM public.messages AS previous
    WHERE previous.conversation_id = job.conversation_id AND previous.flow_pending AND previous.seq < job.seq
  )
  ORDER BY job.seq LIMIT least(greatest(max_jobs, 1), 50)
$$;
REVOKE ALL ON FUNCTION public.messaging_flow_jobs(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_flow_jobs(integer) TO app_user;

CREATE FUNCTION public.messaging_maintain_webhooks()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE public.webhook_inbox SET completed_at = now(), dead_letter_at = now(), lease_until = NULL,
    last_error = COALESCE(last_error, 'Worker lease expired on final attempt')
  WHERE completed_at IS NULL AND attempts >= 8 AND lease_until <= now();
  DELETE FROM public.webhook_inbox WHERE id IN (
    SELECT id FROM public.webhook_inbox
    WHERE completed_at < now() - interval '30 days' ORDER BY id LIMIT 1000
  );
$$;
REVOKE ALL ON FUNCTION public.messaging_maintain_webhooks() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.messaging_maintain_webhooks() TO app_user;
