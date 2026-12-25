#!/usr/bin/env bash
set -euo pipefail
: "${BOAT_APP_DATABASE_PASSWORD:?set BOAT_APP_DATABASE_PASSWORD in postgres.env}"
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<'SQL'
\getenv app_password BOAT_APP_DATABASE_PASSWORD
CREATE ROLE app_user LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'app_password';
GRANT CONNECT ON DATABASE :"DBNAME" TO app_user;
SQL
