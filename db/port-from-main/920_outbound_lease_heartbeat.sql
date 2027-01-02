-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/027_outbound_lease_heartbeat.sql
-- Original number: 027
-- Source commit: 3aea9dc7 (main)
-- Ported number: 920. Body below is byte-identical to the original.

ALTER TABLE public.messages ADD COLUMN dispatch_lease_until timestamptz;

CREATE OR REPLACE FUNCTION public.messaging_outbound_jobs(max_jobs integer)
RETURNS TABLE(tenant_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.tenant_id, m.id FROM public.messages m
  WHERE m.direction = 'out' AND m.status = 'queued' AND NOT m.is_internal
    AND m.dispatch_available_at <= now()
    AND (m.dispatch_started_at IS NULL OR COALESCE(m.dispatch_lease_until, m.dispatch_started_at + interval '2 minutes') <= now())
    AND NOT EXISTS (
      SELECT 1 FROM public.messages previous WHERE previous.conversation_id = m.conversation_id
        AND previous.seq < m.seq AND previous.direction = 'out' AND previous.status = 'queued' AND NOT previous.is_internal
    )
  ORDER BY m.dispatch_available_at, m.seq
  LIMIT least(greatest(max_jobs, 1), 50)
$$;
