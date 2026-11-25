/** Explicit fictional prerequisites only. No SO/PRD/JI/JR/SI history is seeded. */
import assert from "node:assert/strict";
import { Pool } from "pg";
const connection = process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL || "",
  url = new URL(connection);
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_production_fixture_sales_bridge_[a-z0-9_]+$/.test(
      url.pathname,
    ),
);
export const bridgeId = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    assert.equal(
      Number(
        (
          await db.query("select count(*) n from businesses where id=$1", [
            bridgeId(2),
          ])
        ).rows[0].n,
      ),
      0,
      "Fixture prerequisite seed cannot be rerun over existing scope",
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select (select count(*) from production_jobs)+(select count(*) from sales_orders)+(select count(*) from sale_entries) n",
          )
        ).rows[0].n,
      ),
      0,
      "Workflow history must be empty before prerequisite seed",
    );
    await db.query("begin");
    await db.query(
      "alter table company_entities add column gstin text,add column address text,add column legal_name text",
    );
    await db.query("insert into businesses(id) values($1)", [bridgeId(2)]);
    await db.query(
      "insert into business_groups(id,auth_business_id) values($1,$2)",
      [bridgeId(3), bridgeId(2)],
    );
    await db.query(
      "insert into user_profiles(user_id,business_id,role) values($1,$2,'owner')",
      [bridgeId(1), bridgeId(2)],
    );
    const review = {
      gstin: "27AAACF1234A1Z3",
      kind: "regular",
      reviewedOn: "2026-11-01",
      turnoverByYear: {
        2017: 0,
        2018: 0,
        2019: 0,
        2020: 0,
        2021: 0,
        2022: 0,
        2023: 0,
        2024: 0,
        2025: 0,
        2026: 0,
      },
    };
    await db.query(
      "insert into company_entities(id,business_group_id,name,legal_name,gstin,address,gst_registration_review,entity_type) values($1,$2,'Fictional bridge studio','Fictional bridge studio','27AAACF1234A1Z3','Fictional reviewed Maharashtra address',$3,'store')",
      [bridgeId(4), bridgeId(3), review],
    );
    await db.query(
      "insert into inventory_locations(id,company_entity_id,name,location_type) values($1,$2,'Main Godown','store'),($3,$2,'Back Godown','warehouse')",
      [bridgeId(5), bridgeId(4), bridgeId(6)],
    );
    for (const [n, name] of [
      [10, "Fictional customer A"],
      [11, "Fictional customer B"],
    ] as const)
      await db.query(
        "insert into customers(id,business_group_id,name,phone,metadata) values($1,$2,$3,'','{}')",
        [bridgeId(n), bridgeId(3), name],
      );
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type,metadata) values($1,$2,'Fictional bridge Workshop','tailor','{\"workTypes\":[\"Stitching\"]}')",
      [bridgeId(12), bridgeId(3)],
    );
    for (const [n, name, stage, unit, code] of [
      [20, "Fictional cotton production input", "raw", "m", "RAW-BRIDGE"],
      [21, "Fictional custom lehenga", "finished", "pcs", "REF-LH12"],
    ] as const) {
      await db.query(
        "insert into products(id,business_group_id,sku,title,category,status,product_type,current_entity_id,internal_code,metadata) values($1,$2,$3,$4,'lehenga','active','item',$5,$3,$6)",
        [
          bridgeId(n),
          bridgeId(3),
          code,
          name,
          bridgeId(4),
          {
            unit,
            inventory_stage: stage,
            business_product_code: code,
            gst_inclusive_retail_rate: 1050,
            colour: "Maroon",
            size: "M",
          },
        ],
      );
    }
    const profile = {
      id: bridgeId(22),
      effectiveFrom: "2025-09-22",
      status: "approved",
      hsn: "620442",
      description: "Fictional reviewed woven cotton garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference:
        "Fictional fixture classification reviewed before any manufacture",
      evidence: "No merchant documents or production classifications inferred",
    };
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      bridgeId(3),
      bridgeId(21),
      profile,
    ]);
    await db.query(
      'insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,sku,barcode,cost_price,metadata) values($1,$2,$3,$4,20,\'in_stock\',\'RAW-BRIDGE\',\'RAW-FICTIONAL-01\',100,\'{"unit":"m","inventoryStage":"raw","ownership":"business"}\')',
      [bridgeId(23), bridgeId(20), bridgeId(4), bridgeId(5)],
    );
    await db.query("commit");
    console.log(
      "PASS fictional prerequisite seed: two customers, reviewed selling registration/classification, one worker, two locations,20m actual raw stock,zero finished stock and zero SO/PRD/JI/JR/SI histories.",
    );
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }
}
if (process.argv.includes("--seed"))
  void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
