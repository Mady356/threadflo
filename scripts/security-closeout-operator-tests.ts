import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";
import { applyAtomically, canonical, checkPostconditions, reviewedSource, sha256, snapshot, STOCK, validateAuthorization, VERSION } from "./security-closeout-operator";

// Every connection is created by the disposable harness. No external database variable is consumed.
async function main() {
  const cluster = await startCluster("threadflo_operator_template");
  if (typeof cluster === "string") throw new Error(`BLOCKED: ${cluster}`);
  const nativeCluster = cluster;
  const records: { test: string; result: string; details?: unknown }[] = [];
  const pass = (test: string, details?: unknown) => { records.push({ test, result: "PASS", details }); console.log(`PASS ${test}`); };
  try {
    const reviewed = await reviewedSource();
    pass("exact candidate SHA and only pinned outer BEGIN/COMMIT extraction", { sourceSha256: reviewed.sourceSha256, executedBodySha256: reviewed.bodySha256 });
    const c = cluster.client;
    await c.query(PLATFORM);
    for (const file of await migrationFiles()) await c.query(await migrationText(file));
    const catalog = JSON.parse(await readFile("docs/security/evidence/production-stock-catalog.json", "utf8"));
    await c.query(catalog.functions.find((f: any) => f.name === "apply_stock_delta").definition);
    await c.query(`grant execute on function public.${STOCK} to anon,authenticated;`);
    for (const view of catalog.views) {
      await c.query(`create or replace view public.${view.name} as ${view.definition}; alter view public.${view.name} reset(security_invoker); grant all on public.${view.name} to anon,authenticated,service_role;`);
      const column = (await c.query("select quote_ident(attname) name from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped order by attnum limit 1", [`public.${view.name}`])).rows[0].name;
      await c.query(`grant select(${column}) on public.${view.name} to anon,authenticated;`);
    }
    await c.query("create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key, statements text[], name text, created_by text, idempotency_key text unique, rollback text[]); insert into supabase_migrations.schema_migrations(version,name,statements) values('20261119065257','synthetic_history',array['-- pre-existing synthetic history']); create table public.security_operator_sentinel(id integer primary key,note text); insert into public.security_operator_sentinel values(1,'must survive unchanged'); create schema operator_other; alter default privileges in schema storage grant execute on functions to anon,authenticated,service_role; create role security_operator_inherited nologin inherit;");
    await c.end();
    const admin = await cluster.connect("postgres");
    let count = 0;
    async function fixture() {
      const name = `threadflo_operator_case_${++count}`;
      await admin.query(`create database ${name} template threadflo_operator_template`);
      const client = await nativeCluster.connect(name);
      await client.query('set search_path = "$user",public,extensions');
      return client;
    }
    const success = await fixture(), before = await snapshot(success);
    const rowsBefore = (await success.query("select * from public.security_operator_sentinel order by id")).rows;
    const result = await applyAtomically(success, before), after = await snapshot(success);
    checkPostconditions(before, after);
    assert.deepEqual((await success.query("select * from public.security_operator_sentinel order by id")).rows, rowsBefore);
    assert.deepEqual((await success.query("select statements from supabase_migrations.schema_migrations where version=$1", [VERSION])).rows[0].statements, [reviewed.source]);
    pass("single transaction commits exact security body + exact source history; metadata/policies/wrappers/default service grants/synthetic rows preserved", { beforeHistoryCount: before.history.length, afterHistoryCount: after.history.length, publicFunctions: after.functions.length, policies: after.policies.length });
    await assert.rejects(applyAtomically(success, after), /migration version already recorded|expected values|Expected values/);
    assert.equal(canonical(await snapshot(success)), canonical(after));
    pass("recorded version collision/replay refused without metadata/history changes");
    await success.query("create function public.operator_future_public() returns integer language sql as $$select 1$$; create function operator_other.operator_future_private() returns integer language sql as $$select 1$$; create function storage.operator_future_platform() returns integer language sql as $$select 1$$; create table public.operator_future_table(id integer); create sequence public.operator_future_sequence;");
    for (const role of ["anon", "authenticated"]) {
      for (const signature of ["public.operator_future_public()", "operator_other.operator_future_private()"]) assert.equal((await success.query("select has_function_privilege($1,$2,'EXECUTE') ok", [role, signature])).rows[0].ok, false);
      assert.equal((await success.query("select has_function_privilege($1,'storage.operator_future_platform()','EXECUTE') ok", [role])).rows[0].ok, true, "separate explicit storage default deliberately preserved");
      assert.equal((await success.query("select has_table_privilege($1,'public.operator_future_table','SELECT') ok", [role])).rows[0].ok, false);
      assert.equal((await success.query("select has_sequence_privilege($1,'public.operator_future_sequence','USAGE,SELECT,UPDATE') ok", [role])).rows[0].ok, false);
    }
    assert.equal((await success.query("select has_function_privilege('service_role','public.operator_future_public()','EXECUTE') ok")).rows[0].ok, true);
    pass("postgres global PUBLIC function default removed across schemas; explicit storage defaults and service public defaults remain");
    const abort = await fixture(), abortBefore = await snapshot(abort);
    await assert.rejects(applyAtomically(abort, abortBefore, { beforeCommit: async () => { throw new Error("deliberate_precommit_failure"); } }), /deliberate_precommit_failure/);
    assert.equal(canonical(await snapshot(abort)), canonical(abortBefore));
    assert.deepEqual((await abort.query("select * from public.security_operator_sentinel order by id")).rows, rowsBefore);
    pass("forced precommit failure rolls back ALL ACL/view/default DDL and history insert; exact before snapshot and rows restored");
    const inherited = await fixture();
    await inherited.query(`grant execute on function public.${STOCK} to security_operator_inherited; grant security_operator_inherited to anon;`);
    const inheritedBefore = await snapshot(inherited);
    await assert.rejects(applyAtomically(inherited, inheritedBefore), /stock_security_execute_still_inherited/);
    assert.equal(canonical(await snapshot(inherited)), canonical(inheritedBefore));
    await inherited.query("revoke security_operator_inherited from anon");
    pass("effective inherited EXECUTE causes candidate postcondition abort; no partial DDL or history row");
    const inheritedColumn = await fixture();
    const column = (await inheritedColumn.query("select quote_ident(attname) name from pg_attribute where attrelid='public.stock_by_location_view'::regclass and attnum>0 and not attisdropped order by attnum limit 1")).rows[0].name;
    await inheritedColumn.query(`grant select(${column}) on public.stock_by_location_view to security_operator_inherited; grant security_operator_inherited to authenticated`);
    const columnBefore = await snapshot(inheritedColumn);
    await assert.rejects(applyAtomically(inheritedColumn, columnBefore), /stock_security_select_still_inherited/);
    assert.equal(canonical(await snapshot(inheritedColumn)), canonical(columnBefore));
    await inheritedColumn.query("revoke security_operator_inherited from authenticated");
    pass("effective inherited column SELECT causes candidate abort; no partial DDL or history row");
    const historyFailure = await fixture();
    await historyFailure.query("alter table supabase_migrations.schema_migrations add constraint operator_deny_candidate check(version <> '20261124064921')");
    const historyBefore = await snapshot(historyFailure);
    await assert.rejects(applyAtomically(historyFailure, historyBefore), /operator_deny_candidate/);
    assert.equal(canonical(await snapshot(historyFailure)), canonical(historyBefore));
    pass("history INSERT failure after security DDL rolls back security and history together");
    const drift = await fixture(), driftBaseline = await snapshot(drift);
    await drift.query("comment on function public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric) is 'not part of snapshot'; alter view public.stock_by_location_view set(security_barrier=true)");
    const driftBefore = await snapshot(drift);
    await assert.rejects(applyAtomically(drift, driftBaseline), /live catalog differs/);
    assert.equal(canonical(await snapshot(drift)), canonical(driftBefore));
    pass("changed approved metadata baseline aborts before security DDL");
    const now = Date.now(), auth: Record<string, any> = { decision: "AUTHORIZED_PRODUCTION_EXECUTION", projectId: "synthetic-only", ownerIdentity: "Synthetic owner", ownerDecisionReference: "Synthetic decision", deploymentOperator: "Synthetic operator", verificationOperator: "Synthetic verifier", backupVerificationOperator: "Synthetic backup verifier", restoreOwner: "Synthetic restore owner", backupOrPitrId: "synthetic backup", backupVerificationEvidence: "synthetic evidence", toolApprovalReference: "synthetic tool approval", changeWindowReference: "synthetic window", ownerApprovedAt: new Date(now - 1000).toISOString(), backupRestorePointAt: new Date(now - 3000).toISOString(), backupVerifiedAt: new Date(now - 2000).toISOString(), projectProofCapturedAt: new Date(now - 500).toISOString(), baselineCapturedAt: new Date(now - 500).toISOString(), windowStartsAt: new Date(now - 1000).toISOString(), windowEndsAt: new Date(now + 1000).toISOString(), lockTimeout: "5s", statementTimeout: "60s", historyRepresentation: "one text[] element containing exact reviewed source file including BEGIN/COMMIT" };
    validateAuthorization(auth, { projectId: "synthetic-only" }, now);
    for (const key of ["backupVerificationOperator", "deploymentOperator", "ownerDecisionReference", "toolApprovalReference", "backupOrPitrId"]) assert.throws(() => validateAuthorization({ ...auth, [key]: "BLOCKED" }, { projectId: "synthetic-only" }, now));
    assert.throws(() => validateAuthorization(auth, { projectId: "different-project" }, now));
    assert.throws(() => validateAuthorization(auth, { projectId: "synthetic-only" }, now + 2000));
    assert.throws(() => validateAuthorization({ ...auth, baselineCapturedAt: new Date(now - 16 * 60 * 1000).toISOString() }, { projectId: "synthetic-only" }, now));
    assert.throws(() => validateAuthorization({ ...auth, decision: "NOT_GRANTED" }, { projectId: "synthetic-only" }, now));
    pass("unresolved backup/operator/tool/owner decision, wrong project, expired window, and missing authorization all fail closed (synthetic manifests only)");
    const evidence = { testedAt: new Date().toISOString(), command: "PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/security-closeout-operator-tests.ts", postgresVersion: (await admin.query("show server_version")).rows[0].server_version, hostedConnections: false, merchantRowsRead: false, sourceSha256: reviewed.sourceSha256, executedBodySha256: reviewed.bodySha256, operatorScriptSha256: sha256(await readFile("scripts/security-closeout-operator.ts")), catalogQuerySha256: sha256(await readFile("docs/security/security-closeout-catalog.sql")), records, result: "PASS" };
    await writeFile("docs/security/evidence/security-closeout-operator-results.json", JSON.stringify(evidence, null, 2) + "\n");
  } finally { await cluster.stop(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
