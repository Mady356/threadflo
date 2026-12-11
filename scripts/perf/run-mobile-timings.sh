#!/usr/bin/env bash
# Run the three merchant journeys against an existing production build on a loopback
# Supabase stack, under ordinary and constrained network, cold and repeat.
# Usage: scripts/perf/run-mobile-timings.sh <supabase-status.json> <output-dir> <label> [port]
# Build first: node scripts/integration/real-auth-server.mjs <port> <status> build
set -euo pipefail
status="$1" out="$2" label="$3" port="${4:-3291}"
mkdir -p "$out"
THREADFLO_PERF=1 setsid node scripts/integration/real-auth-server.mjs "$port" "$status" start > "$out/$label-app.log" 2>&1 &
app_pid=$!
trap 'kill -- "-$app_pid" 2>/dev/null || true' EXIT
curl --retry 30 --retry-connrefused --retry-delay 1 -fsS "http://127.0.0.1:$port/login" -o /dev/null
for network in ordinary constrained; do
  PERF_BASE="http://127.0.0.1:$port" PERF_NETWORK="$network" \
    node scripts/perf/mobile-shopkeeper-timings.cjs "$status" "$out" "$label-$network"
done
