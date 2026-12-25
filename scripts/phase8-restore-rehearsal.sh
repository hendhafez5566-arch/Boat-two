#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 1 || ! "$1" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}$ ]]; then
  echo 'Usage: phase8-restore-rehearsal.sh YYYY-MM-DD-HHMM' >&2
  exit 2
fi
for key in BACKUP_DIR BACKUP_AGE_IDENTITY_FILE RESTORE_DATABASE_URL LIVE_DATABASE_NAME LIVE_CLUSTER_SYSTEM_ID \
  RESTORE_UPLOAD_DIR REHEARSAL_API_IMAGE REHEARSAL_NETWORK REHEARSAL_NETWORK_ADMIN_URL REHEARSAL_API_DATABASE_URL; do
  [[ -n "${!key:-}" ]] || { printf 'Required: %s\n' "$key" >&2; exit 2; }
done

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
snapshot=$1
stamp=$(date -u -d "${snapshot:0:10} ${snapshot:11:2}:${snapshot:13:2}" +%s)
now=$(date -u +%s)
(( stamp <= now )) || { echo 'Snapshot timestamp is in the future' >&2; exit 1; }
started=$SECONDS
psql_target=(psql "$RESTORE_DATABASE_URL" -XAtw -v ON_ERROR_STOP=1)
identity=$("${psql_target[@]}" -F '|' -c 'SELECT current_database(), system_identifier FROM pg_control_system()')
IFS='|' read -r database cluster <<< "$identity"
if [[ -z "$cluster" || "$database" == "$LIVE_DATABASE_NAME" || "$cluster" == "$LIVE_CLUSTER_SYSTEM_ID" ]]; then
  echo 'Refusing restore to the live database name or cluster' >&2
  exit 1
fi
[[ $(docker network inspect -f '{{.Internal}}' "$REHEARSAL_NETWORK") == true ]] || {
  echo 'The rehearsal API requires a Docker internal network' >&2; exit 1;
}
[[ "$REHEARSAL_API_IMAGE" =~ (:[^/:@]+|@sha256:[a-f0-9]{64})$ && "$REHEARSAL_API_IMAGE" != *:latest ]] || {
  echo 'Use a current API image with an explicit tag or digest' >&2; exit 1;
}
docker image inspect "$REHEARSAL_API_IMAGE" >/dev/null
# Compare the API network's database to the operator target. Only the probe
# receives this administrative credential. The API receives its app_user URL.
export REHEARSAL_NETWORK_ADMIN_URL REHEARSAL_API_DATABASE_URL
network_identity=$(docker run --rm --pull never --network "$REHEARSAL_NETWORK" \
  -e REHEARSAL_NETWORK_ADMIN_URL -e REHEARSAL_API_DATABASE_URL --entrypoint node "$REHEARSAL_API_IMAGE" -e '
  const { Client } = require("pg");
  const admin = new URL(process.env.REHEARSAL_NETWORK_ADMIN_URL);
  const app = new URL(process.env.REHEARSAL_API_DATABASE_URL);
  if (admin.host !== app.host || admin.pathname !== app.pathname || app.username !== "app_user") {
    throw new Error("API and administrative probe must target the same isolated database");
  }
  const client = new Client({connectionString: admin.href, connectionTimeoutMillis: 5000});
  (async () => {
    await client.connect();
    try {
      const { rows: [row] } = await client.query("SELECT current_database(), system_identifier FROM pg_control_system()");
      console.log(row.current_database + "|" + row.system_identifier);
    } finally { await client.end(); }
  })().catch(error => { console.error(error.message); process.exitCode = 1; });')
[[ "$identity" == "$network_identity" ]] || { echo 'Docker database identity differs from the restore target' >&2; exit 1; }

container=
cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null || true; fi
}
trap cleanup EXIT

"${psql_target[@]}" -v restore_placeholder=1 -f - < "$root/deploy/sql/create-metrics-role.sql" >/dev/null
"$root/scripts/restore.sh" "$snapshot"
DATABASE_ADMIN_URL="$REHEARSAL_NETWORK_ADMIN_URL" docker run --rm --pull never --network "$REHEARSAL_NETWORK" \
  -e DATABASE_ADMIN_URL --entrypoint node "$REHEARSAL_API_IMAGE" dist/database/migrate.js

