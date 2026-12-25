#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${BACKUP_DATABASE_URL:?Set the test backup role URL}"
: "${DRILL_SOURCE_ADMIN_URL:?Set the seeded source admin URL}"
: "${DRILL_TARGET_ADMIN_URL:?Set the admin URL for a separate scratch cluster}"
: "${DRILL_INVALID_BACKUP_DATABASE_URL:?Set an unreachable test URL}"
: "${DRILL_EMPTY_DATABASE_URL:?Set the URL of an empty source database}"

sql() { psql "$1" -XAtw -v ON_ERROR_STOP=1 -c "$2"; }
cluster_id='SELECT system_identifier FROM pg_control_system()'
if [[ "$(sql "$DRILL_SOURCE_ADMIN_URL" "$cluster_id")" == "$(sql "$DRILL_TARGET_ADMIN_URL" "$cluster_id")" ]]; then
  echo 'Restore drill requires a separate PostgreSQL cluster' >&2
  exit 1
fi

scratch=$(mktemp -d)
database="boat_restore_drill_$(date -u +%s)_$$_$RANDOM"
created=false
cleanup() {
  if [[ "$created" == true ]]; then
    sql "$DRILL_TARGET_ADMIN_URL" "DROP DATABASE $database" >/dev/null
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

export LIVE_DATABASE_NAME
LIVE_DATABASE_NAME=$(sql "$DRILL_SOURCE_ADMIN_URL" 'SELECT current_database()')
export RESTORE_DATABASE_URL
RESTORE_DATABASE_URL=$(node -e '
  const url = new URL(process.env.DRILL_TARGET_ADMIN_URL);
  url.pathname = "/" + process.argv[1];
  console.log(url.href);
' "$database")
sql "$DRILL_TARGET_ADMIN_URL" "CREATE DATABASE $database TEMPLATE template0" >/dev/null
created=true

export UPLOAD_DIR="$scratch/uploads"
export BACKUP_DIR="$scratch/backups"
export BACKUP_AGE_IDENTITY_FILE="$scratch/identity"
export RESTORE_UPLOAD_DIR="$scratch/restored-uploads"
mkdir "$UPLOAD_DIR" "$BACKUP_DIR"
printf 'Synthetic attachment: مرحبا\n' > "$UPLOAD_DIR/proof.txt"
age-keygen -o "$BACKUP_AGE_IDENTITY_FILE"
BACKUP_AGE_RECIPIENT=$(age-keygen -y "$BACKUP_AGE_IDENTITY_FILE")
export BACKUP_AGE_RECIPIENT

for bad_url in "$DRILL_INVALID_BACKUP_DATABASE_URL" "$DRILL_EMPTY_DATABASE_URL"; do
  if BACKUP_DATABASE_URL="$bad_url" scripts/backup.sh; then
    echo 'Invalid or incomplete source unexpectedly published a backup' >&2
    exit 1
  fi
  test -z "$(find "$BACKUP_DIR" -mindepth 1 -type d -print -quit)"
done
if scripts/check-backup-freshness.sh; then
  echo 'Freshness check accepted an empty backup directory' >&2
  exit 1
fi

# Future-dated fixtures reproduce a clock moving backwards past retention cutoffs.
for offset in {1..28}; do
  future=$(date -u -d "2099-01-01 + $offset days" +%Y-%m-%d-0000)
  folder="$BACKUP_DIR/$future"
  mkdir "$folder"
  printf 'fixture' > "$folder/db-$future.dump.age"
  printf 'fixture' > "$folder/uploads-$future.tar.gz.age"
  touch -d '25 hours ago' "$folder"
done
scripts/backup.sh
snapshot=$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d ! -name '2099-*' -printf '%f')
test -s "$BACKUP_DIR/$snapshot/db-$snapshot.dump.age"
test -s "$BACKUP_DIR/$snapshot/uploads-$snapshot.tar.gz.age"
scripts/check-backup-freshness.sh
touch -d '25 hours ago' "$BACKUP_DIR/$snapshot"
if scripts/check-backup-freshness.sh; then
  echo 'Freshness check accepted a stale backup' >&2
  exit 1
fi

if RESTORE_DATABASE_URL="$DRILL_SOURCE_ADMIN_URL" scripts/restore.sh "$snapshot"; then
  echo 'Restore unexpectedly accepted the live database name' >&2
  exit 1
fi
if [[ -n "${REHEARSAL_API_IMAGE:-}" ]]; then
  export LIVE_CLUSTER_SYSTEM_ID
  LIVE_CLUSTER_SYSTEM_ID=$(sql "$DRILL_SOURCE_ADMIN_URL" "$cluster_id")
  export REHEARSAL_NETWORK_ADMIN_URL="$RESTORE_DATABASE_URL"
  export REHEARSAL_API_DATABASE_URL
  REHEARSAL_API_DATABASE_URL=$(node -e '
    const url = new URL(process.env.RESTORE_DATABASE_URL);
    url.username = "app_user";
    url.password = process.env.DRILL_REHEARSAL_APP_PASSWORD;
    console.log(url.href);
  ')
  scripts/phase8-restore-rehearsal.sh "$snapshot"
else
  scripts/restore.sh "$snapshot"
fi
cmp "$UPLOAD_DIR/proof.txt" "$RESTORE_UPLOAD_DIR/proof.txt"
counts='SELECT (SELECT count(*) FROM tenants), (SELECT count(*) FROM conversations), (SELECT count(*) FROM messages)'
source_counts=$(sql "$DRILL_SOURCE_ADMIN_URL" "$counts")
restored_counts=$(sql "$RESTORE_DATABASE_URL" "$counts")
test "$source_counts" = "$restored_counts"
test "$restored_counts" = '2|1|1'
printf 'Restore drill %s UTC on separate clusters. tenants|conversations|messages=%s on both databases. Upload bytes match.\n' \
  "$(date -u +%F)" "$restored_counts"
