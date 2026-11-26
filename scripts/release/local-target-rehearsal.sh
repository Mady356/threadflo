#!/bin/bash
# Local rehearsal of the release package on a production-SHAPED stand-in (not a copy of production data):
# 001–104 → #38's reconstruction overlay (observed 2026-11-23/24 production deltas) → production's 16 history rows
# → apply-release-package (security, then forward) → post-checks. Loopback only.
# Usage: scripts/release/local-target-rehearsal.sh <pg-port> <out-dir>
set -euo pipefail
PORT=$1; OUT=$2; mkdir -p "$OUT"; export LC_ALL=en_US.UTF-8
PGB=/opt/homebrew/opt/postgresql@17/bin; P="-h 127.0.0.1 -p $PORT -U postgres"; DB=reconciliation_target
URL=postgres://postgres@127.0.0.1:$PORT/$DB
$PGB/dropdb $P --force --if-exists $DB; $PGB/createdb $P $DB
node --input-type=module -e "
import pg from 'pg'; import {readFile,readdir} from 'node:fs/promises'; import {PLATFORM_SCAFFOLD} from './scripts/full-chain-schema.mjs';
const db=new pg.Client({connectionString:'$URL'}); await db.connect();
await db.query(PLATFORM_SCAFFOLD);
await db.query('create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key,statements text[],name text,created_by text,idempotency_key text unique,rollback text[])');
for (const f of (await readdir('supabase/migrations')).filter(f=>/^\d{3}_/.test(f)&&Number(f.slice(0,3))<=104).sort()) {
  let s=await readFile('supabase/migrations/'+f,'utf8'); if(f.startsWith('016_')) s=s.replace(/create extension if not exists vector with schema extensions;/,''); await db.query(s); }
await db.query(await readFile('docs/integration/evidence/migration-reconciliation-target-overlay.sql','utf8'));
const prod=JSON.parse(await readFile(process.env.TARGET_CATALOG,'utf8'));
for (const h of prod.history) await db.query('insert into supabase_migrations.schema_migrations(version,name,statements) values(\$1,\$2,\$3)',[h.version,h.name,['(recorded on target; text not captured)']]);
console.log('stand-in ready: 001-104 + overlay + '+prod.history.length+' history rows'); await db.end();" | tee "$OUT/stand-in.log"
RELEASE_DATABASE_URL=$URL node --import tsx scripts/release/apply-release-package.ts --phase=security | tee "$OUT/security-dry-run.log"
RELEASE_DATABASE_URL=$URL node --import tsx scripts/release/apply-release-package.ts --phase=security --execute | tee "$OUT/security-apply.log"
RELEASE_DATABASE_URL=$URL node --import tsx scripts/release/apply-release-package.ts --phase=forward --execute | tee "$OUT/forward-apply.log"
RELEASE_DATABASE_URL=$URL node --import tsx scripts/release/apply-release-package.ts --phase=forward | tail -1 > "$OUT/forward-rerun-is-noop.log"
$PGB/psql $P $DB -f scripts/integration/security-posture.sql > "$OUT/post-security-posture.txt"
$PGB/psql $P $DB -At -c "select count(*) filter (where version ~ '^(10[5-9]|11[0-8]|2026)') as release_rows, count(*) as all_rows from supabase_migrations.schema_migrations" > "$OUT/post-history.txt"
$PGB/psql $P $DB -At -F '|' -c "select p.proname, (select string_agg(distinct m[1],',') from regexp_matches(p.prosrc,'(sales_visit_before_v2_[a-z]+)\(','g') m) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname='sales_visit_command' or p.proname like 'sales_visit_before_v2%') order by 1" > "$OUT/post-sales-wrapper-chain.txt"
echo "REHEARSAL OK"
