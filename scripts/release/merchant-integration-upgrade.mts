/**
 * Upgrade rehearsal for the merchant pilot integration branch.
 * 1. Fresh: replay this checkout's whole migration chain on an empty loopback database.
 * 2. Upgrade: replay the candidate's chain (568c5b5c), seed legacy colourway stock on a
 *    design (Olive, Rust, a blank label and a barcoded piece), then apply only the
 *    migrations this branch adds, in filename order.
 * Asserts the added migrations sort after every candidate migration, the backfill moves
 * only unambiguous stock, quantities and barcodes are preserved, a second backfill call
 * moves nothing, and the upgraded schema matches the fresh schema.
 *
 *   THREADFLO_UPGRADE_ADMIN_URL=postgres://postgres@127.0.0.1:55497/postgres \
 *   node --import tsx scripts/release/merchant-integration-upgrade.mts [--candidate=568c5b5c]
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { applyFullChain } from "../full-chain-schema.mjs";

const candidate = process.argv.find((a) => a.startsWith("--candidate="))?.split("=")[1] || "568c5b5c";
const admin = new URL(process.env.THREADFLO_UPGRADE_ADMIN_URL || "");
assert(["127.0.0.1", "localhost"].includes(admin.hostname), "loopback PostgreSQL required");
const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8" });
const urlFor = (name: string) => Object.assign(new URL(admin), { pathname: "/" + name }).toString();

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

async function main() {
  const candidateFiles = git("ls-tree", "--name-only", candidate, "supabase/migrations/").trim().split("\n")
    .map((p) => p.split("/").pop()!).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  const branchFiles = (await readdir("supabase/migrations")).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  const added = branchFiles.filter((f) => !candidateFiles.includes(f));
  assert.deepEqual(candidateFiles.filter((f) => !branchFiles.includes(f)), [], "no candidate migration removed");
  for (const f of candidateFiles)
    assert.equal(await readFile(`supabase/migrations/${f}`, "utf8"), git("show", `${candidate}:supabase/migrations/${f}`), `${f} unchanged`);
  assert(added.every((f) => f > candidateFiles[candidateFiles.length - 1]), "added migrations sort after the candidate chain");
  console.log(`ordering: ${candidateFiles.length} candidate migrations unchanged; added in order: ${added.join(", ")}`);

  // Fresh install of this branch.
  const freshDb = await fresh("threadflo_upgrade_fresh");
  const applied = await applyFullChain(freshDb);
  console.log(`PASS fresh install: ${applied.length} migrations`);

  // Candidate chain in a temporary root.
  const root = await mkdtemp(join(tmpdir(), "threadflo-candidate-"));
  await mkdir(join(root, "supabase/migrations"), { recursive: true });
  for (const f of candidateFiles) await writeFile(join(root, "supabase/migrations", f), git("show", `${candidate}:supabase/migrations/${f}`));
  const up = await fresh("threadflo_upgrade_existing");
  await applyFullChain(up, { root });

  // Legacy merchant: Trail Cap design with Olive and Rust colourways, pre-fix stock on the design.
  const group = randomUUID(), entity = randomUUID(), loc = randomUUID(), design = randomUUID(), olive = randomUUID(), rust = randomUUID();
  const ins = async (table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row);
    await up.query(`insert into ${table}(${cols.join(",")}) values (${cols.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(row));
  };
  const required = async (table: string) => (await up.query(
    `select column_name, data_type from information_schema.columns where table_schema='public' and table_name=$1 and is_nullable='NO' and column_default is null`, [table])).rows;
  console.log("required columns:", JSON.stringify({ business_groups: await required("business_groups"), company_entities: await required("company_entities"), inventory_locations: await required("inventory_locations"), products: await required("products"), inventory_units: await required("inventory_units") }));
  await ins("business_groups", { id: group, name: "Synthetic Upgrade Caps" });
  await ins("company_entities", { id: entity, business_group_id: group, name: "Synthetic Upgrade Caps" });
  await ins("inventory_locations", { id: loc, company_entity_id: entity, business_group_id: group, name: "Main Store Floor" });
  for (const [id, title, parent, colour] of [[design, "Trail Cap", null, null], [olive, "Trail Cap Olive", design, "Olive"], [rust, "Trail Cap Rust", design, "Rust"]] as const)
    await ins("products", { id, business_group_id: group, title, status: "active", parent_product_id: parent, color: colour, metadata: colour ? { colour } : {} });
  const units: { id: string; colour: string; qty: number; barcode: string | null }[] = [
    { id: randomUUID(), colour: "Olive", qty: 8, barcode: null },
    { id: randomUUID(), colour: " olive ", qty: 1, barcode: "UF-UPGRADE-0001" },
    { id: randomUUID(), colour: "Rust", qty: 6, barcode: null },
    { id: randomUUID(), colour: "", qty: 2, barcode: null },
    { id: randomUUID(), colour: "Teal", qty: 3, barcode: null },
  ];
  for (const u of units)
    await ins("inventory_units", { id: u.id, product_id: design, location_id: loc, company_entity_id: entity, quantity: u.qty, status: "in_stock", barcode: u.barcode,
      metadata: { pieceColour: u.colour, ...(u.barcode ? { physicalIdentityVersion: "1" } : {}) } });
  const before = (await up.query(`select sum(quantity)::numeric q from inventory_units where company_entity_id=$1`, [entity])).rows[0].q;

  for (const f of added) {
    try { await up.query(await readFile(`supabase/migrations/${f}`, "utf8")); }
    catch (e) { throw Error(`${f}: ${(e as Error).message}`); }
    console.log(`applied ${f}`);
  }

  const rows = (await up.query(`select id, product_id, quantity::numeric q, barcode, metadata from inventory_units where company_entity_id=$1`, [entity])).rows;
  const by = new Map(rows.map((r) => [r.id, r]));
  const owner = (i: number) => by.get(units[i].id).product_id;
  assert.equal(owner(0), olive); assert.equal(owner(1), olive); assert.equal(owner(2), rust);
  assert.equal(owner(3), design); assert.equal(by.get(units[3].id).metadata.colourwayReview, "no_colour");
  assert.equal(owner(4), design); assert.equal(by.get(units[4].id).metadata.colourwayReview, "ambiguous_or_unmatched");
  assert.equal(by.get(units[1].id).barcode, "UF-UPGRADE-0001", "barcode identity preserved");
  const after = (await up.query(`select sum(quantity)::numeric q from inventory_units where company_entity_id=$1`, [entity])).rows[0].q;
  assert.equal(String(after), String(before), "total quantity preserved");
  // Each reassigned row is recorded as an inflow on its colourway; from 20261212090000 the design-side outflow too.
  const moves = (await up.query(`select product_id, (to_location_id is not null) inflow, sum(quantity)::numeric q from inventory_movements
    where business_group_id=$1 and related_entity_type='colourway_reassignment' group by 1, 2`, [group])).rows;
  const inflow = Object.fromEntries(moves.filter((m) => m.inflow).map((m) => [m.product_id, Number(m.q)]));
  const outflow = Object.fromEntries(moves.filter((m) => !m.inflow).map((m) => [m.product_id, Number(m.q)]));
  assert.deepEqual(inflow, { [olive]: 9, [rust]: 6 }, "colourway inflow per reassigned row");
  if (added.some((f) => f >= "20261212090000")) assert.deepEqual(outflow, { [design]: 15 }, "matching design outflow");
  const net = (id: string) => (inflow[id] || 0) - (outflow[id] || 0);
  const onHand = async (id: string) => Number((await up.query(`select coalesce(sum(quantity),0)::numeric q from inventory_units where product_id=$1 and status='in_stock'`, [id])).rows[0].q);
  assert.equal(net(olive), (await onHand(olive))); assert.equal(net(rust), (await onHand(rust)));
  const again = (await up.query(`select public.reassign_colourway_stock($1) r`, [group])).rows[0].r;
  assert.equal(again.moved, 0, "repeat backfill moves nothing");
  assert.equal(again.needsReview, 2);
  console.log(`PASS upgrade: Olive 9, Rust 6 reassigned, colourway inflows and design outflows reconcile with units; 5 on design held for review (2 rows); total ${after} unchanged; barcode kept; repeat call moved 0`);

  const [a, b] = [await schema(freshDb), await schema(up)];
  const onlyFresh = a.filter((k) => !b.includes(k)), onlyUp = b.filter((k) => !a.includes(k));
  assert.deepEqual({ onlyFresh, onlyUp }, { onlyFresh: [], onlyUp: [] }, "upgraded schema equals fresh schema");
  console.log(`PASS schema parity: ${a.length} functions, columns, triggers, indexes and policies identical after fresh install and upgrade`);
  await freshDb.end(); await up.end();
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
