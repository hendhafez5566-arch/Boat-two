#!/usr/bin/env bash
set -euo pipefail
pnpm exec tsc -p tsconfig.json
pnpm exec tsc -p tsconfig.json --watch --preserveWatchOutput &
compiler=$!
node --watch --env-file-if-exists=../../.env dist/main.js &
server=$!
trap 'kill "$compiler" "$server" 2>/dev/null || true; wait "$compiler" "$server" 2>/dev/null || true' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
wait -n "$compiler" "$server"
