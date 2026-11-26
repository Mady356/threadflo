/**
 * Audit P1-6: the integrated migration chain (main 001-104, Vision 105-118, then the timestamped Purchase,
 * Production and Sales V2 migrations) on a throwaway PostgreSQL 17 with the hosted platform pieces.
 * Sales A (#16) is superseded and must never be applied, even in this acceptance test.
 * New guard/Phase 7 migrations preserve the existing invoice command wrapper chain.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { PLATFORM, migrationText, startCluster } from "./vision-real-schema-harness";
import { publicRows,seedMigrationWitness } from './integration-migration-witness';

const DIR = new URL("../supabase/migrations/", import.meta.url);
// #16 is excluded from both code and database acceptance.
// Combined candidate (#41 + #38 + #37): everything after the original V2 base is additive. The witness is seeded
// before the first later file; Sales guards are #29's reconciliation of #35 (#38's 2026112322x000 copies are not installed).
const V2_BASE = "20261123203427_sales_v2_collection_documents.sql";
let WITNESS_POINT = "";
const SALES_A = { name: "20261119083811_sales_order_actual_items.sql", ref: "origin/codex/complete-sales-phase-a" };

type File = { name: string; sql: () => Promise<string> };
const local = async (): Promise<File[]> => (await readdir(DIR)).filter(n => /^\d+_.*\.sql$/.test(n)).sort()
  .map(name => ({ name, sql: () => migrationText({ name, url: new URL(name, DIR) }) }));
// Supabase CLI order: by version, numerically. Three-digit versions sort before every timestamp.
const byVersion = (a: File, b: File) => { const d = BigInt(a.name.split("_")[0]) - BigInt(b.name.split("_")[0]); return d < BigInt(0) ? -1 : d > BigInt(0) ? 1 : 0; };

async function chain(label: string, files: File[]) {
  const c = await startCluster(`chain_${label}`);
  if (typeof c === "string") { console.log(`BLOCKED ${label}: ${c}`); process.exit(2); }
  try {
    await c.client.query(PLATFORM);
    let priorClientFunctions: string[] = [];
    let priorRows: Awaited<ReturnType<typeof publicRows>> = {};
    for (const f of files) {
      if (f.name === WITNESS_POINT) {
        priorClientFunctions = (await c.client.query(`select p.oid::regprocedure::text sig from pg_proc p where p.pronamespace='public'::regnamespace and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))`)).rows.map(row=>row.sig);
        await seedMigrationWitness(c.client);
        priorRows=await publicRows(c.client);
      }
      try { await c.client.query(await f.sql()); } catch (error) { return { ok: false as const, failed: f.name, error: (error as Error).message, client: c }; }
    }
    return { ok: true as const, client: c, priorClientFunctions,priorRows };
  } catch (error) { await c.stop(); throw error; }
}

async function main() {
  const files = await local();
  // Auditable original integration: historical migrations must remain byte-identical.
  const base = "d7ab9fb8c49d8166300717f6a8438544bedad3ca";
  const historical = execFileSync("git", ["ls-tree", "-r", "--name-only", base, "supabase/migrations"], { encoding: "utf8" }).trim().split("\n");
  for (const path of historical) assert.equal(await readFile(new URL(`../${path}`, import.meta.url), "utf8"), execFileSync("git", ["show", `${base}:${path}`], { encoding: "utf8" }), `${path} historical SQL unchanged`);
  const names = files.map(f => f.name);
  const v2 = names.indexOf(V2_BASE), guard = names.indexOf("20261124213808_sales_v2_order_link_guard_reconciliation.sql"),
    baseline = names.indexOf("20261123235900_security_client_role_baseline.sql"), stock = names.indexOf("20261124064921_production_stock_security_remediation.sql");
  assert.ok(v2 >= 0 && guard > v2 && baseline > v2 && stock > baseline, "Sales guards and both security migrations follow the V2 base");
  for (const copy of ["20261123220000_sales_v2_order_link_guards.sql", "20261123221000_sales_v2_unit_vocabulary.sql", "20261123222000_sales_v2_ready_barcode_lookup.sql"])
    assert.ok(!names.includes(copy), `${copy} superseded by the Sales reconciliation, not installed`);
  WITNESS_POINT = names[v2 + 1];
  const versions = files.map(f => f.name.split("_")[0]);
  assert.equal(new Set(versions).size, versions.length, "one migration per version");
  assert.ok(!versions.includes(SALES_A.name.split("_")[0]), "Sales A is not in this branch");
  const numbered = files.filter(f => /^\d{3}_/.test(f.name)), stamped = files.filter(f => !/^\d{3}_/.test(f.name));
  assert.deepEqual(numbered.map(f => Number(f.name.slice(0, 3))), Array.from({ length: numbered.length }, (_, i) => i + 1), "001.. contiguous");
  assert.deepEqual([...files].sort(byVersion).map(f => f.name), files.map(f => f.name), "CLI numeric order equals filename order");

  // 1. Canonical integrated order.
  const canon = await chain("canonical", files);
  assert.ok(canon.ok, `canonical: ${!canon.ok && `${canon.failed}: ${canon.error}`}`);
  try {
  const q = (sql: string, v: unknown[] = []) => canon.client.client.query(sql, v).then(r => r.rows);
  const afterRows=await publicRows(canon.client.client,Object.fromEntries(Object.entries(canon.priorRows).map(([n,r])=>[n,r.columns])));
  for(const [name,before] of Object.entries(canon.priorRows)) assert.deepEqual(afterRows[name],before,`${name} rows unchanged (pre-existing columns) by every later migration`);
  console.log(`PASS populated migration witness: every row (all columns present at the witness point) in ${Object.keys(canon.priorRows).length} pre-existing public tables unchanged, including order, stock, reservation, issued invoice, allocation and receipt`);
  const clientFunctions = await q(`select p.oid::regprocedure::text sig from pg_proc p where p.pronamespace='public'::regnamespace and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))`);
  assert.deepEqual(clientFunctions.map(row=>row.sig).filter(sig=>!canon.priorClientFunctions.includes(sig)), [], 'no newly client-accessible function after integration additions');
  const exposedVision = await q(`select p.oid::regprocedure::text s from pg_proc p where p.pronamespace='public'::regnamespace
    and p.proname ~ '(motif|vision_capture|vision_region|gallery|promotion|eval_|reference_evidence|garment_job)' and p.proname !~ '_previous$'
    and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))`);
  assert.deepEqual(exposedVision, [], "no Vision or garment-queue function executable by anon/authenticated after the operational migrations");
  const promo = await q(`select array_to_string(proconfig, ',') c from pg_proc where proname in ('request_motif_attribute_promotion','decide_motif_attribute_promotion')`);
  assert.ok(promo.length === 2 && promo.every(r => /extensions/.test(r.c)), "117 survives the later migrations");
  const exposedNew = await q(`select p.oid::regprocedure::text s from pg_proc p where p.pronamespace='public'::regnamespace and p.proname ~ '^(sales_v2|sales_visit|sales_order|production_|purchase_)'
    and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')) order by 1`);
  console.log(`PASS 1: ${files.length} migrations (${numbered.length} numbered + ${stamped.length} timestamped) apply in canonical order on PG17 with hosted pgcrypto/search_path; Vision stays service-role only; 117 intact`);
  console.log(`INFO operational functions executable by anon/authenticated: ${exposedNew.length ? exposedNew.map(r => r.s).join(", ") : "none"}`);

  // Security baseline (S1-S3): client roles cannot mutate stock, read definer views, or read RLS-less tables; the service role still can.
  const asRole = async (role: string, sql: string) => {
    await q(`set role ${role}`);
    try { await q(sql); return "ok"; } catch (error) { return (error as Error).message; } finally { await q("reset role"); }
  };
  const delta0 = `select public.apply_stock_delta(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 0, array['in_stock'])`;
  for (const role of ["anon", "authenticated"]) {
    assert.match(await asRole(role, delta0), /permission denied/, `${role} cannot execute apply_stock_delta`);
    for (const view of ["stock_by_location_view", "product_current_status_view"]) assert.match(await asRole(role, `select * from public.${view} limit 1`), /permission denied/, `${role} cannot read ${view}`);
    const columnGrant = await q(`select has_any_column_privilege($1,'public.stock_by_location_view','select') a, has_any_column_privilege($1,'public.product_current_status_view','select') b`, [role]);
    assert.deepEqual(columnGrant, [{ a: false, b: false }], `${role} has no column-level grant on the stock views (#37)`);
  }
  assert.match(await asRole("service_role", delta0), /stock_delta_zero/, "service role still reaches apply_stock_delta");
  const definerCallers = await q(`select count(*)::int n from pg_proc p where p.pronamespace='public'::regnamespace and p.prosecdef and p.prosrc ~ 'apply_stock_delta' and p.proname <> 'apply_stock_delta'`);
  assert.ok(definerCallers[0].n >= 6, "commit functions still call apply_stock_delta as owner");
  const unprotected = await q(`select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and not c.relrowsecurity
    and (has_table_privilege('anon',c.oid,'select') or has_table_privilege('authenticated',c.oid,'select'))`);
  assert.deepEqual(unprotected, [], "every client-readable public table has RLS");
  console.log("PASS 1b: anon/authenticated cannot run apply_stock_delta or read the two definer views; every client-readable table has RLS; service role and the definer commit functions keep access");
  const wrappers = await q(`select p.proname n, p.prosrc src from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname='sales_visit_command' or p.proname like 'sales_visit_before%')`);
  // #29's exact-variant checkout adds the variants layer; every V2 layer must still delegate in order.
  for (const [outer, inner] of [["sales_visit_command", "sales_visit_before_v2_variants"], ["sales_visit_before_v2_variants", "sales_visit_before_v2_collections"],
    ["sales_visit_before_v2_collections", "sales_visit_before_v2_custody"], ["sales_visit_before_v2_custody", "sales_visit_before_v2_fulfilment"], ["sales_visit_before_v2_fulfilment", "sales_visit_before_v2_finance"]]) {
    assert.ok(wrappers.find(r => r.n === outer)?.src.includes(inner + "("), `${outer} retains ${inner} delegation`);
  }
  assert.deepEqual(await q("select proname from pg_proc where proname='sales_visit_command_before_order_fulfilment'"), [], "superseded Sales A wrapper absent");
  assert.equal((await q("show server_version_num"))[0].server_version_num.slice(0,2), "17", "native PostgreSQL 17 required");
  const invalid = await q("select indexrelid::regclass::text from pg_index where not indisvalid");
  assert.deepEqual(invalid, [], "all indexes valid");
  console.log("PASS 2: historical migration SQL unchanged; unique versions; Sales guard and both security migrations after the V2 base; authoritative V2 wrapper chain retained; superseded Sales A absent; indexes valid");
  console.log(`CANONICAL_ORDER ${JSON.stringify(names)}`);
  } finally { await canon.client.stop(); }


}

main().catch(error => { console.error(`FAIL ${error.message}`); process.exit(1); });
