import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
const url = process.env.THREADFLO_PASSPORT_TEST_DATABASE_URL || "";
const parsed = new URL(url);
if (
  !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
  !/^\/threadflo_passport_test_item_master_[a-z0-9_]+$/.test(parsed.pathname)
)
  throw Error("Use an isolated Item Master fixture database.");
const id = (n: number) =>
  `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: url });
  try {
    if (process.argv.includes("--setup")) {
      // Add fields to the deliberately minimal, fictional passport fixture only.
      await db.query(`alter table company_entities add column business_group_id uuid,add column name text;
  alter table products add column sku text,add column parent_product_id uuid,add column status text default 'active',add column supplier_id uuid,add column product_type text,add column source_type text,add column created_by uuid,add column updated_at timestamptz default now();
  alter table inventory_units add column selling_price numeric;
  update company_entities set business_group_id='${id(3)}',name='Main Store branch';
  update products set metadata='{"unit":"pcs","gst_inclusive_retail_rate":9900,"supplier_item_code":"RTS10"}'::jsonb;
  create table item_master_test_historical_invoice(product_id uuid,price numeric,cost numeric);
  insert into item_master_test_historical_invoice values('${id(6)}',9500,4000);`);
      await db.query(
        await readFile(
          "supabase/migrations/056_item_master_catalogue.sql",
          "utf8",
        ),
      );
    }
    const context = async (product = id(6)) =>
      (
        await db.query("select item_master_context($1,$2,$3,$4) as data", [
          id(2),
          id(3),
          id(4),
          product,
        ])
      ).rows[0].data;
    const command = async (
      request: Record<string, unknown>,
      operation = randomUUID(),
    ) =>
      (
        await db.query(
          "select item_master_command($1,$2,$3,$4,$5,$6) as data",
          [id(2), id(3), id(1), id(4), operation, request],
        )
      ).rows[0].data;
    const original = await context();
    assert.equal(original.code, "KS-1023-MR");
    assert.equal(original.aliases[0].code, "RTS10");
    const beforeUnits = (
      await db.query("select * from inventory_units order by id")
    ).rows;
    const beforeHistory = (
      await db.query("select * from item_master_test_historical_invoice")
    ).rows;
    const directory = (
      await db.query("select item_master_directory($1,$2,$3,$4,0) as data", [
        id(3),
        id(4),
        "RTS10",
        "",
      ])
    ).rows[0].data;
    assert.equal(directory.rows.length, 1);
    assert.equal(directory.rows[0].id, id(6));
    assert.equal(directory.rows[0].available, 16);
    const unrelated = (
      await db.query("select item_master_directory($1,$2,$3,$4,0) as data", [
        id(99),
        id(4),
        "",
        "",
      ])
    ).rows[0].data;
    assert.equal(unrelated.rows.length, 0);
    const request = {
        action: "create",
        title: "Cotton textile — isolated QA",
        category: "fabric",
        unit: "m",
        parent: null,
      },
      operation = randomUUID();
    const [created, replayed] = await Promise.all([
      command(request, operation),
      command(request, operation),
    ]);
    assert.equal(created.id, replayed.id);
    await assert.rejects(
      command({ ...request, title: "Changed payload" }, operation),
      /catalogue_operation_changed/,
    );
    const provisional = await context(created.id);
    assert.equal(provisional.code, "");
    assert.equal(provisional.barcode, null);
    assert.equal(provisional.price.amount, null);
    assert.equal(
      (
        await db.query(
          "select count(*)::int as n from inventory_units where product_id=$1",
          [created.id],
        )
      ).rows[0].n,
      0,
    );
    const variant = await command({
      ...request,
      title: "Alternate textile — isolated QA",
      parent: created.id,
    });
    assert.equal((await context(variant.id)).variants.length, 2);
    assert.equal((await context(created.id)).variants.length, 2);
    const revision = original.price.revision,
      priceOp = randomUUID(),
      priceRequest = {
        action: "price",
        product: id(6),
        amount: 10000,
        revision,
      };
    const result = await command(priceRequest, priceOp);
    assert.deepEqual(await command(priceRequest, priceOp), result);
    await assert.rejects(
      command({ ...priceRequest, amount: 11000 }),
      /catalogue_conflict/,
    );
    assert.equal((await context()).price.amount, 10000);
    assert.deepEqual(
      (await db.query("select * from inventory_units order by id")).rows,
      beforeUnits,
    );
    assert.deepEqual(
      (await db.query("select * from item_master_test_historical_invoice"))
        .rows,
      beforeHistory,
    );
    await db.query("update inventory_units set selling_price=123 where id=$1", [
      id(10),
    ]);
    assert.equal((await context()).price.editable, false);
    await assert.rejects(
      command({ ...priceRequest, revision: revision + 1 }),
      /catalogue_price_scope/,
    );
    await db.query(
      "update inventory_units set selling_price=null where id=$1",
      [id(10)],
    );
    assert.equal((await context()).code, original.code);
    const grants = (
      await db.query(
        "select has_function_privilege('authenticated','item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb)','execute') as allowed",
      )
    ).rows[0];
    assert.equal(grants.allowed, false);
    const competingRevision = (await context()).price.revision;
    const competing = await Promise.allSettled([
      command({
        action: "price",
        product: id(6),
        amount: 10000,
        revision: competingRevision,
      }),
      command({
        action: "price",
        product: id(6),
        amount: 10001,
        revision: competingRevision,
      }),
    ]);
    assert.equal(competing.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(competing.filter((r) => r.status === "rejected").length, 1);
    await assert.rejects(
      db.query("select item_master_command($1,$2,$3,$4,$5,$6)", [
        id(2),
        id(3),
        id(1),
        id(99),
        operation,
        request,
      ]),
      /catalogue_operation_changed/,
    );
    console.log(
      "PASS real PostgreSQL concurrent creation/replay, retained product identity, tenant filtering, alias search, no-stock creation, explicit variants, concurrent price CAS/replay, cross-branch replay refusal, override refusal, unchanged invoices/costs/units/codes and restricted RPC grants.",
    );
  } finally {
    await db.end();
  }
}
void main();
