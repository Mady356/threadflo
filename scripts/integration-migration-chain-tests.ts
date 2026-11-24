/**
 * Audit P1-6: the integrated migration chain (main 001-104, Vision 105-117, then the timestamped Purchase,
 * Production and Sales V2 migrations) on a throwaway PostgreSQL 17 with the hosted platform pieces.
 * Also proves Sales A (#16), which is not merged here, composes in its canonical position, and that the
 * order is load-bearing only where the Supabase CLI history requires it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { PLATFORM, migrationText, startCluster } from "./vision-real-schema-harness";

const DIR = new URL("../supabase/migrations/", import.meta.url);
// #16 is kept out of the code integration (competing Sales order UI); its SQL is read from its branch.
const SALES_A = { name: "20261119083811_sales_order_actual_items.sql", ref: "origin/codex/complete-sales-phase-a" };

type File = { name: string; sql: () => Promise<string> };
const local = async (): Promise<File[]> => (await readdir(DIR)).filter(n => /^\d+_.*\.sql$/.test(n)).sort()
  .map(name => ({ name, sql: () => migrationText({ name, url: new URL(name, DIR) }) }));
const salesA: File = { name: SALES_A.name, sql: async () => execFileSync("git", ["show", `${SALES_A.ref}:supabase/migrations/${SALES_A.name}`], { encoding: "utf8" }) };
// Supabase CLI order: by version, numerically. Three-digit versions sort before every timestamp.
const byVersion = (a: File, b: File) => { const d = BigInt(a.name.split("_")[0]) - BigInt(b.name.split("_")[0]); return d < BigInt(0) ? -1 : d > BigInt(0) ? 1 : 0; };

async function chain(label: string, files: File[]) {
  const c = await startCluster(`chain_${label}`);
  if (typeof c === "string") { console.log(`BLOCKED ${label}: ${c}`); process.exit(2); }
  try {
    await c.client.query(PLATFORM);
    for (const f of files) {
      try { await c.client.query(await f.sql()); } catch (error) { return { ok: false as const, failed: f.name, error: (error as Error).message, client: c }; }
    }
    return { ok: true as const, client: c };
  } catch (error) { await c.stop(); throw error; }
}

async function main() {
  const files = await local();
  const versions = files.map(f => f.name.split("_")[0]);
  assert.equal(new Set(versions).size, versions.length, "one migration per version");
  assert.ok(!versions.includes(SALES_A.name.split("_")[0]), "Sales A is not in this branch");
  const numbered = files.filter(f => /^\d{3}_/.test(f.name)), stamped = files.filter(f => !/^\d{3}_/.test(f.name));
  assert.deepEqual(numbered.map(f => Number(f.name.slice(0, 3))), Array.from({ length: numbered.length }, (_, i) => i + 1), "001.. contiguous");
  assert.deepEqual([...files].sort(byVersion).map(f => f.name), files.map(f => f.name), "CLI numeric order equals filename order");

  // 1. Canonical integrated order.
  const canon = await chain("canonical", files);
  assert.ok(canon.ok, `canonical: ${!canon.ok && `${canon.failed}: ${canon.error}`}`);
  const q = (sql: string, v: unknown[] = []) => canon.client.client.query(sql, v).then(r => r.rows);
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
  }
  assert.match(await asRole("service_role", delta0), /stock_delta_zero/, "service role still reaches apply_stock_delta");
  const definerCallers = await q(`select count(*)::int n from pg_proc p where p.pronamespace='public'::regnamespace and p.prosecdef and p.prosrc ~ 'apply_stock_delta' and p.proname <> 'apply_stock_delta'`);
  assert.ok(definerCallers[0].n >= 6, "commit functions still call apply_stock_delta as owner");
  const unprotected = await q(`select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and not c.relrowsecurity
    and (has_table_privilege('anon',c.oid,'select') or has_table_privilege('authenticated',c.oid,'select'))`);
  assert.deepEqual(unprotected, [], "every client-readable public table has RLS");
  console.log("PASS 1b: anon/authenticated cannot run apply_stock_delta or read the two definer views; every client-readable table has RLS; service role and the definer commit functions keep access");
  await canon.client.stop();

  // 2. Timestamped first, then Vision: SQL-compatible either way? (The CLI would still refuse 105-117 after a later timestamp.)
  const late = await chain("vision_last", [...numbered.filter(f => f.name < "105_"), ...stamped, ...numbered.filter(f => f.name >= "105_")]);
  console.log(late.ok ? "PASS 2: operational migrations before 105-117 also apply; the order constraint is the CLI history, not SQL dependencies"
    : `INFO 2: Vision after the operational migrations fails at ${late.failed}: ${late.error.split("\n")[0]}`);
  await late.client.stop();

  // 3. Sales A (#16) in its current canonical slot (20261119, before every Sales V2 wrapper). Sales V2 patches
  // sales_visit_command by text anchor, assuming the original body; #16 has already moved that body behind a wrapper.
  const withA = await chain("sales_a_canonical", [...files, salesA].sort(byVersion));
  assert.ok(!withA.ok && withA.failed === "20261123085926_sales_v2_financial_events.sql" && /sales_v2_credit_amount_anchor_missing/.test(withA.error),
    `expected the documented #16/#29 conflict, got ${withA.ok ? "success" : `${withA.failed}: ${withA.error}`}`);
  console.log("CONFLICT 3 (documented): #16 in its 20261119 slot makes #29's 20261123085926 abort with sales_v2_credit_amount_anchor_missing; the two Sales PRs cannot both land in their current versions");
  await withA.client.stop();

  // 4. Corrective plan: #16's unapplied migration re-versioned after Sales V2 (applied last). Its wrapper then wraps the V2 chain.
  const aLast = await chain("sales_a_last", [...files, salesA]);
  assert.ok(aLast.ok, `#16 last: ${!aLast.ok && `${aLast.failed}: ${aLast.error}`}`);
  const wrap = await aLast.client.client.query(`select p.proname n, p.prosrc src, has_function_privilege('anon',p.oid,'execute') a, has_function_privilege('authenticated',p.oid,'execute') u
    from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname='sales_visit_command' or p.proname like 'sales_visit_before%' or p.proname like 'sales_visit_command_before%')`).then(r => r.rows);
  const calls = (n: string, inner: string) => assert.match(wrap.find(r => r.n === n)?.src || "", new RegExp(`\\b${inner}\\s*\\(`), `${n} delegates to ${inner}`);
  calls("sales_visit_command", "sales_visit_command_before_order_fulfilment");
  calls("sales_visit_command_before_order_fulfilment", "sales_visit_before_v2_collections");
  calls("sales_visit_before_v2_collections", "sales_visit_before_v2_custody");
  const open = wrap.filter(r => r.a || r.u).map(r => r.n);
  console.log("PASS 4: with #16's migration applied after Sales V2, every migration applies and sales_visit_command wraps #16 → V2 collections → custody → … (SQL only; #16's code and UI are not integrated)");
  console.log(`INFO sales_visit wrappers executable by anon/authenticated: ${open.length ? open.join(", ") : "none"}`);
  await aLast.client.stop();
}

main().catch(error => { console.error(`FAIL ${error.message}`); process.exit(1); });
