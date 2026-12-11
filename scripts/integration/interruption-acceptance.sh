#!/usr/bin/env bash
# Interruption safety on a disposable local Auth, PostgREST, Storage and Mailpit stack.
# Usage: bash scripts/integration/interruption-acceptance.sh <fresh-evidence-directory>
# THREADFLO_KEEP_INTERRUPTION_STACK=1 leaves the stack running for inspection.
# THREADFLO_INTERRUPTION_ONLY="sale,production scan" runs only cases with those prefixes.
# THREADFLO_INTERRUPTION_HOLD=1 keeps the stack and app up after the run for local iteration.
# Where public.ecr.aws image layers are blocked, SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io pulls the same images.
set -euo pipefail
umask 077
results=${1:?Supply an evidence directory}
mkdir -p "$results"
results=$(cd "$results" && pwd)
stack="$results/interruption-supabase"
status="$results/local-status.private.json"
port=3283
if [[ -e "$stack" ]]; then
  echo "Use a fresh evidence directory so the test never replaces an existing stack." >&2
  exit 1
fi
if [[ -n $(docker ps -a --filter label=com.supabase.cli.project=threadflo-interruption --format '{{.Names}}') ]]; then
  echo "The dedicated interruption stack is already in use." >&2
  exit 1
fi
mkdir -p "$stack/supabase/migrations"
python3 - "$stack/supabase/config.toml" <<'PY'
from pathlib import Path
import re
import sys
config = Path("supabase/config.toml").read_text()
config = re.sub(r'^project_id = .+$', 'project_id = "threadflo-interruption"', config, flags=re.M)
config = config.replace('5542', '5627').replace('[local_smtp]', '[inbucket]')
sections = [s for s in re.split(r'(?=^\[[\w.]+\])', config, flags=re.M) if s.partition('\n')[0] != '[experimental.pgdelta]']
overrides = {
    '[db]': {'shadow_port': '56270'},
    '[auth]': {'site_url': '"http://127.0.0.1:3283"', 'additional_redirect_urls': '["http://127.0.0.1:3283/**"]'},
    '[auth.email]': {'enable_confirmations': 'true'},
}
for index, section in enumerate(sections):
    header = section.partition('\n')[0]
    if header in ('[auth.email]', '[auth.sms]'):
        section = re.sub(r'^enabled = .+?\n', 'enable_signup = true\n', section, flags=re.M)
    if header == '[db]':
        section = re.sub(r'^orioledb_version = .+?\n', '', section, flags=re.M)
    for key, value in overrides.get(header, {}).items():
        section, count = re.subn(r'^' + key + r' = .+$', f'{key} = {value}', section, flags=re.M)
        assert count == 1, (header, key)
    sections[index] = section
Path(sys.argv[1]).write_text(''.join(sections))
PY
cp supabase/migrations/*.sql "$stack/supabase/migrations/"
cli() { (cd "$stack" && npx --yes supabase@2.72.7 "$@"); }
cleanup() {
  if [[ -n ${app_pid:-} ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" 2>/dev/null || true; fi
  if [[ ${THREADFLO_KEEP_INTERRUPTION_STACK:-0} != 1 ]]; then cli stop --no-backup >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT
if ! cli start --exclude realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor > "$results/stack-start.private.log" 2>&1; then
  echo "Disposable Supabase startup failed. See stack-start.private.log." >&2
  exit 1
fi
cli status -o json > "$status" 2>"$results/stack-status.private.log"
node - "$status" <<'NODE'
const assert = require('node:assert/strict');
const local = require(process.argv[2]);
for (const url of [local.API_URL, local.DB_URL, local.MAILPIT_URL || local.INBUCKET_URL]) assert.equal(new URL(url).hostname, '127.0.0.1');
NODE
next=(env -i PATH="$PATH" NODE_ENV=production NODE_OPTIONS=--max-old-space-size=4096
  NEXT_TELEMETRY_DISABLED=1 RESEARCH_LIVE_MODE=disabled BRIDGE_TALLY_RESEARCH_ENABLED=0
  NEXT_PUBLIC_THREADFLO_APP_URL=http://127.0.0.1:$port NEXT_PUBLIC_THREADFLO_BRIDGE_URL=http://127.0.0.1:$port
  node scripts/integration/real-auth-server.mjs $port "$status")
if [[ ${THREADFLO_INTERRUPTION_SKIP_BUILD:-0} != 1 ]]; then
  if ! "${next[@]}" build > "$results/application-build.private.log" 2>&1; then
    echo "Candidate build failed. See application-build.private.log." >&2
    exit 1
  fi
fi
"${next[@]}" start > "$results/application.private.log" 2>&1 &
app_pid=$!
curl --retry 30 --retry-connrefused --retry-delay 2 -fsS http://127.0.0.1:$port/login -o /dev/null
kill -0 "$app_pid"
THREADFLO_CANDIDATE_SHA=$(git rev-parse HEAD) THREADFLO_INTERRUPTION_ORIGIN=http://127.0.0.1:$port \
  node --import tsx scripts/integration/interruption-safety.cjs "$status" "$results/interruption" || status_code=$?
if [[ ${THREADFLO_INTERRUPTION_HOLD:-0} == 1 ]]; then
  echo "Holding stack and app on 127.0.0.1:$port. Stop with Ctrl-C."
  wait "$app_pid"
fi
exit ${status_code:-0}
