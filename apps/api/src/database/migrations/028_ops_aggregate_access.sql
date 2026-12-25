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
