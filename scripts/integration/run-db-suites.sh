#!/bin/bash
# Run database-backed suites, each on a fresh disposable loopback database with the exact name its guard requires.
# Usage: scripts/integration/run-db-suites.sh <out-dir> [suite-filter]   (PG on 127.0.0.1:${PGPORT:-55497}, user postgres)
set -u; out=$1; only=${2:-}; mkdir -p "$out"; export LC_ALL=en_US.UTF-8
PGB=/opt/homebrew/opt/postgresql@17/bin; PORT=${PGPORT:-55497}; P="-h 127.0.0.1 -p $PORT -U postgres"; status=0
url() { echo "postgresql://postgres@127.0.0.1:$PORT/$1"; }
fresh() { # fresh <name> <chain|empty>
  $PGB/dropdb $P --force --if-exists "$1" >/dev/null
  if [ "$2" = chain ]; then
    local tmp=threadflo_production_isolated_tmpchain; $PGB/dropdb $P --force --if-exists $tmp >/dev/null; $PGB/createdb $P $tmp
    THREADFLO_PRODUCTION_TEST_DATABASE_URL=$(url $tmp) node --import tsx scripts/production-canonical-schema-fixture.ts > /dev/null || return 1
    [ "$1" = "$tmp" ] || $PGB/psql $P -qc "alter database $tmp rename to $1"
  else $PGB/createdb $P "$1"; fi
}
# suite | database | schema | env assignments ({} = database URL) | optional seed script (run with the same env)
while IFS='|' read -r suite db schema envs seed; do
  [ -z "$suite" ] && continue; [ -n "$only" ] && [[ "$suite" != *"$only"* ]] && continue
  fresh "$db" "$schema" || { echo "$suite SETUP FAILED"; status=1; continue; }
  if [[ "$seed" == npm:* ]]; then env ${envs//\{\}/$(url $db)} npm run -s "${seed#npm:}" > /dev/null 2>&1 || { echo "$suite SEED FAILED"; status=1; continue; }
  elif [ -n "$seed" ]; then env ${envs//\{\}/$(url $db)} node --import tsx "$seed" > /dev/null || { echo "$suite SEED FAILED"; status=1; continue; }; fi
  name=$(printf '%s' "$suite" | tr -c 'A-Za-z0-9._-' '_')
  if [[ "$suite" == node:* ]]; then env ${envs//\{\}/$(url $db)} node --import tsx "${suite#node:}" > "$out/$name.log" 2>&1; code=$?
  else env ${envs//\{\}/$(url $db)} npm run -s "$suite" > "$out/$name.log" 2>&1; code=$?; fi; [ $code -ne 0 ] && status=1
  echo "$suite exit $code ($db, $schema) -> $out/$name.log"
done <<'SPECS'
test:more:schema|threadflo_intelligence_redesign_test|chain|THREADFLO_MORE_TEST_DATABASE_URL={}
test:more:catalogue|threadflo_passport_test_more_parity|chain|THREADFLO_PASSPORT_TEST_DATABASE_URL={}
test:retail:concurrency|threadflo_retail_fixture_combined|empty|THREADFLO_RETAIL_TEST_DATABASE_URL={}
test:production|threadflo_production_isolated_ws_combined|chain|THREADFLO_PRODUCTION_TEST_DATABASE_URL={} THREADFLO_PRODUCTION_TEST_TOKEN=combined-local-token
test:production:workers|threadflo_production_isolated_workers_combined|chain|THREADFLO_PRODUCTION_TEST_DATABASE_URL={} THREADFLO_PRODUCTION_TEST_TOKEN=combined-local-token|npm:test:production
test:sales:catalogue|threadflo_sales_20261001|chain|THREADFLO_SALES_TEST_DATABASE_URL={} THREADFLO_SALES_TEST_TOKEN=combined-local-token
test:intelligence:explore|threadflo_intelligence_20261001|chain|THREADFLO_INTELLIGENCE_TEST_DATABASE_URL={} THREADFLO_PRODUCTION_TEST_DATABASE_URL={} INTELLIGENCE_TEST_PROVIDER=deterministic
test:intelligence:v4:db|threadflo_intelligence_20261001|chain|THREADFLO_INTELLIGENCE_TEST_DATABASE_URL={} THREADFLO_PRODUCTION_TEST_DATABASE_URL={} INTELLIGENCE_TEST_PROVIDER=deterministic
test:zoho:db|threadflo_zoho_isolated_combined|chain|THREADFLO_ZOHO_TEST_DATABASE_URL={}
node:scripts/purchase-consolidated-concurrency-tests.ts|threadflo_purchase_isolated_20261120|empty|THREADFLO_PURCHASE_TEST_DATABASE_URL={}
node:scripts/purchase-atomic-return-tests.ts|threadflo_purchase_atomic_return_20261125|empty|THREADFLO_PURCHASE_ATOMIC_TEST_DATABASE_URL={}
node:scripts/purchase-financial-concurrency-tests.ts|threadflo_purchase_finance_isolated_20261120|empty|THREADFLO_PURCHASE_FINANCE_TEST_DATABASE_URL={}
node:scripts/purchase-design-identity-concurrency-tests.ts|threadflo_purchase_identity_isolated_20261120|empty|THREADFLO_PURCHASE_IDENTITY_TEST_DATABASE_URL={}
node:scripts/purchase-supplier-concurrency-tests.ts|threadflo_purchase_supplier_isolated_20261124|empty|THREADFLO_PURCHASE_SUPPLIER_TEST_DATABASE_URL={}
SPECS
exit $status
