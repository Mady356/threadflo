import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
async function main() {
  const db = new PGlite(),
    id = (n: number) =>
      `70000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
 create table purchase_entries(id uuid primary key,business_group_id uuid,company_entity_id uuid,supplier_id uuid,total numeric);
 create table products(id uuid primary key,business_group_id uuid);
 create table inventory_locations(id uuid,company_entity_id uuid);
 create table purchase_line_items(purchase_entry_id uuid,product_id uuid,quantity numeric,line_total numeric);
 create table inventory_units(id uuid default gen_random_uuid(),product_id uuid,company_entity_id uuid,location_id uuid,sku text,barcode text,quantity numeric,status text,cost_price numeric,created_at timestamptz default now(),updated_at timestamptz);
 create table production_jobs(product_id uuid,workspace jsonb,status text);
 create table sales_visits(id uuid,status text);create table sales_visit_lines(product_id uuid,visit_id uuid,handed numeric,returned numeric,quantity numeric);
 create table purchase_returns(id uuid default gen_random_uuid(),purchase_entry_id uuid,supplier_id uuid,reason text,status text,total_amount numeric,product_id uuid,quantity numeric);
 create table inventory_movements(business_group_id uuid,product_id uuid,from_location_id uuid,movement_type text,quantity numeric,reason text,related_entity_type text,related_entity_id uuid,authorized_by uuid,created_by uuid);
 create table accounting_transactions(business_group_id uuid,company_entity_id uuid,transaction_type text,related_entity_type text,related_entity_id uuid,transaction_date date,amount numeric,export_status text);`);
    await db.exec(
      await readFile(
        "supabase/migrations/015_fix_stock_delta_move.sql",
        "utf8",
      ),
    );
    await db.exec(
      await readFile(
        "supabase/migrations/046_purchase_return_safeguards.sql",
        "utf8",
      ),
    );
    await db.query("insert into products values($1,$2)", [id(1), id(2)]);
    await db.query("insert into purchase_entries values($1,$2,$3,$4,1050)", [
      id(3),
      id(2),
      id(4),
      id(5),
    ]);
    await db.query("insert into inventory_locations values($1,$2)", [
      id(6),
      id(4),
    ]);
    await db.query("insert into purchase_line_items values($1,$2,10,1050)", [
      id(3),
      id(1),
    ]);
    await db.query(
      "insert into inventory_units(product_id,company_entity_id,location_id,quantity,status) values($1,$2,$3,10,'reserved')",
      [id(1), id(4), id(6)],
    );
    await db.query(
      "insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,amount) values($1,$2,'purchase','purchase_entry',$3,1050)",
      [id(2), id(4), id(3)],
    );
    const reverse = (qty = 2, amount = 210, group = id(2)) =>
      db.query(
        "select commit_safe_purchase_return($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false)",
        [
          group,
          id(9),
          id(1),
          id(6),
          id(4),
          qty,
          id(3),
          id(5),
          "Reviewed supplier return",
          amount,
        ],
      );
    await assert.rejects(reverse(), /insufficient_stock/);
    assert.equal(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from purchase_returns",
        )
      ).rows[0].n,
      0,
    );
    await db.query("update inventory_units set status='in_stock'");
    await assert.rejects(reverse(2, 999), /credit_review_required/);
    await assert.rejects(reverse(2, 210, id(99)), /outside_business/);
    await db.query(
      "insert into production_jobs values($1,'{}','in_progress')",
      [id(1)],
    );
    await assert.rejects(reverse(), /active_obligations/);
    await db.query("update production_jobs set status='completed'");
    await reverse();
    assert.equal(
      Number(
        (
          await db.query<{ n: number }>(
            "select sum(quantity) n from inventory_units where status='in_stock'",
          )
        ).rows[0].n,
      ),
      8,
    );
    assert.equal(
      Number(
        (
          await db.query<{ amount: number }>(
            "select amount from accounting_transactions where transaction_type='return'",
          )
        ).rows[0].amount,
      ),
      210,
    );
    assert.equal(
      Number(
        (
          await db.query<{ n: number }>(
            "select count(*) n from accounting_transactions where transaction_type='purchase'",
          )
        ).rows[0].n,
      ),
      1,
      "Original accounting retained",
    );
    await assert.rejects(reverse(9, 945), /exceeds_remaining/);
    console.log(
      "PASS isolated SQL: reserved-stock rejection, rollback, credit validation, cross-business rejection, open-job blocking, stock return + credit, retained original accounting and remaining-quantity cap.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
