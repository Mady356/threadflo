/**
 * Failure-mode tests for the release runner on a small fixture chain (loopback only).
 * Usage: RELEASE_TEST_PG=postgres://postgres@127.0.0.1:<port> node --import tsx scripts/release/apply-release-package-tests.ts
 */
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { makeTempDir } from "../lib/temp-workspace.mjs";
import { join } from "node:path";
import { Client } from "pg";
import { buildManifest } from "./build-manifest";
import { envelope, run, ReleaseError, STOCK } from "./apply-release-package";
import { prepareEmpty } from "./target-migration-analysis";

const PG = process.env.RELEASE_TEST_PG || "postgres://postgres@127.0.0.1:55497";
assert.match(new URL(PG).hostname, /^(127\.0\.0\.1|localhost)$/);
const TARGET = "release_runner_target", REPLAY = "threadflo_production_isolated_release_replay";
const url = (db: string) => `${PG}/${db}`;
const FILES: Record<string, string> = {
  "001_base.sql": `begin;
create table public.stock(id uuid primary key default gen_random_uuid(), qty integer not null default 0);
create function public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text default null,uuid default null,text default null,text default null,numeric default null)
 returns void language sql security definer set search_path=public as $$ select null::void $$;
create view public.stock_by_location_view as select id, qty from public.stock;
create view public.product_current_status_view as select id from public.stock;
grant execute on function ${STOCK} to anon, authenticated, service_role;
commit;
`,
  "002_security.sql": `begin;
revoke execute on function ${STOCK} from public, anon, authenticated;
grant execute on function ${STOCK} to service_role;
revoke all on public.stock_by_location_view, public.product_current_status_view from public, anon, authenticated;
commit;
`,
  "003_add.sql": `begin;
create table public.release_a(id integer primary key);
create function public.release_f() returns integer language sql as $$ select 1 $$;
commit;
`,
  "004_replace.sql": `create or replace function public.release_f() returns integer language sql as $$ select 2 $$;
alter table public.release_a add column note text;
`,
  "005_more.sql": `begin;
create table public.release_b(id integer primary key);
commit;
`,
};

async function sql(db: string, text: string, values: unknown[] = []) {
  const c = new Client({ connectionString: url(db) }); await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}
async function recreate(db: string) { await sql("postgres", `drop database if exists ${db} with (force)`); await sql("postgres", `create database ${db}`); }

let dir = "", work = "", manifestPath = "";
/** Production-shaped target: platform stand-ins, 001 applied, one legacy history row. */
async function freshTarget() {
  await recreate(TARGET);
  const c = new Client({ connectionString: url(TARGET) }); await c.connect();
  try {
    await prepareEmpty(c);
    await c.query(FILES["001_base.sql"]);
    await c.query("insert into supabase_migrations.schema_migrations(version,name,statements,created_by) values('20260101000000','legacy_base',array['-- legacy'],'dashboard')");
  } finally { await c.end(); }
}
async function expectCode(code: number, p: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(p, (e: any) => { assert(e instanceof ReleaseError, String(e)); assert.equal(e.code, code, e.message); assert.match(e.message, pattern); return true; });
}
const runner = (phase: "security" | "forward", execute = false, extra: object = {}) =>
  run({ manifestPath, url: url(TARGET), phase, execute, log: () => {}, ...extra });
const history = async () => (await sql(TARGET, "select version from supabase_migrations.schema_migrations order by version")).map((r) => r.version);
const has = async (rel: string) => (await sql(TARGET, "select to_regclass($1) is not null ok", [rel]))[0].ok;

