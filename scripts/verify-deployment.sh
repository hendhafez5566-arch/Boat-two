#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 ]]; then
  echo 'Usage: verify-deployment.sh BASE_API_URL BASE_APP_URL' >&2
  exit 2
fi

api=${1%/}
app=${2%/}
check='operator configuration'
trap 'printf "FAIL %s\n" "$check" >&2' ERR
for variable in META_VERIFY_TOKEN EXPECTED_COMMIT EXPECTED_MIGRATION OPS_TOKEN; do
  if [[ -z "${!variable:-}" ]]; then
    printf 'FAIL operator configuration: %s is required\n' "$variable" >&2
    exit 2
  fi
done
[[ $EXPECTED_COMMIT =~ ^[0-9a-f]{40}$ ]]
request=(curl --silent --show-error --max-time 10)
if [[ -n "${VERIFY_SOURCE_IP:-}" ]]; then request+=(--interface "$VERIFY_SOURCE_IP"); fi

check='API liveness'
"${request[@]}" --fail "$api/health/live" | jq -e '.status == "ok"' >/dev/null
printf 'PASS %s\n' "$check"

check='API readiness and release identity'
ready=$("${request[@]}" --fail "$api/health/ready")
jq -e --arg expected "${EXPECTED_MIGRATION:-}" --arg commit "${EXPECTED_COMMIT:-}" '
  .status == "ok" and .db == "up" and
  (.migration | type == "string" and endswith(".sql")) and
  .migration == $expected and .commit == $commit
' <<< "$ready" >/dev/null
jq -r '"PASS API readiness migration=\(.migration) commit=\(.commit) image=\(.imageTag) redis=\(.redis)"' <<< "$ready"

check='web login HTTP 200'
[[ $("${request[@]}" --output /dev/null --write-out '%{http_code}' "$app/login") == 200 ]]
printf 'PASS %s\n' "$check"

check='public active plans'
"${request[@]}" --fail "$api/plans" | jq -e 'type == "array" and length > 0' >/dev/null
printf 'PASS %s\n' "$check"

check='private inbox HTTP 401'
[[ $("${request[@]}" --output /dev/null --write-out '%{http_code}' "$api/conversations") == 401 ]]
printf 'PASS %s\n' "$check"

check='Meta webhook verification'
challenge=boat-deployment-verification
reply=$(printf '%s' "$META_VERIFY_TOKEN" | "${request[@]}" --fail --get "$api/webhooks/whatsapp" \
  --data-urlencode 'hub.mode=subscribe' --data-urlencode 'hub.verify_token@-' \
  --data-urlencode "hub.challenge=$challenge")
[[ $reply == "$challenge" ]]
printf 'PASS %s\n' "$check"

check='operator metrics authorization and format'
body=$(mktemp)
trap 'rm -f "$body"' EXIT
response=$(printf 'X-Ops-Token: %s\n' "$OPS_TOKEN" | "${request[@]}" --header @- \
  --output "$body" --write-out '%{http_code} %{content_type}' "$api/metrics")
[[ $response == '200 text/plain'* ]]
grep -q '^boat_' "$body"
for group in webhooks messaging ai inventory; do
  check="operator metrics group $group is healthy"
  grep -qx "boat_metrics_group_up_$group 1" "$body"
done
check='operator metrics authorization and format'
[[ $("${request[@]}" --output /dev/null --write-out '%{http_code}' "$api/metrics") == 401 ]]
printf 'PASS %s\n' "$check"
