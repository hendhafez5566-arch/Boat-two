-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/028_ops_aggregate_access.sql
-- Original number: 028
-- Source commit: 3aea9dc7 (main)
-- Ported number: 921. Body below is byte-identical to the original.

CREATE FUNCTION public.ops_launch_counts()
RETURNS TABLE(channels bigint, contacts bigint, conversations bigint, messages bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
SET row_security = off
AS $$
  SELECT (SELECT count(*) FROM public.channels WHERE deleted_at IS NULL),
         (SELECT count(*) FROM public.contacts),
         (SELECT count(*) FROM public.conversations),
         (SELECT count(*) FROM public.messages)
$$;

REVOKE ALL ON FUNCTION public.ops_launch_counts() FROM PUBLIC, app_user;
