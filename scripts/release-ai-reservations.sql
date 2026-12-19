-- Run with psql against the administrative connection, passing -v tenant_id=<uuid>.
-- Release pending work for one tenant, including work whose provider is still in flight.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('ai-reply'), hashtext((:'tenant_id'::uuid)::text));
DELETE FROM public.ai_reply_reservations
WHERE tenant_id = :'tenant_id'::uuid AND completed_at IS NULL
RETURNING id, reserved_at;
COMMIT;