uploads=$(realpath "$RESTORE_UPLOAD_DIR")
export DATABASE_URL=$REHEARSAL_API_DATABASE_URL
export NODE_ENV=test UPLOAD_DIR=/app/uploads
export JWT_SECRET=$(openssl rand -hex 32) WIDGET_TOKEN_SECRET=$(openssl rand -hex 32)
# An ephemeral encryption key deliberately cannot decrypt production credentials.
export ENCRYPTION_KEY=$(openssl rand -hex 32)
container=$(docker run -d --rm --pull never --network "$REHEARSAL_NETWORK" \
  --user "$(id -u):$(id -g)" --mount "type=bind,src=$uploads,dst=/app/uploads" \
  -e RESTORE_REHEARSAL=1 -e DATABASE_URL -e NODE_ENV -e UPLOAD_DIR -e JWT_SECRET -e WIDGET_TOKEN_SECRET -e ENCRYPTION_KEY \
  -e REDIS_URL= -e METRICS_DATABASE_URL= -e OPS_TOKEN= \
  -e ANTHROPIC_API_KEY= -e EMBEDDING_API_KEY= -e OPENAI_API_KEY= \
  -e STRIPE_SECRET_KEY= -e STRIPE_WEBHOOK_SECRET= -e META_APP_SECRET= -e META_VERIFY_TOKEN= \
  "$REHEARSAL_API_IMAGE")

ready=
while (( SECONDS - started < 3600 )); do
  if ready=$(docker exec "$container" node -e '
    fetch("http://127.0.0.1:4000/health/ready", { signal: AbortSignal.timeout(2500) })
      .then(async res => { if (!res.ok) throw Error(await res.text()); console.log(await res.text()); })
      .catch(error => { console.error(error.message); process.exitCode = 1; })' 2>/dev/null); then
    break
  fi
  [[ $(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null) == true ]] || break
  sleep 2
done
elapsed=$(( SECONDS - started ))
stats=$("${psql_target[@]}" -F '|' -c '
  SELECT pg_database_size(current_database()),
    (SELECT count(*) FROM tenants), (SELECT count(*) FROM conversations),
    (SELECT count(*) FROM messages), (SELECT count(*) FROM users), (SELECT count(*) FROM audit_events)')
IFS='|' read -r db_bytes tenants conversations messages users audit_events <<< "$stats"
upload_bytes=$(du -sb "$uploads" | cut -f1)
samples=()
while IFS= read -r -d '' path; do
  digest=$(sha256sum < "$path")
  samples+=("${digest%% *}")
done < <(find "$uploads" -type f -print0 | LC_ALL=C sort -z | head -z -n 3)
actual=$(printf '%s\n' "tenants=$tenants" "conversations=$conversations" "messages=$messages" \
  "users=$users" "audit_events=$audit_events" "${samples[@]}")
comparison='No source baseline supplied; counts and digests are observed values.'
different=false
if [[ -n "${REHEARSAL_BASELINE_FILE:-}" ]]; then
  if [[ $(cat "$REHEARSAL_BASELINE_FILE") == "$actual" ]]; then
    comparison='Counts and attachment samples match the source baseline.'
  else
    comparison='Counts or attachment samples differ from the source baseline. Compare the restricted baseline against the observations below.'
    different=true
  fi
fi
age=$(( now - stamp ))
result=PASS
if [[ -z "$ready" ]] || (( elapsed >= 3600 || age > 86400 )) || [[ "$different" == true ]]; then result=FAIL; fi
report="$root/docs/restore-drills/$(date -u +%F).md"
mkdir -p "$(dirname "$report")"
{
  printf '# Restore rehearsal\n\nResult: %s\n\n' "$result"
  printf -- '- Snapshot: %s UTC (%s)\n- Snapshot age: %s seconds\n' "$snapshot" "$(date -u -d "@$stamp" -Is)" "$age"
  printf -- '- Restored database size: %s bytes\n- Upload volume size: %s bytes\n' "$db_bytes" "$upload_bytes"
  printf -- '- Time from validation through readiness probe: %s seconds\n- Readiness: %s\n' "$elapsed" "${ready:-unavailable}"
  printf -- '- RPO: 24 hours\n- RTO: 60 minutes\n- Point-in-time recovery: out of scope\n\n'
  printf '## Observations\n\n```text\n%s\n```\n\n' "$actual"
  if (( ${#samples[@]} < 3 )); then printf 'Only %s attachment files were available to sample.\n\n' "${#samples[@]}"; fi
  printf '## Differences\n\n%s\n' "$comparison"
  if [[ "$different" == true ]]; then
    printf '\n```diff\n'
    diff -U 1 --label expected --label observed "$REHEARSAL_BASELINE_FILE" <(printf '%s\n' "$actual") || [[ $? == 1 ]]
    printf '```\n'
  fi
} > "$report"
printf '%s %s\n' "$result" "$report"
[[ "$result" == PASS ]]
