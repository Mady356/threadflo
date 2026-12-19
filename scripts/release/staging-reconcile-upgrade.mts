/**
 * Upgrade rehearsal for the staging reconciliation branch (#106 + #110/#111).
 *
 * Baselines:
 *   213  the hosted staging chain before #106's forward migrations (codex/merchant-pilot-closure)
 *   223  hosted staging today (#106 head)
 * Steps, each on its own empty loopback database:
 *   1. Fresh install of this checkout's chain.
 *   2. 213 chain, a pre-fix merchant with all colourway stock on the design, then #106's 10 forward migrations
 *      (this is the state hosted staging reached), a snapshot, then only the migrations this branch adds.
 *      Asserts that the added migrations leave every unit (id, owner, quantity, status, barcode) untouched, add only the
 *      missing design-side reassignment outflows, keep on-hand stock equal to signed movements, and are idempotent.
 *   3. 223 chain straight from #106, then the added migrations.
 *   4. Schema parity between all three, and identical accounting calendar definitions and ACLs.
 *
 *   THREADFLO_UPGRADE_ADMIN_URL=postgres://postgres@127.0.0.1:55497/postgres \
 *   node --import tsx scripts/release/staging-reconcile-upgrade.mts [--base213=<ref>] [--base223=<ref>]
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { applyFullChain } from "../full-chain-schema.mjs";

const arg = (k: string, d: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] || d;
const base213 = arg("base213", "origin/codex/merchant-pilot-closure");
const base223 = arg("base223", "origin/codex/founder-staging-1211");
const admin = new URL(process.env.THREADFLO_UPGRADE_ADMIN_URL || "");
assert(["127.0.0.1", "localhost"].includes(admin.hostname), "loopback PostgreSQL required");
const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 64 << 20 });
const urlFor = (name: string) => Object.assign(new URL(admin), { pathname: "/" + name }).toString();
const SALES = "public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)";
const PURCHASE = "public.bridge_commit_purchase_return(uuid,uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean,date,uuid,text)";

async function fresh(name: string) {
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query(`drop database if exists ${name} with (force)`);
  await c.query(`create database ${name}`);
  await c.end();
  const db = new pg.Client({ connectionString: urlFor(name) });
  await db.connect();
  return db;
}

const filesAt = (ref: string) => git("ls-tree", "--name-only", ref, "supabase/migrations/").trim().split("\n")
  .map((p) => p.split("/").pop()!).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();

async function chainAt(ref: string, files: string[]) {
  const root = await mkdtemp(join(tmpdir(), "threadflo-baseline-"));
  await mkdir(join(root, "supabase/migrations"), { recursive: true });
  for (const f of files) await writeFile(join(root, "supabase/migrations", f), git("show", `${ref}:supabase/migrations/${f}`));
  return root;
}

async function apply(db: pg.Client, files: string[], from = (f: string) => readFile(`supabase/migrations/${f}`, "utf8")) {
  for (const f of files) {
    try { await db.query(await from(f)); } catch (e) { throw Error(`${f}: ${(e as Error).message}`); }
  }
}

async function schema(db: pg.Client) {
  const { rows } = await db.query(`
    select 'fn ' || p.oid::regprocedure || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text,'') k
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind in ('f','p')
    union all select 'col ' || table_name || '.' || column_name || ' ' || data_type || ' ' || coalesce(column_default,'') from information_schema.columns where table_schema = 'public'
    union all select 'trg ' || tgrelid::regclass || ' ' || tgname || ' ' || md5(pg_get_triggerdef(oid)) from pg_trigger where not tgisinternal and tgrelid::regclass::text not like 'auth.%' and tgrelid::regclass::text not like 'storage.%'
    union all select 'idx ' || indexname || ' ' || md5(indexdef) from pg_indexes where schemaname = 'public'
    union all select 'pol ' || tablename || ' ' || policyname || ' ' || md5(coalesce(qual,'') || coalesce(with_check,'')) from pg_policies where schemaname = 'public'
    order by 1`);
  return rows.map((r) => r.k as string);
}

async function calendar(db: pg.Client) {
  const { rows } = await db.query(`select p.oid::regprocedure::text f, md5(pg_get_functiondef(p.oid)) d, coalesce(p.proacl::text,'') acl,
    pg_get_functiondef(p.oid) like '%current_date%' as utc from pg_proc p where p.oid in ($1::regprocedure, $2::regprocedure) order by 1`, [SALES, PURCHASE]);
  return rows;
}

async function main() {
  const branch = (await readdir("supabase/migrations")).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  const f213 = filesAt(base213), f223 = filesAt(base223);
  for (const [name, files, ref] of [["213", f213, base213], ["223", f223, base223]] as const) {
    assert.deepEqual(files.filter((f) => !branch.includes(f)), [], `no ${name} baseline migration removed`);
    for (const f of files)
      assert.equal(await readFile(`supabase/migrations/${f}`, "utf8"), git("show", `${ref}:supabase/migrations/${f}`), `${f} unchanged from ${name}`);
  }
  const staged = f223.filter((f) => !f213.includes(f));
  const added = branch.filter((f) => !f223.includes(f));
  assert.equal(f213.length, 213); assert.equal(f223.length, 223); assert.equal(staged.length, 10);
  assert(added.every((f) => f > f223[f223.length - 1]), "added migrations sort after every migration applied to hosted staging");
  console.log(`ordering: 213 and 223 baselines byte-identical; ${staged.length} staged; added in order: ${added.join(", ")}`);

  const freshDb = await fresh("threadflo_reconcile_fresh");
  console.log(`PASS fresh install: ${(await applyFullChain(freshDb)).length} migrations`);

  // 213 -> pre-fix merchant -> #106's 10 (hosted staging state) -> added.
  const up = await fresh("threadflo_reconcile_from213");
  await applyFullChain(up, { root: await chainAt(base213, f213) });
  const group = randomUUID(), entity = randomUUID(), loc = randomUUID(), design = randomUUID(), olive = randomUUID(), rust = randomUUID();
  const ins = async (table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row);
    await up.query(`insert into ${table}(${cols.join(",")}) values (${cols.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(row));
  };
  await ins("business_groups", { id: group, name: "Synthetic Reconcile Caps" });
  await ins("company_entities", { id: entity, business_group_id: group, name: "Synthetic Reconcile Caps" });
  await ins("inventory_locations", { id: loc, company_entity_id: entity, business_group_id: group, name: "Main Store Floor" });
  for (const [id, title, parent, colour] of [[design, "Trail Cap", null, null], [olive, "Trail Cap Olive", design, "Olive"], [rust, "Trail Cap Rust", design, "Rust"]] as const)
    await ins("products", { id, business_group_id: group, title, status: "active", parent_product_id: parent, color: colour, metadata: colour ? { colour } : {} });
  const units = [
    { colour: "Olive", qty: 8, barcode: null }, { colour: " olive ", qty: 1, barcode: "UF-RECONCILE-0001" },
    { colour: "Rust", qty: 6, barcode: null }, { colour: "", qty: 2, barcode: null }, { colour: "Teal", qty: 3, barcode: null },
  ].map((u) => ({ ...u, id: randomUUID() }));
  for (const u of units) {
    await ins("inventory_units", { id: u.id, product_id: design, location_id: loc, company_entity_id: entity, quantity: u.qty, status: "in_stock", barcode: u.barcode,
      metadata: { pieceColour: u.colour, ...(u.barcode ? { physicalIdentityVersion: "1" } : {}) } });
    // Historical purchase inflow on the design, as the pre-fix receipt recorded it.
    await ins("inventory_movements", { business_group_id: group, product_id: design, to_entity_id: entity, to_location_id: loc, movement_type: "inward",
      quantity: u.qty, reason: "Historical receipt", related_entity_type: "synthetic_receipt", related_entity_id: u.id });
  }
  await apply(up, staged);
  const unitsOf = async () => (await up.query(`select id, product_id, quantity::text q, status, barcode, metadata - 'updatedAt' m from inventory_units where company_entity_id=$1 order by id`, [entity])).rows;
  const movesOf = async () => (await up.query(`select id, product_id, movement_type, quantity::text q, related_entity_type, (to_location_id is not null) inflow from inventory_movements where business_group_id=$1 order by id`, [group])).rows;
  const units223 = await unitsOf(), moves223 = await movesOf();
  const before223Cal = await calendar(up);
  assert(before223Cal.every((r) => r.utc), "223 state still compares some dates with the UTC calendar");

  await apply(up, added);
  const units225 = await unitsOf(), moves225 = await movesOf();
  assert.deepEqual(units225, units223, "added migrations leave every unit's id, owner, quantity, status and barcode unchanged");
  const ids223 = new Set(moves223.map((m) => m.id));
  assert(moves223.every((m) => moves225.some((n) => n.id === m.id && n.q === m.q && n.product_id === m.product_id)), "historical movements unchanged");
  const newMoves = moves225.filter((m) => !ids223.has(m.id));
  assert(newMoves.every((m) => m.product_id === design && !m.inflow && m.related_entity_type === "colourway_reassignment"), "only design-side reassignment outflows added");
  assert.equal(newMoves.reduce((s, m) => s + Number(m.q), 0), 15, "design outflow equals the 15 reassigned units");
  const reconciles = async (id: string) => {
    const onHand = Number((await up.query(`select coalesce(sum(quantity),0) q from inventory_units where product_id=$1 and status in ('in_stock','damaged')`, [id])).rows[0].q);
    const signed = Number((await up.query(`select coalesce(sum(case when to_location_id is not null then quantity else -quantity end),0) q from inventory_movements where product_id=$1`, [id])).rows[0].q);
    return [onHand, signed];
  };
  for (const [name, id] of [["Olive", olive], ["Rust", rust], ["design", design]] as const) {
    const [onHand, signed] = await reconciles(id);
    assert.equal(onHand, signed, `${name}: on-hand equals signed movements`);
  }
  const again = (await up.query(`select public.reassign_colourway_stock($1) r`, [group])).rows[0].r;
  assert.equal(again.moved, 0, "repeat backfill moves nothing");
  assert.deepEqual(await movesOf(), moves225, "repeat backfill adds no movement");
  const [olive9, rust6] = [units225.filter((u) => u.product_id === olive).reduce((s, u) => s + Number(u.q), 0), units225.filter((u) => u.product_id === rust).reduce((s, u) => s + Number(u.q), 0)];
  console.log(`PASS 213 -> 223 -> branch: Olive ${olive9}, Rust ${rust6}; units byte-identical across the added migrations; ${moves223.length} historical movements kept; ${newMoves.length} design outflows (15 units) added once; on-hand equals movements for design and colourways; repeat moved 0`);

  // 223 straight from #106.
  const s223 = await fresh("threadflo_reconcile_from223");
  await applyFullChain(s223, { root: await chainAt(base223, f223) });
  await apply(s223, added);
  console.log("PASS 223 -> branch");

  const [a, b, c] = [await schema(freshDb), await schema(up), await schema(s223)];
  for (const [label, other] of [["213 upgrade", b], ["223 upgrade", c]] as const) {
    const onlyFresh = a.filter((k) => !other.includes(k)), onlyUp = other.filter((k) => !a.includes(k));
    assert.deepEqual({ onlyFresh, onlyUp }, { onlyFresh: [], onlyUp: [] }, `${label} schema equals fresh schema`);
  }
  const cal = await calendar(freshDb);
  assert(cal.every((r) => !r.utc), "fresh calendar functions no longer use current_date");
  assert.deepEqual(await calendar(up), cal); assert.deepEqual(await calendar(s223), cal);
  console.log(`PASS schema parity: ${a.length} functions, columns, triggers, indexes and policies identical (fresh, 213 upgrade, 223 upgrade); calendar functions and ACLs identical`);
  for (const db of [freshDb, up, s223]) await db.end();
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
