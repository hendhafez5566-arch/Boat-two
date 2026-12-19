#!/usr/bin/env bash
set -euo pipefail

: "${BACKUP_ALERT_URL:?Set the HTTPS backup alert webhook URL}"
case "${1:-}" in
  boat-backup|boat-backup-freshness) ;;
  *) echo 'Unknown backup unit' >&2; exit 2 ;;
esac
[[ "$BACKUP_ALERT_URL" == https://* ]] || { echo 'Backup alert URL must use HTTPS' >&2; exit 2; }
# Escape curl-config metacharacters and keep the endpoint out of process arguments.
[[ "$BACKUP_ALERT_URL" != *$'\n'* && "$BACKUP_ALERT_URL" != *$'\r'* && "$BACKUP_ALERT_URL" != *'"'* && "$BACKUP_ALERT_URL" != *'\'* ]] || exit 2
printf 'url = "%s"\n' "$BACKUP_ALERT_URL" |
  curl --config - --proto '=https' --fail --silent --show-error --max-time 15 --retry 2 \
    --output /dev/null --data-urlencode "unit=$1.service"
