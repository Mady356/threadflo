/** Exact-image rehearsal for disposable PostgreSQL databases. See final-integrated-report.md. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { publicRows } from '../integration-migration-witness';
import { PLATFORM } from '../security-pg17-harness';
const output = process.argv[3];
assert(output, 'Provide a private output directory for the rehearsal result.');
const mode = process.argv[2];
assert(['fresh','upgrade'].includes(mode));
const fresh = mode === 'fresh';
const target = new URL(process.env.THREADFLO_FINAL_DATABASE_URL || '');
assert.equal(target.hostname, '127.0.0.1', 'Only a fresh disposable loopback database is allowed.');
assert.equal(target.username, 'postgres', 'Use the ordinary migration login.');
assert.equal(target.pathname, fresh ? '/threadflo_final_fresh' : '/threadflo_final_upgrade');
const db = new pg.Client({ connectionString: target.toString() });
db.on('error', error => console.error('Backend connection failed:', error.code || error.name));
type MigrationFile = { version: string; file: string; sha256: string };
const manifest = JSON.parse(await readFile('docs/release/pilot-rc-5f509e81/pending-migrations.json', 'utf8'));
const chain: MigrationFile[] = manifest.chain;
const pending: MigrationFile[] = manifest.pending;
const ledger = manifest.expectedLedgerRows;
assert.equal(chain.length, ledger.fresh);
assert.equal(chain.length, manifest.candidateChainFiles);
assert.equal(ledger.before, manifest.production.ledgerRows);
assert.equal(ledger.after, ledger.before + pending.length);
assert.deepEqual(pending.map(entry => entry.version), manifest.proposedAtomicForwardVersions);
assert.deepEqual(pending.map(entry => entry.version), chain.slice(-pending.length).map(entry => entry.version));

const history = (await readdir('supabase/migrations')).filter(file => /^\d+_.+\.sql$/.test(file)).sort();
assert.deepEqual(chain.map(entry => entry.file), history.map(file => 'supabase/migrations/' + file));
assert.equal(new Set(chain.map(entry => entry.version)).size, chain.length);
const digest = (sql: string) => createHash('sha256').update(sql).digest('hex');
const verified = new Map(await Promise.all(chain.map(async entry => {
  assert.equal(entry.version, entry.file.split('/').at(-1)!.split('_')[0], entry.file);
  const sql = await readFile(entry.file, 'utf8');
  assert.equal(digest(sql), entry.sha256, entry.file);
  return [entry.file, { ...entry, sql }] as const;
})));
for (const entry of pending) {
  const match = verified.get(entry.file);
  assert(match && match.version === entry.version && match.sha256 === entry.sha256, entry.file);
}
const entries = (fresh ? chain : pending).map(entry => verified.get(entry.file)!);
const attempted: { path: string; version: string; sha256: string }[] = [];
await db.connect();
const one = async (sql: string, args: unknown[] = []) => (await db.query(sql,args)).rows[0];
const count = async () => Number((await one('select count(*) n from supabase_migrations.schema_migrations')).n);
async function apply(failAfter?: number) {
  await db.query('begin');
  let name: string | undefined;
  try {
    await db.query("set local lock_timeout = '5s'; set local statement_timeout = '120s'; select pg_advisory_xact_lock(631691234)");
    for (const [index, entry] of entries.entries()) {
      name = entry.file;
      const sql = entry.sql.replace(/^(\s*(?:--[^\n]*\n\s*)*)begin;\s*$/im,'$1').replace(/^commit;\s*$/im,'');
      await db.query(sql);
      await db.query('insert into supabase_migrations.schema_migrations(version, name, statements) values ($1,$2,$3)',[entry.version, entry.file.split('/').at(-1)!.replace(/^\d+_|\.sql$/g, ''), [entry.sql]]);
      if (failAfter === undefined) attempted.push({path: entry.file, version: entry.version, sha256: entry.sha256});
      if (failAfter === index + 1) await db.query('select 1/0');
    }
    await db.query('commit');
  } catch(e) {
    await db.query('rollback').catch(()=>{});
    if ((e as { code?: string }).code === '22012') throw e;
    throw new Error('Migration failed: '+name,{cause:e});
  }
}
async function freshInstall(){
  // Auth and Storage SQL contracts from the repo's disposable platform fixture.
  // Retain the real packaged pgvector instead of the native harness substitute.
  const platform = PLATFORM.replace('create domain extensions.vector as real[];', '').replace('create function extensions.vector_dims(real[]) returns integer language sql immutable as $$ select array_length($1, 1) $$;', '');
  await db.query(platform);
  await db.query('create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key, statements text[], name text)');
  await apply();
  assert.equal(await count(), ledger.fresh);
}
async function upgrade(){
  assert.equal(await count(),ledger.before);
  const scope = (await one('select id, auth_business_id from public.business_groups where auth_business_id is not null and not is_demo limit 1'));
  const event = randomUUID(), related = randomUUID(), postedLedger = randomUUID();
  await db.query(`insert into public.accounting_sync_events(id,business_id,event_type,entity_type,entity_id,status)
    values($1,$2,'PURCHASE_BILL_POST','purchase_entry',$3,'requires_review')`,[event,scope.auth_business_id,related]);
  const tenantEntity = await one('select id from public.company_entities where business_group_id=$1 limit 1',[scope.id]);
  const transaction = async (id: string, source: string, amount: number) => {
    await db.query(`insert into public.accounting_transactions(id,business_group_id,company_entity_id,transaction_type,amount,transaction_date,related_entity_type,related_entity_id)
      values($1,$2,$3,'purchase',$4,'2026-11-25','purchase_entry',$5)`,[id,scope.id,tenantEntity.id,amount,source]);
  };
  await transaction(postedLedger,randomUUID(),725);
  const before = await publicRows(db);
  assert.equal(Object.keys(before).length,306);
  const columns = Object.fromEntries(Object.entries(before).map(([name,state])=>[name,state.columns]));
  for (const failAfter of [8, entries.length]) {
    await assert.rejects(apply(failAfter),/division by zero/);
    assert.equal(await count(),ledger.before);
    assert.deepEqual(await publicRows(db,columns),before);
    assert.equal((await one("select to_regrole('bridge_research_owner') owner")).owner,null);
    assert.equal((await one("select to_regprocedure('public.recover_stale_accounting_sync_attempts(timestamptz,uuid)') routine")).routine,null);
    console.log(`PASS rollback after file ${failAfter}, all 306 original table witnesses and ${ledger.before} ledger rows`);
  }
  await apply();
  assert.equal(await count(), ledger.after);
  const after = await publicRows(db,columns);
  assert.deepEqual(Object.fromEntries(Object.keys(before).map(n=>[n,after[n]])),before);
  assert.equal((await one('select count(*) n from public.accounting_sync_events where business_id=$1',[scope.auth_business_id])).n,'1');
  assert.equal((await one('select status from public.accounting_sync_events where id=$1',[event])).status,'requires_review');
  assert.equal(Number((await one('select amount from public.accounting_transactions where id=$1',[postedLedger])).amount),725);
  await db.query('begin');
  try {
    await transaction(randomUUID(),related,400);
    const newSource = randomUUID();
    const newLedger = randomUUID();
    await transaction(newLedger,newSource,500);
    await transaction(randomUUID(),newSource,500);
    const newEvent = await one('select id,status,connection_id,metadata,payload_snapshot from public.accounting_sync_events where business_id=$1 and entity_id=$2',[scope.auth_business_id,newSource]);
    assert.equal(newEvent.status,'awaiting_connection');
    assert.equal(newEvent.connection_id,null);
    assert.equal(newEvent.metadata.accounting_transaction_id,newLedger);
    assert.equal(newEvent.payload_snapshot.amount,500);
    assert.equal((await one('select count(*) n from accounting_sync_events where business_id=$1',[scope.auth_business_id])).n,'2');
  } finally { await db.query('rollback'); }
  console.log(`PASS ${entries.length}-file upgrade, ${await count()} ledger rows, 306 original tables, original accounting job state, no replay and new enqueue idempotency`);

  const race = randomUUID();
  await db.query(`insert into public.accounting_sync_events
    (id,business_id,event_type,entity_type,entity_id,status,attempt_count,started_at)
    values($1,$2,'ITEM_UPSERT','item',$3,'processing',1,now())`,
  [race,scope.auth_business_id,randomUUID()]);
  const complete = "select public.complete_accounting_sync_attempt($1,$2,1,'synced',$3,null,null,false) accepted";
  const peer = new pg.Client({ connectionString: target.toString() });
  await peer.connect();
  try {
    const pid = (await peer.query('select pg_backend_pid() pid')).rows[0].pid;
    await db.query('begin');
    assert.equal((await one(complete,[race,scope.auth_business_id,'winning-reference'])).accepted,true);
    const competing = peer.query(complete,[race,scope.auth_business_id,'losing-reference']);
    try {
      let blocked = false;
      for (let i=0;i<40&&!blocked;i++) {
        blocked = (await one('select pg_backend_pid() = any(pg_blocking_pids($1)) blocked',[pid])).blocked;
        if (!blocked) await new Promise(resolve=>setTimeout(resolve,25));
      }
      assert(blocked,'the competing transaction must wait for the current claim');
    } finally {
      await db.query('commit');
    }
    assert.equal((await competing).rows[0].accepted,false);
    assert.deepEqual((await db.query(
      'select attempt_number, status, remote_entity_id from public.accounting_sync_attempts where event_id=$1',[race],
    )).rows,[{ attempt_number:1,status:'synced',remote_entity_id:'winning-reference' }]);
  } finally {
    await db.query('rollback');
    await peer.end();
  }
  console.log('PASS two PostgreSQL sessions race one accounting completion and only the winning history commits');
}
try {
  const identity = await one("select current_user, current_setting('server_version') version, current_setting('session_preload_libraries') preload, rolsuper,rolcreaterole from pg_roles where rolname=current_user");
  console.log(identity);
  assert.equal(identity.current_user,'postgres');
  assert.match(identity.version, /^17\.6/);
  assert.match(identity.preload, /supautils/);
  assert(!identity.rolsuper && identity.rolcreaterole);
  if(fresh) await freshInstall();
  else await upgrade();
  const authorization=await one(`select
    pg_has_role(current_user,'bridge_research_owner','MEMBER') as migrator_member,
    (select count(*)::int from pg_auth_members where roleid in ('bridge_research_owner'::regrole, 'bridge_research_runtime'::regrole, 'bridge_research_cleanup'::regrole)) as memberships,
    to_regrole('bridge_research_migration_installer')::text as installer,
    pg_has_role(current_user,'bridge_research_owner','SET') as migrator_can_set,
    pg_has_role(current_user,'bridge_research_owner','USAGE') as migrator_inherits,
    has_schema_privilege('service_role','bridge_research','USAGE') as api_usage,
    has_function_privilege('bridge_research_runtime','bridge_research.queue(text,jsonb)','EXECUTE') as runtime_queue,
    has_function_privilege('bridge_research_runtime','bridge_research.prune()','EXECUTE') as runtime_prune,
    has_function_privilege('bridge_research_cleanup','bridge_research.queue(text,jsonb)','EXECUTE') as cleanup_queue,
    has_function_privilege('bridge_research_cleanup','bridge_research.prune()','EXECUTE') as cleanup_prune,
    has_table_privilege('authenticated','public.accounting_sync_attempts','SELECT') as client_attempts,
    has_table_privilege('service_role','public.accounting_sync_attempts','SELECT') as service_attempts,
    to_regnamespace('canon')::text as canon, to_regnamespace('research')::text as research`);
  assert.deepEqual(authorization,{migrator_member:false,memberships:0,installer:null,migrator_can_set:false,migrator_inherits:false,api_usage:false,runtime_queue:true,runtime_prune:false,cleanup_queue:false,cleanup_prune:true,client_attempts:false,service_attempts:true,canon:null,research:null});
  const routines=(await db.query(`select p.oid::regprocedure::text as signature, pg_get_function_result(p.oid) returns,
    md5(pg_get_functiondef(p.oid)) definition_md5, p.prosecdef definer, p.proconfig config,
    has_function_privilege('authenticated',p.oid,'EXECUTE') client_execute,
    has_function_privilege('service_role',p.oid,'EXECUTE') service_execute
    from pg_proc p where pronamespace='public'::regnamespace and proname in ('item_design_directory','purchase_create_supplier','purchase_return_piece_page') order by signature`)).rows;
  assert(routines.length>=3);
  for(const fn of ['item_design_directory','purchase_create_supplier','purchase_return_piece_page']) assert(routines.some(r=>r.signature.startsWith(fn+'(')&&r.service_execute&&!r.client_execute));
  for (const signature of [
    'public.complete_accounting_sync_attempt(uuid,uuid,integer,text,text,text,timestamptz,boolean)',
    'public.recover_stale_accounting_sync_attempts(timestamptz,uuid)',
    'public.scanner_label_candidates(uuid,uuid,uuid,text,boolean,uuid)',
    'public.merchant_csv_confirm(uuid,uuid,uuid,uuid,text,uuid)',
    'public.merchant_csv_product_page(uuid,uuid,uuid,uuid,uuid)',
    'public.accept_staff_phone_invitation(text,uuid,text)',
  ]) {
    const grants = await one(`select
      has_function_privilege('anon',$1,'EXECUTE') anonymous,
      has_function_privilege('authenticated',$1,'EXECUTE') client,
      has_function_privilege('service_role',$1,'EXECUTE') service`, [signature]);
    assert.deepEqual(grants, { anonymous: false, client: false, service: true });
  }
  const merchantTables = (await db.query(`select relname, relrowsecurity as rls,
    has_table_privilege('anon', oid, 'SELECT') as anonymous,
    has_table_privilege('authenticated', oid, 'SELECT') as client,
    has_table_privilege('service_role', oid, 'SELECT') as service
    from pg_class where relnamespace = 'public'::regnamespace
    and relname in ('merchant_csv_imports', 'merchant_csv_import_rows') order by relname`)).rows;
  assert.equal(merchantTables.length, 2);
  for (const table of merchantTables) {
    assert.deepEqual({rls: table.rls, anonymous: table.anonymous, client: table.client, service: table.service},
      {rls: true, anonymous: false, client: false, service: true});
  }
  const ledgerWitness = (await db.query(`select version, statements
    from supabase_migrations.schema_migrations where version = any($1::text[]) order by version`,
  [entries.map(entry => entry.version)])).rows;
  assert.deepEqual(ledgerWitness.map(row => ({version: row.version, sha256: digest(row.statements[0])})),
    entries.map(entry => ({version: entry.version, sha256: entry.sha256})));
  console.log('PASS private Bridge roles, gated schemas and operational RPC contract');
  console.log(`PASS ${mode} using ${entries.length} files and ${await count()} ledger entries`);
  await writeFile(output + '/' + mode + '-verified.json', JSON.stringify({identity,mode,versions:attempted,authorization,routines,merchantTables,ledgerRows:await count()},null,2)+'\n');
} finally { await db.end(); }
