#!/usr/bin/env bash
set -euo pipefail

: "${BACKUP_DIR:?Set the private off-host storage path}"
test -d "$BACKUP_DIR"
now=$(date +%s)
for folder in "$BACKUP_DIR"/*; do
  stamp=${folder##*/}
  [[ "$stamp" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}$ && -d "$folder" ]] || continue
  [[ -s "$folder/db-$stamp.dump.age" && -s "$folder/uploads-$stamp.tar.gz.age" ]] || continue
  age_seconds=$((now - $(stat -c '%Y' -- "$folder")))
  if (( age_seconds >= 0 && age_seconds < 86400 )); then
    echo "Complete backup $stamp is less than 24 hours old"
    exit 0
  fi
done

echo "No complete encrypted Bot Two backup published in the last 24 hours" >&2
exit 1
