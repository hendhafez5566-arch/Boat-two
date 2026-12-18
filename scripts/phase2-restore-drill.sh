#!/usr/bin/env bash
set -euo pipefail
umask 077

export BACKUP_DATABASE_URL=postgres://backup_user:ci-only-backup-password@127.0.0.1:5432/chatbot
export LIVE_DATABASE_NAME=chatbot
export RESTORE_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/phase2_restore_drill
live=postgres://postgres:postgres@127.0.0.1:5432/chatbot

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export UPLOAD_DIR="$scratch/uploads"
export BACKUP_DIR="$scratch/backups"
export BACKUP_AGE_IDENTITY_FILE="$scratch/identity"
export RESTORE_UPLOAD_DIR="$scratch/restored-uploads"
mkdir "$UPLOAD_DIR" "$BACKUP_DIR"

psql "$live" -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE backup_user LOGIN BYPASSRLS PASSWORD 'ci-only-backup-password';
GRANT CONNECT ON DATABASE chatbot TO backup_user;
GRANT USAGE ON SCHEMA public TO backup_user;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO backup_user;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO backup_user;
CREATE DATABASE phase2_restore_drill TEMPLATE template0;
SQL

printf 'Synthetic attachment: مرحبا\n' > "$UPLOAD_DIR/proof.txt"
age-keygen -o "$BACKUP_AGE_IDENTITY_FILE"
BACKUP_AGE_RECIPIENT=$(age-keygen -y "$BACKUP_AGE_IDENTITY_FILE")
export BACKUP_AGE_RECIPIENT
mkdir "$scratch/invalid"
if BACKUP_DIR="$scratch/invalid" BACKUP_DATABASE_URL=postgres://invalid@127.0.0.1:1/invalid scripts/backup.sh; then
  echo 'Invalid source unexpectedly succeeded' >&2
  exit 1
fi
test -z "$(find "$scratch/invalid" -mindepth 1 -type d -print -quit)"

scripts/backup.sh
snapshot=$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f')
test -s "$BACKUP_DIR/$snapshot/db-$snapshot.dump.age"
test -s "$BACKUP_DIR/$snapshot/uploads-$snapshot.tar.gz.age"

if RESTORE_DATABASE_URL="$live" scripts/restore.sh "$snapshot"; then
  echo 'Restore unexpectedly accepted the live database name' >&2
  exit 1
fi
scripts/restore.sh "$snapshot"
cmp "$UPLOAD_DIR/proof.txt" "$RESTORE_UPLOAD_DIR/proof.txt"
counts='SELECT (SELECT count(*) FROM tenants), (SELECT count(*) FROM conversations), (SELECT count(*) FROM messages)'
source_counts=$(psql "$live" -XAt -v ON_ERROR_STOP=1 -c "$counts")
restored_counts=$(psql "$RESTORE_DATABASE_URL" -XAt -v ON_ERROR_STOP=1 -c "$counts")
test "$source_counts" = "$restored_counts"
test "$restored_counts" = '2|1|1'
printf 'Restore drill %s UTC. tenants|conversations|messages=%s on both databases. Upload bytes match.\n' \
  "$(date -u +%F)" "$restored_counts"
