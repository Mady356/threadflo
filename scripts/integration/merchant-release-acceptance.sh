#!/usr/bin/env bash
# Exercise the combined release on a disposable local Auth, PostgREST, Storage and Mailpit stack.
set -euo pipefail
umask 077
results=${1:?Supply an evidence directory}
mkdir -p "$results"
results=$(cd "$results" && pwd)
stack="$results/merchant-supabase"
status="$results/local-status.private.json"
if [[ -e "$stack" ]]; then
  echo "Use a fresh evidence directory so the test never replaces an existing stack." >&2
  exit 1
fi

node - <<'NODE'
const { createServer } = require("node:net");
const probe = createServer();
probe.on("error", () => {
  console.error("The dedicated merchant app port 3273 is already in use.");
  process.exitCode = 1;
});
probe.listen(3273, "127.0.0.1", () => probe.close());
NODE

if [[ -n $(docker ps -a --filter label=com.supabase.cli.project=threadflo-merchant-closure --format '{{.Names}}') ]]; then
  echo "The dedicated merchant acceptance stack is already in use." >&2
  exit 1
fi

mkdir -p "$stack/supabase/migrations"
python3 - "$stack/supabase/config.toml" <<'PY'
from pathlib import Path
import re
import sys
config = Path("supabase/config.toml").read_text()
config = re.sub(r'^project_id = .+$', 'project_id = "threadflo-merchant-closure"', config, flags=re.M)
config = config.replace('5542', '5607').replace('[local_smtp]', '[inbucket]')
sections = [
    section for section in re.split(r'(?=^\[[\w.]+\])', config, flags=re.M)
    if section.partition('\n')[0] != '[experimental.pgdelta]'
]
overrides = {
    '[db]': {'shadow_port': '56070'},
    '[auth]': {'site_url': '"http://127.0.0.1:3273"', 'additional_redirect_urls': '["http://127.0.0.1:3273/**"]'},
    '[auth.email]': {'enable_confirmations': 'true'},
    '[auth.sms]': {'enable_confirmations': 'true'},
    '[auth.sms.twilio]': {
        'enabled': 'true',
        'account_sid': '"AC00000000000000000000000000000000"',
        'message_service_sid': '"MG00000000000000000000000000000000"',
    },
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
Path(sys.argv[1]).write_text(''.join(sections) + '\n[auth.sms.test_otp]\n12025550104 = "620104"\n')
PY

cp supabase/migrations/*.sql "$stack/supabase/migrations/"
export SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN=local-fixture-only
export LOCAL_STAFF_TEST_PHONE=12025550104
export LOCAL_STAFF_TEST_OTP=620104
cli() { (cd "$stack" && npx --yes supabase@2.72.7 "$@"); }
cleanup() {
  if [[ -n ${app_pid:-} ]]; then
    kill "$app_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
  fi
  if [[ ${THREADFLO_KEEP_MERCHANT_TEST_STACK:-0} != 1 ]]; then cli stop --no-backup >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

if ! cli start --exclude realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor > "$results/stack-start.private.log" 2>&1; then
  echo "Disposable Supabase startup failed. See stack-start.private.log in the evidence directory." >&2
  exit 1
fi
cli status -o json > "$status" 2>"$results/stack-status.private.log"
node - "$status" <<'NODE'
const assert = require('node:assert/strict');
const local = require(process.argv[2]);
assert.equal(new URL(local.API_URL).host, '127.0.0.1:56071');
assert.equal(new URL(local.DB_URL).host, '127.0.0.1:56072');
assert.equal(new URL(local.MAILPIT_URL || local.INBUCKET_URL).host, '127.0.0.1:56074');
NODE
authenticated_next=(env -i PATH="$PATH" NODE_ENV=production NODE_OPTIONS=--max-old-space-size=4096
  NEXT_TELEMETRY_DISABLED=1 RESEARCH_LIVE_MODE=disabled BRIDGE_TALLY_RESEARCH_ENABLED=0
  NEXT_PUBLIC_THREADFLO_APP_URL=http://127.0.0.1:3273 NEXT_PUBLIC_THREADFLO_BRIDGE_URL=http://127.0.0.1:3273
  node scripts/integration/real-auth-server.mjs 3273 "$status")
if ! "${authenticated_next[@]}" build > "$results/application-build.private.log" 2>&1; then
  echo "Candidate build failed. See application-build.private.log in the evidence directory." >&2
  exit 1
fi
"${authenticated_next[@]}" start > "$results/application.private.log" 2>&1 &
app_pid=$!
curl --retry 30 --retry-connrefused --retry-delay 2 -fsS http://127.0.0.1:3273/login -o /dev/null
kill -0 "$app_pid"

THREADFLO_MERCHANT_ACCEPTANCE_ORIGIN=http://127.0.0.1:3273 \
  node --import tsx scripts/integration/merchant-csv-acceptance.cjs "$status" "$results/merchant"
V3_AUTHENTICATED_BASE=http://127.0.0.1:3273 \
  node scripts/integration/v3-item-directory.cjs "$status" "$results/scanner" scan
