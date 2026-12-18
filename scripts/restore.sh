#!/usr/bin/env bash
set -euo pipefail
umask 077

force=false
if [[ "${1:-}" == --force ]]; then
  force=true
  shift
fi
if [[ $# != 1 || ! "$1" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}$ ]]; then
  echo "Usage: $0 [--force] YYYY-MM-DD-HHMM" >&2
  exit 2
fi

: "${BACKUP_DIR:?Set the private backup storage path}"
: "${BACKUP_AGE_IDENTITY_FILE:?Set the path to the age private identity}"
: "${RESTORE_DATABASE_URL:?Set the administrative URL for the fresh target database}"
: "${LIVE_DATABASE_NAME:?Set the live database name for comparison}"
: "${RESTORE_UPLOAD_DIR:?Set a new attachment directory}"

snapshot="$1"
folder="$BACKUP_DIR/$snapshot"
target=$(psql "$RESTORE_DATABASE_URL" -XAtw -v ON_ERROR_STOP=1 -c 'SELECT current_database()')
if [[ "$target" == "$LIVE_DATABASE_NAME" && "$force" == false ]]; then
  echo "Target has the live database name. Select a separate scratch database." >&2
  exit 1
fi
fresh=$(psql "$RESTORE_DATABASE_URL" -XAtw -v ON_ERROR_STOP=1 -c "
  SELECT NOT EXISTS (
    SELECT 1 FROM pg_namespace WHERE nspname <> 'public' AND nspname <> 'information_schema'
      AND nspname NOT LIKE 'pg_%'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql'
  )")
if [[ "$fresh" != t ]]; then
  echo "Restore target must be a fresh database" >&2
  exit 1
fi

test -r "$folder/db-$snapshot.dump.age"
test -r "$folder/uploads-$snapshot.tar.gz.age"
if [[ -e "$RESTORE_UPLOAD_DIR" || -L "$RESTORE_UPLOAD_DIR" ]]; then
  echo "Restore upload directory must be a new path" >&2
  exit 1
fi

stage=$(mktemp -d "$(dirname -- "$RESTORE_UPLOAD_DIR")/.restore.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
age --decrypt --identity "$BACKUP_AGE_IDENTITY_FILE" "$folder/uploads-$snapshot.tar.gz.age" |
  tar -xzf - --no-same-owner --no-same-permissions -C "$stage"
# Verify the complete encrypted stream before invoking the transactional restore.
age --decrypt --identity "$BACKUP_AGE_IDENTITY_FILE" "$folder/db-$snapshot.dump.age" > /dev/null
age --decrypt --identity "$BACKUP_AGE_IDENTITY_FILE" "$folder/db-$snapshot.dump.age" |
  pg_restore --no-password --dbname="$RESTORE_DATABASE_URL" --no-owner --single-transaction --exit-on-error
mv -T -- "$stage" "$RESTORE_UPLOAD_DIR"
trap - EXIT

echo "Restored database $target and uploads from $snapshot (UTC)"
