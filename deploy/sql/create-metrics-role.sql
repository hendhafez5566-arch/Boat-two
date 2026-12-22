\set ON_ERROR_STOP on
BEGIN;

SELECT 'CREATE ROLE boat_metrics'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'boat_metrics')
\gexec

\if :{?restore_placeholder}
-- The restore target needs the ACL grantee before restoring the function.
\else
ALTER ROLE boat_metrics LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT
  PASSWORD :'metrics_password';

SELECT format('REVOKE %I FROM boat_metrics CASCADE', parent.rolname)
FROM pg_auth_members AS membership
JOIN pg_roles AS parent ON parent.oid = membership.roleid
WHERE membership.member = 'boat_metrics'::regrole
\gexec

SELECT format('REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA %I FROM boat_metrics CASCADE', nspname)
FROM pg_namespace WHERE nspname <> 'information_schema' AND nspname NOT LIKE 'pg_%'
\gexec

REVOKE ALL PRIVILEGES ON SCHEMA public FROM boat_metrics;
REVOKE ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public FROM boat_metrics;
REVOKE ALL PRIVILEGES ON DATABASE :"DBNAME" FROM boat_metrics;
GRANT CONNECT ON DATABASE :"DBNAME" TO boat_metrics;
GRANT USAGE ON SCHEMA public TO boat_metrics;
GRANT EXECUTE ON FUNCTION public.ops_launch_counts(text) TO boat_metrics;
\endif
COMMIT;