async function main() {
  // Removed after a passing run; on failure its manifests and logs are kept in .test-diagnostics/.
  work = await makeTempDir("release-runner-");
  dir = join(work, "migrations"); await mkdir(dir);
  for (const [f, s] of Object.entries(FILES)) await writeFile(join(dir, f), s);
  // Baseline = pinned query outputs from the production-shaped target.
  await freshTarget();
  const closeout = (await sql(TARGET, await readFile("docs/security/production-closeout-readonly.sql", "utf8")))[0].audit;
  const catalog = (await sql(TARGET, await readFile("docs/security/security-closeout-catalog.sql", "utf8")))[0].audit;
  await writeFile(join(work, "closeout.json"), JSON.stringify(closeout)); await writeFile(join(work, "catalog.json"), JSON.stringify(catalog));
  await recreate(REPLAY);
  const replay = new Client({ connectionString: url(REPLAY) }); await replay.connect();
  const manifest = await buildManifest({ catalog: join(work, "catalog.json"), closeout: join(work, "closeout.json"), loopbackDatabase: TARGET, dir,
    security: "002_security.sql", exclude: [], sourceCommit: null, db: replay });
  await replay.end();
  manifestPath = join(work, "manifest.json"); await writeFile(manifestPath, JSON.stringify(manifest, null, 1));
  assert.deepEqual(manifest.entries.map((e: any) => [e.order, e.phase, e.file]), [[1, "security", "002_security.sql"], [2, "forward", "003_add.sql"], [3, "forward", "004_replace.sql"], [4, "forward", "005_more.sql"]]);
  assert.equal(manifest.statusCounts.APPLIED, 1, "001 classified as applied from the catalog");
  console.log("PASS manifest: 001 detected as applied from the catalog; security first, then forward in order");

  // Default no-write mode.
  assert.deepEqual(await runner("security"), { applied: 0, pending: 1 });
  assert.deepEqual(await history(), ["20260101000000"]);
  console.log("PASS dry run writes nothing");

  // Missing security prerequisite.
  await expectCode(1, runner("forward"), /security migration to be recorded/);
  await runner("security", true);
  await sql(TARGET, `grant execute on function ${STOCK} to anon`);
  await expectCode(1, runner("forward"), /postconditions are not effective/);
  await sql(TARGET, `revoke execute on function ${STOCK} from anon`);
  console.log("PASS forward refused before security, and refused when security postconditions regress");

  // Full run, then idempotent rerun.
  assert.equal((await runner("forward", true)).applied, 3);
  assert.equal((await runner("forward", true)).applied, 0);
  assert.equal((await sql(TARGET, "select public.release_f() v"))[0].v, 2);
  console.log("PASS apply 4 files with history rows; rerun is a no-op; drift check accepts the recorded prefix");

  // Version collision / mismatched recorded SQL.
  await freshTarget(); await runner("security", true);
  await sql(TARGET, "insert into supabase_migrations.schema_migrations(version,name,statements,created_by) values('003','something_else',array['select 1'],'threadflo-release x')");
  await expectCode(1, runner("forward"), /version collision/);
  await sql(TARGET, "update supabase_migrations.schema_migrations set name='add' where version='003'");
  await expectCode(1, runner("forward"), /not the approved representation/);
  console.log("PASS version collision and mismatched recorded SQL refused");

  // Unexpected ordering (005 recorded before 003/004).
  await freshTarget(); await runner("security", true);
  const e5 = envelope(FILES["005_more.sql"], "5s", "60s");
  await sql(TARGET, e5.executed + "insert into supabase_migrations.schema_migrations(version,name,statements,created_by) values('005','more',array[$$" + e5.recorded + "$$],'threadflo-release x');" + e5.tail);
  await expectCode(1, runner("forward"), /contiguous prefix/);
  console.log("PASS out-of-order recorded file refused");

  // Schema drift and unexpected history.
  await freshTarget(); await sql(TARGET, "create table public.surprise(id int)");
  await expectCode(1, runner("security"), /schema drift/);
  await freshTarget(); await sql(TARGET, "insert into supabase_migrations.schema_migrations(version,name) values('20990101000000','hotfix')");
  await expectCode(1, runner("security"), /unexpected history rows/);
  await freshTarget(); await sql(TARGET, "update supabase_migrations.schema_migrations set name='renamed' where version='20260101000000'");
  await expectCode(1, runner("security"), /baseline history row/);
  console.log("PASS schema drift, unknown history rows and changed baseline rows refused");

  // Wrong target binding and baseline integrity.
  await recreate("release_runner_other");
  await expectCode(1, run({ manifestPath, url: url("release_runner_other"), phase: "security", execute: false, log: () => {} }), /not the manifest's loopback database/);
  const hosted = JSON.parse(await readFile(manifestPath, "utf8"));
  hosted.target = { ref: "abcdefghijklmnopqrst", host: "db.abcdefghijklmnopqrst.supabase.co", port: 5432, database: "postgres" };
  hosted.baseline.at = new Date().toISOString();
  const hostedPath = join(work, "hosted.json"); await writeFile(hostedPath, JSON.stringify(hosted));
  const h = (u: string, extra: object = {}) => run({ manifestPath: hostedPath, url: u, phase: "security", execute: false, log: () => {}, ...extra });
  await expectCode(1, h("postgres://postgres@db.zzzzzzzzzzzzzzzzzzzz.supabase.co:5432/postgres", { authorizedRef: "abcdefghijklmnopqrst", caFile: "x" }), /direct connection/);
  await expectCode(1, h("postgres://postgres.abcdefghijklmnopqrst@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres", { authorizedRef: "abcdefghijklmnopqrst", caFile: "x" }), /direct connection/);
  await expectCode(1, h("postgres://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres", { authorizedRef: "wrongwrongwrongwrong", caFile: "x" }), /authorized-ref/);
  await expectCode(1, h("postgres://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=no-verify", { authorizedRef: "abcdefghijklmnopqrst", caFile: "x" }), /TLS is configured by --ca-file/);
  await expectCode(1, h("postgres://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres", { authorizedRef: "abcdefghijklmnopqrst" }), /ca-file/);
  hosted.baseline.at = "2026-01-01T00:00:00Z"; await writeFile(hostedPath, JSON.stringify(hosted));
  await expectCode(1, h("postgres://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres", { authorizedRef: "abcdefghijklmnopqrst", caFile: manifestPath }), /too old/);
  const catalogPath = join(work, "catalog.json"), original = await readFile(catalogPath, "utf8");
  await writeFile(catalogPath, original + " "); await expectCode(1, runner("security"), /baseline files changed/); await writeFile(catalogPath, original);
  console.log("PASS wrong database, wrong host, pooler, wrong authorized ref, URL TLS override, missing CA, stale baseline and altered baseline refused");

  // History-insert failure → confirmed rollback, then resume.
  await freshTarget(); await runner("security", true);
  await sql(TARGET, "create function supabase_migrations.block_history() returns trigger language plpgsql as $$ begin if new.version='004' then raise exception 'history_insert_blocked'; end if; return new; end $$; create trigger block_history before insert on supabase_migrations.schema_migrations for each row execute function supabase_migrations.block_history()");
  await expectCode(2, runner("forward", true), /004_replace\.sql rolled back/);
  assert.deepEqual(await history(), ["002", "003", "20260101000000"]);
  assert.equal((await sql(TARGET, "select public.release_f() v"))[0].v, 1, "004's function change rolled back with the failed history insert");
  await sql(TARGET, "drop trigger block_history on supabase_migrations.schema_migrations; drop function supabase_migrations.block_history()");
  assert.equal((await runner("forward", true)).applied, 2);
  console.log("PASS history-insert failure rolls back the whole file; resume applies the rest");

  // Interrupted COMMIT (connection lost before the server commits) → UNKNOWN, reconciled as not committed.
  await freshTarget(); await runner("security", true);
  await expectCode(3, runner("forward", true, { fault: "before-commit:004" }), /COMMIT outcome UNKNOWN/);
  assert.deepEqual(await history(), ["002", "003", "20260101000000"]);
  assert.equal(await has("public.release_b"), false);
  assert.equal((await runner("forward", true)).applied, 2);
  // Lost acknowledgement after a real commit → UNKNOWN, reconciled as committed.
  await freshTarget(); await runner("security", true);
  await expectCode(3, runner("forward", true, { fault: "after-commit:004" }), /UNKNOWN/);
  assert.deepEqual(await history(), ["002", "003", "004", "20260101000000"]);
  assert.equal((await runner("forward", true)).applied, 1);
  console.log("PASS interrupted COMMIT reported as UNKNOWN (not rolled back); restart reconciles both outcomes from history + catalog");

  // Concurrent runner.
  const holder = new Client({ connectionString: url(TARGET) }); await holder.connect();
  await holder.query("select pg_advisory_lock(hashtext('threadflo-release-package'))");
  await expectCode(4, runner("forward"), /another release runner/);
  await holder.end();
  assert.deepEqual(await runner("forward"), { applied: 0, pending: 0 });
  console.log("PASS concurrent runner refused while another holds the release lock");

  await sql("postgres", `drop database if exists ${TARGET} with (force)`); await sql("postgres", `drop database if exists ${REPLAY} with (force)`); await sql("postgres", "drop database if exists release_runner_other with (force)");
  console.log("PASS release runner failure tests");
}
void main().catch((e) => { console.error(e); process.exitCode = 1; });
