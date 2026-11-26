/**
 * Proves docs/release/preflight-readonly.sql detects every data condition that would make the release migrations
 * fail, BEFORE they run. Each case starts from a template at the schema state just before
 * 20261123084953_sales_v2_production_junction.sql, seeds representative legacy rows (triggers suspended, as for
 * historical data), checks the preflight, then runs the real migration.
 * Usage: PREFLIGHT_TEST_PG=postgres://postgres@127.0.0.1:<port> node --import tsx scripts/release/preflight-tests.ts
 * Requires the template database threadflo_production_isolated_preflight_tpl (built by this script if absent).
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { PLATFORM_SCAFFOLD } from "../full-chain-schema.mjs";

const PG = process.env.PREFLIGHT_TEST_PG || "postgres://postgres@127.0.0.1:55497";
assert.match(new URL(PG).hostname, /^(127\.0\.0\.1|localhost)$/);
const TEMPLATE = "threadflo_production_isolated_preflight_tpl", CASE = "threadflo_production_isolated_preflight_case";
const BACKFILL = "20261123084953_sales_v2_production_junction.sql";
const connect = async (db: string) => { const c = new Client({ connectionString: `${PG}/${db}` }); await c.connect(); return c; };

async function ensureTemplate() {
  const admin = await connect("postgres");
  try {
    if ((await admin.query("select 1 from pg_database where datname=$1", [TEMPLATE])).rowCount) return;
    await admin.query(`create database ${TEMPLATE}`);
  } finally { await admin.end(); }
  const db = await connect(TEMPLATE);
  try {
    await db.query(PLATFORM_SCAFFOLD);
    for (const f of (await readdir("supabase/migrations")).filter((f) => /^\d+_.*\.sql$/.test(f)).sort().filter((f) => f < BACKFILL)) {
      let s = await readFile(`supabase/migrations/${f}`, "utf8");
      if (f.startsWith("016_")) s = s.replace(/create extension if not exists vector with schema extensions;/, "");
      await db.query(s);
    }
  } finally { await db.end(); }
}

type Mutate = (ctx: { item: any; order: any; db: Client; ids: Record<string, string> }) => Promise<void> | void;
async function scenario(name: string, mutate: Mutate | null, expect: Record<string, number>, migration: "passes" | "fails" | null = "passes", backfillOverride?: string) {
  const admin = await connect("postgres");
  await admin.query(`drop database if exists ${CASE} with (force)`); await admin.query(`create database ${CASE} template ${TEMPLATE}`); await admin.end();
  const db = await connect(CASE);
  try {
    const ids = Object.fromEntries(["business", "group", "entity", "otherEntity", "customer", "user", "so", "line", "po", "item"].map((k) => [k, randomUUID()]));
    await db.query("set session_replication_role = replica"); // legacy rows predate today's triggers/FKs
    await db.query("insert into businesses(id,name) values($1,'Fictional preflight')", [ids.business]);
    await db.query("insert into business_groups(id,name,auth_business_id) values($1,'Fictional preflight',$2)", [ids.group, ids.business]);
    await db.query("insert into company_entities(id,name,business_group_id) values($1,'Branch',$2),($3,'Other branch',$2)", [ids.entity, ids.group, ids.otherEntity]);
    await db.query("insert into customers(id,name,business_group_id) values($1,'Fictional customer',$2)", [ids.customer, ids.group]);
    const order = { id: ids.so, lines: [{ id: ids.line, kind: "custom", fulfilment: "Make", quantity: 2, unit: "pcs", invoiced: 0, cancelled: 0 }] };
    const item = { id: ids.item, quantity: 2, unit: "pcs", description: "Fictional kurta",
      instructions: { sourceLineId: ids.line, sourceRevision: 1, sourceSnapshot: { sourceOrderId: ids.so, invoiced: 0 } } };
    const ctx = { item, order, db, ids, soEntity: ids.entity };
    if (mutate) await mutate(ctx);
    await db.query("insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by) values($1,$2,$3,$4,$5,'SO-1',1,'open',$6,$7)",
      [ids.so, ids.business, ids.group, (ctx as any).soEntity, ids.customer, order, ids.user]);
    await db.query("insert into production_orders(id,business_id,business_group_id,company_entity_id,document,revision,created_by) values($1,$2,$3,$4,$5,1,$6)",
      [ids.po, ids.business, ids.group, ids.entity, { items: (ctx as any).items ?? [item] }, (ctx as any).createdBy === null ? null : ids.user]);
    await db.query("set session_replication_role = origin");
    const pre = (await db.query(await readFile("docs/release/preflight-readonly.sql", "utf8"))).rows[0].preflight;
    const violations = Object.fromEntries(Object.entries(pre).filter(([k, v]) => k.endsWith("_violations") && Number(v) > 0).map(([k, v]) => [k, Number(v)]));
    assert.deepEqual(violations, expect, `${name}: preflight ${JSON.stringify(violations)}`);
    if (migration) {
      const run = db.query(backfillOverride ?? (await readFile(`supabase/migrations/${BACKFILL}`, "utf8")));
      if (migration === "passes") await run; else await assert.rejects(run, `${name}: migration should fail on this data`);
    }
    console.log(`PASS ${name}: preflight ${Object.keys(expect).length ? JSON.stringify(expect) : "clean"}; migration ${migration ?? "n/a"}`);
  } finally { await db.end(); }
}

async function main() {
  await ensureTemplate();
  await scenario("valid legacy allocation", null, {}, "passes");
  await scenario("source revision 0", ({ item }) => { item.instructions.sourceRevision = 0; }, { allocation_source_revision_violations: 1 }, "fails");
  await scenario("source revision beyond integer", ({ item }) => { item.instructions.sourceRevision = 3000000000; }, { allocation_source_revision_violations: 1 }, "fails");
  await scenario("non-numeric revision", ({ item }) => { item.instructions.sourceRevision = "first"; }, { allocation_numeric_cast_violations: 1 }, "fails");
  await scenario("zero quantity", ({ item }) => { item.quantity = 0; }, { allocation_quantity_violations: 1 }, "fails");
  await scenario("quantity above 1,000,000", ({ item }) => { item.quantity = 2000000; }, { allocation_quantity_violations: 1 }, "fails");
  await scenario("non-numeric quantity", ({ item }) => { item.quantity = "two"; }, { allocation_numeric_cast_violations: 1 }, "fails");
  await scenario("negative invoiced baseline", ({ item }) => { item.instructions.sourceSnapshot.invoiced = -1; }, { allocation_invoiced_baseline_violations: 1 }, "fails");
  await scenario("non-numeric invoiced baseline", ({ item }) => { item.instructions.sourceSnapshot.invoiced = "none"; }, { allocation_numeric_cast_violations: 1 }, "fails");
  await scenario("item id not a UUID", ({ item }) => { item.id = "item-1"; }, { allocation_uuid_violations: 1 }, "fails");
  await scenario("Sales Order in another entity", (c: any) => { c.soEntity = c.ids.otherEntity; }, { allocation_missing_or_foreign_order_violations: 1 }, "fails");
  await scenario("referenced Sales Order line missing", ({ order }) => { order.lines[0].id = randomUUID(); }, { allocation_missing_line_violations: 1 }, "fails");
  await scenario("duplicate item ids in one order", (c: any) => { c.items = [c.item, structuredClone(c.item)]; }, { allocation_duplicate_item_violations: 1 }, "fails");
  // The two new CHECK constraints: recreate production's pre-package state, add a legacy value, re-add the constraint.
  await scenario("legacy receipt mode", async ({ db }) => {
    await db.query("alter table sales_receipts drop constraint if exists sales_receipts_mode_check");
    await db.query("insert into sales_receipts(visit_id,event_id,amount,mode) values(gen_random_uuid(),gen_random_uuid(),1,'Cheque')");
  }, { sales_receipts_mode_violations: 1 }, "fails",
    "alter table public.sales_receipts add constraint sales_receipts_mode_check check(mode in ('Cash','UPI','Card','Bank transfer','Return credit','Refund','Advance applied'))");
  await scenario("legacy outbox kind", async ({ db, ids }) => {
    await db.query("alter table bridge_financial_outbox drop constraint bridge_financial_outbox_kind_check");
    await db.query("insert into bridge_financial_outbox(business_id,connection_id,connection_scope,kind,record_id,snapshot) values($1,gen_random_uuid(),'x','invoice',gen_random_uuid(),'{}')", [ids.business]);
  }, { bridge_outbox_kind_violations: 1 }, "fails",
    "alter table public.bridge_financial_outbox add constraint bridge_financial_outbox_kind_check check(kind in ('receipt','refund','supplier_payment','sales_return','purchase_return','purchase_adjustment'))");
  const admin = await connect("postgres"); await admin.query(`drop database if exists ${CASE} with (force)`); await admin.end();
  console.log("PASS release preflight: every invalid legacy condition is detected before the migration, which then fails on it");
}
void main().catch((e) => { console.error(e); process.exitCode = 1; });
