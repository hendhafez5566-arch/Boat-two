#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${BACKUP_DATABASE_URL:?Set the dedicated backup database URL}"
: "${BACKUP_DIR:?Set the private off-host storage path}"
: "${BACKUP_AGE_RECIPIENT:?Set the age public recipient}"
: "${UPLOAD_DIR:?Set the attachment directory}"

test -d "$BACKUP_DIR"
test -d "$UPLOAD_DIR"
exec 9>"$BACKUP_DIR/.backup.lock"
flock -n 9

stamp=$(date -u +%Y-%m-%d-%H%M)
destination="$BACKUP_DIR/$stamp"
if [[ -e "$destination" ]]; then
  echo "Backup already exists for $stamp (UTC)" >&2
  exit 1
fi

stage=$(mktemp -d "$BACKUP_DIR/.stage.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
# Add a disposable recipient to validate the encrypted dump without the recovery key.
validation_identity=$(age-keygen 2>/dev/null)
validation_recipient=$(printf '%s\n' "$validation_identity" | age-keygen -y)
pg_dump --no-password --format=custom --dbname="$BACKUP_DATABASE_URL" |
  age --recipient "$BACKUP_AGE_RECIPIENT" --recipient "$validation_recipient" --output "$stage/db-$stamp.dump.age"
tar -czf - -C "$UPLOAD_DIR" . |
  age --recipient "$BACKUP_AGE_RECIPIENT" --output "$stage/uploads-$stamp.tar.gz.age"

if ! printf '%s\n' "$validation_identity" |
  age --decrypt --identity - "$stage/db-$stamp.dump.age" |
  (pg_restore --list && cat >/dev/null) |
  awk '
    $4 == "TABLE" && $5 == "public" { tables++ }
    $4 == "TABLE" && $5 == "DATA" && $6 == "public" && $7 == "tenants" { tenants = 1 }
    END {
      printf "Database backup validation: %d public tables, tenants data present: %s\n",
        tables, tenants ? "yes" : "no"
      if (tables < 20 || !tenants) exit 1
    }
  '; then
  echo "Database backup validation failed. Snapshot $stamp was not published." >&2
  exit 1
fi
unset validation_identity

touch -- "$stage"
mv -T -- "$stage" "$destination"
trap - EXIT

# Preserve the most recent snapshot of each of 14 UTC dates and 4 ISO weeks.
declare -A daily=() weekly=()
mapfile -t snapshots < <(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | LC_ALL=C sort -r)
for snapshot in "${snapshots[@]}"; do
  [[ "$snapshot" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}$ ]] || continue
  folder="$BACKUP_DIR/$snapshot"
  [[ -f "$folder/db-$snapshot.dump.age" && -f "$folder/uploads-$snapshot.tar.gz.age" ]] || continue
  day=${snapshot:0:10}
  week=$(date -u -d "$day" +%G-%V)
  keep=0
  if (( ${#daily[@]} < 14 )) && [[ ! -v "daily[$day]" ]]; then
    daily[$day]=1
    keep=1
  fi
  if (( ${#weekly[@]} < 4 )) && [[ ! -v "weekly[$week]" ]]; then
    weekly[$week]=1
    keep=1
  fi
  if (( ! keep )) && [[ "$snapshot" != "$stamp" ]]; then
    rm -- "$folder/db-$snapshot.dump.age" "$folder/uploads-$snapshot.tar.gz.age"
    if ! rmdir -- "$folder"; then
      echo "Extra files retained in $folder" >&2
    fi
  fi
done

echo "Encrypted database and uploads backup completed for $stamp (UTC)"
