#!/bin/bash
# Local rehearsal on a production-SHAPED stand-in (not production data), following the production flow exactly:
#   stand-in (001–104 + #38's observed-production overlay + production's 16 history rows)
#   → capture both pinned query outputs from it (the "fresh baseline") → build-manifest (format 2)
#   → package must equal the package derived from the 2026-11-24 production analysis
#   → preflight → security phase → restore point (pg_dump) → forward phase INTERRUPTED at the backfill COMMIT
#   → recovery A: resume to completion; recovery B: restore point reproduces the exact pre-forward catalog
#   → post-checks. Loopback only.
# Usage: scripts/release/local-target-rehearsal.sh <pg-port> <out-dir> <nov24-catalog.json>
set -euo pipefail
PORT=$1; OUT=$2; NOV24=$3; mkdir -p "$OUT"; export LC_ALL=en_US.UTF-8
PGB=/opt/homebrew/opt/postgresql@17/bin; P="-h 127.0.0.1 -p $PORT -U postgres"
DB=reconciliation_target; URL=postgres://postgres@127.0.0.1:$PORT/$DB
REPLAY=threadflo_production_isolated_rehearsal_replay
$PGB/dropdb $P --force --if-exists $DB; $PGB/dropdb $P --force --if-exists reconciliation_restore
$PGB/psql $P postgres -qc "drop role if exists supabase_admin"  # created by the overlay; cluster-wide
$PGB/createdb $P $DB
node --input-type=module -e "
import pg from 'pg'; import {readFile,readdir} from 'node:fs/promises'; import {PLATFORM_SCAFFOLD} from './scripts/full-chain-schema.mjs';
const db=new pg.Client({connectionString:'$URL'}); await db.connect();
await db.query(PLATFORM_SCAFFOLD);
await db.query('create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key,statements text[],name text,created_by text,idempotency_key text unique,rollback text[])');
for (const f of (await readdir('supabase/migrations')).filter(f=>/^\d{3}_/.test(f)&&Number(f.slice(0,3))<=104).sort()) {
  let s=await readFile('supabase/migrations/'+f,'utf8'); if(f.startsWith('016_')) s=s.replace(/create extension if not exists vector with schema extensions;/,''); await db.query(s); }
await db.query(await readFile('docs/integration/evidence/migration-reconciliation-target-overlay.sql','utf8'));
const prod=JSON.parse(await readFile('$NOV24','utf8'));
for (const h of prod.history) await db.query('insert into supabase_migrations.schema_migrations(version,name,statements,created_by) values(\$1,\$2,\$3,\$4)',[h.version,h.name,['-- recorded on target as '+h.name],'dashboard']);
console.log('stand-in: 001-104 + overlay + '+prod.history.length+' history rows'); await db.end();" | tee "$OUT/01-stand-in.log"
# Fresh baseline = the two pinned queries, run on the target exactly as the operator would.
$PGB/psql $P $DB -At -f docs/security/production-closeout-readonly.sql > "$OUT/baseline-closeout.json"
$PGB/psql $P $DB -At -f docs/security/security-closeout-catalog.sql > "$OUT/baseline-catalog.json"
$PGB/dropdb $P --force --if-exists $REPLAY; $PGB/createdb $P $REPLAY
THREADFLO_PRODUCTION_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:$PORT/$REPLAY node --import tsx scripts/release/build-manifest.ts \
  --catalog="$OUT/baseline-catalog.json" --closeout="$OUT/baseline-closeout.json" --loopback-database=$DB --out="$OUT/manifest.json" \
  --exclude=007_auth_business_profiles.sql,017_accounting_outbox.sql,021_repair_product_knowledge.sql | tee "$OUT/02-manifest.log"
node -e "
const m=require('./$OUT/manifest.json'), h=require('./docs/release/historical/rollout-manifest-20261124-format1.json');
const a=m.entries.map(e=>e.file).join(), b=h.entries.map(e=>e.file).join();
if(a!==b) { console.error('package differs from the 2026-11-24 production-derived package'); process.exit(1); }
console.log('PASS package identical to the 2026-11-24 production-derived package:', m.entries.length, 'files');" | tee "$OUT/03-package-equality.log"
$PGB/psql $P $DB -At -f docs/release/preflight-readonly.sql > "$OUT/04-preflight.json"
node -e "const p=JSON.parse(require('fs').readFileSync('$OUT/04-preflight.json','utf8'));const bad=Object.entries(p).filter(([k,v])=>k.endsWith('_violations')&&v>0);if(bad.length){console.error(bad);process.exit(1)}console.log('PASS preflight clean')"
R="node --import tsx scripts/release/apply-release-package.ts --manifest=$OUT/manifest.json"
RELEASE_DATABASE_URL=$URL $R --phase=forward 2>&1 | tee "$OUT/05-forward-before-security.log" || true
RELEASE_DATABASE_URL=$URL $R --phase=security --execute | tee "$OUT/06-security.log"
# Restore point (PITR analog in production). With writes paused, restoring it loses nothing.
$PGB/pg_dump $P -Fc $DB -f "$OUT/.restore-point.dump"
BACKFILL=$(node -e "console.log(require('./$OUT/manifest.json').entries.find(e=>e.file.startsWith('20261123084953')).version)")
set +e; RELEASE_DATABASE_URL=$URL $R --phase=forward --execute --test-fault=before-commit:$BACKFILL > "$OUT/07-forward-interrupted.log" 2>&1; CODE=$?; set -e
echo "interrupted run exit code $CODE (3 = UNKNOWN)" | tee -a "$OUT/07-forward-interrupted.log"; test $CODE -eq 3
# Recovery B: restore point → exact pre-forward catalog.
$PGB/dropdb $P --force --if-exists reconciliation_restore; $PGB/createdb $P reconciliation_restore
$PGB/psql $P postgres -qc "alter database reconciliation_restore set search_path = \"\$user\", public, extensions"  # database settings travel with a platform restore, not with pg_dump
$PGB/pg_restore $P -d reconciliation_restore "$OUT/.restore-point.dump" 2> "$OUT/08-restore.stderr" || true
node --import tsx scripts/release/compare-catalog.ts postgres://postgres@127.0.0.1:$PORT/reconciliation_restore "$OUT/manifest.json" security | tee "$OUT/08-recovery-restore-point.log"
# Recovery A: resume reconciles the UNKNOWN commit and completes.
RELEASE_DATABASE_URL=$URL $R --phase=forward --execute | tee "$OUT/09-forward-resume.log"
RELEASE_DATABASE_URL=$URL $R --phase=forward | tee "$OUT/10-forward-rerun-noop.log"
$PGB/psql $P $DB -f scripts/integration/security-posture.sql > "$OUT/11-post-security-posture.txt"
$PGB/psql $P $DB -At -F '|' -c "select p.proname, (select string_agg(distinct m[1],',') from regexp_matches(p.prosrc,'(sales_visit_before_v2_[a-z]+)\(','g') m) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname='sales_visit_command' or p.proname like 'sales_visit_before_v2%') order by 1" > "$OUT/12-post-sales-wrapper-chain.txt"
rm -f "$OUT/.restore-point.dump"; $PGB/dropdb $P --force --if-exists reconciliation_restore; $PGB/dropdb $P --force --if-exists $REPLAY
echo "REHEARSAL OK"
