/** Disposable loopback fixture only. Never points at hosted/staging/customer data. */
import { Pool } from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import {
  retailPurchaseFixture,
  addRetailSalesFixture,
} from "./retail-test-fixture";
const url = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "";
const parsed = new URL(url);
if (
  !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
  parsed.pathname !== "/threadflo_sales_20261001" ||
  parsed.port !== "55491"
)
  throw Error("Explicit new disposable Sales cluster required.");
const db = new Pool({ connectionString: url, max: 2 });
const asFixture = {
  exec: (sql: string) => db.query(sql),
  query: (sql: string, params?: unknown[]) => db.query(sql, params),
} as unknown as PGlite;
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  try {
    const existing = await db.query(
      "select to_regclass('public.sales_orders') t",
    );
    if (existing.rows[0].t) {
      if (!process.argv.includes("--refresh-functions"))
        throw Error("Fixture already installed; refusing to overwrite it.");
      const directory = (
        await db.query("select current_setting('data_directory') path")
      ).rows[0].path;
      if (
        directory !== "/private/tmp/threadflo-sales-completion-pg.vQ3YX2/data"
      )
        throw Error("Unexpected fixture directory.");
      const sql = await readFile(
        "supabase/migrations/20261119083811_sales_order_actual_items.sql",
        "utf8",
      );
      for (const name of [
        "sales_order_same_unit",
        "protect_invoiced_order_reference",
        "protect_sales_order_invoice_source",
        "sales_order_fulfilment_state",
        "sales_order_match_command",
        "sales_visit_command",
      ]) {
        const start = sql.indexOf(`create function public.${name}(`),
          end = sql.indexOf(
            name === "sales_order_same_unit" ? "$$;" : "end $$;",
            start,
          );
        if (start < 0 || end < 0)
          throw Error("Fixture function boundary changed.");
        await db.query(
          sql
            .slice(start, end + (name === "sales_order_same_unit" ? 3 : 7))
            .replace("create function", "create or replace function"),
        );
      }
      for (const line of sql
        .split("\n")
        .filter((line) =>
          /^(revoke all on function|grant execute on function)/.test(line),
        ))
        await db.query(line);
      const exists = await db.query(
        "select 1 from pg_trigger where tgname='protect_invoiced_order_reference'",
      );
      if (!exists.rowCount)
        await db.query(
          "create trigger protect_invoiced_order_reference before update on public.sales_orders for each row execute function public.protect_invoiced_order_reference()",
        );
      const sourceTrigger = await db.query(
        "select 1 from pg_trigger where tgname='protect_sales_order_invoice_source'",
      );
      if (!sourceTrigger.rowCount)
        await db.query(
          "create trigger protect_sales_order_invoice_source before insert or update on public.sales_visits for each row execute function public.protect_sales_order_invoice_source()",
        );
      console.log(
        "PASS refreshed local fixture functions without deleting records.",
      );
      return;
    }
    await retailPurchaseFixture(asFixture);
    await addRetailSalesFixture(asFixture);
    for (const file of [
      "087_reviewed_gst",
      "092_sales_order_demand",
      "20261119083811_sales_order_actual_items",
    ])
      await db.query(await readFile(`supabase/migrations/${file}.sql`, "utf8"));
    await db.query(
      "alter table company_entities add column legal_name text,add column gstin text,add column address text; alter table customers add column metadata jsonb default '{}'::jsonb;",
    );
    await db.query("insert into businesses values($1)", [id(2)]);
    await db.query("insert into business_groups values($1,$2)", [id(3), id(2)]);
    await db.query("insert into user_profiles values($1,$2,'owner')", [
      id(1),
      id(2),
    ]);
    await db.query(
      "insert into company_entities(id,business_group_id,name,legal_name,gstin,address,gst_registration_review) values($1,$2,'Local API fixture','Local API fixture','27AAACF1234A1Z3','1 Fictional Road',$3)",
      [
        id(4),
        id(3),
        {
          gstin: "27AAACF1234A1Z3",
          kind: "regular",
          reviewedOn: "2026-09-01",
          turnoverByYear: { 2025: 0 },
        },
      ],
    );
    await db.query("insert into inventory_locations values($1,$2,'store')", [
      id(5),
      id(4),
    ]);
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'API fixture customer','')",
      [id(6), id(3)],
    );
    await db.query(
      "insert into products(id,business_group_id,sku,title,status,product_type,metadata,internal_code,current_entity_id) values($1,$2,'ACTUAL-API','Actual supplied article','active','item',$3,'ACTUAL-API',$4)",
      [
        id(7),
        id(3),
        {
          unit: "pcs",
          business_product_code: "ACTUAL-API",
          gst_inclusive_retail_rate: 100,
        },
        id(4),
      ],
    );
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,metadata,selling_price) values($1,$2,$3,$4,3,'in_stock','{\"unit\":\"pcs\"}',100)",
      [id(8), id(7), id(4), id(5)],
    );
    const profile = {
      id: id(10),
      effectiveFrom: "2017-07-01",
      status: "approved",
      hsn: "620442",
      description: "Fictional local test garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Isolated test",
      evidence: "Fictional fixture only; not a production tax classification.",
    };
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(3),
      id(7),
      profile,
    ]);
    console.log(
      "PASS isolated native PostgreSQL Sales fixture installed. No hosted database accessed.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
