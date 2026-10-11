import assert from "node:assert/strict";
import {
  intelligenceLocalDB,
  closeIntelligenceDB,
} from "../lib/server/intelligence-database";
import { executeReport } from "../lib/server/intelligence-reports";
import { reportDefinition, resolvePeriod } from "../lib/intelligence/reports";
import { intelligenceRecord } from "../lib/server/intelligence-records";
import type { OperationalActor } from "../lib/server/operational/authz";
const id = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor: OperationalActor = {
  userId: id(1),
  businessId: id(2),
  businessGroupId: id(3),
  role: "owner",
  isDemo: true,
};
async function main() {
  const db = intelligenceLocalDB();
  assert(db, "Isolated local database required");
  const bounds = resolvePeriod(
    reportDefinition({ kind: "unsold", period: "last60" }),
    new Date("2026-10-10T12:00:00Z"),
    "Asia/Kolkata",
  );
  assert.equal(bounds.from, "2026-08-12");
  await assert.rejects(
    executeReport(actor, id(4), {
      kind: "unsold",
      period: "fixed",
      from: "2026-09-01",
      to: "2026-09-30",
    }),
    /coverage is incomplete/,
  );
  await assert.rejects(
    executeReport(actor, id(4), {
      kind: "unsold",
      period: "fixed",
      from: "2000-01-01",
      to: "2000-01-02",
    }),
    /coverage cannot be established/,
  );
  const sales = await db.query(
    "select id from sale_entries where company_entity_id=$1 limit 1",
    [id(4)],
  );
  const record = await intelligenceRecord(
    actor,
    id(4),
    "sale",
    sales.rows[0].id,
  );
  assert(record.label);
  assert.equal(record.kind, "sale");
  await assert.rejects(
    intelligenceRecord(
      { ...actor, businessGroupId: id(999) },
      id(4),
      "sale",
      record.id,
    ),
    /not available/,
  );
  const sold = id(801),
    unsold = id(802),
    held = id(803);
  try {
    for (const [product, title] of [
      [sold, "Sold fixture"],
      [unsold, "Unsold textile fixture"],
      [held, "Reserved fixture"],
    ])
      await db.query(
        "insert into products(id,title,status,business_group_id,current_entity_id) values($1,$2,$3,$4,$5)",
        [product, title, "active", id(3), id(4)],
      );
    // July fixtures have complete reconciled invoice lines; supply their missing
    // identity only for this test. Never touch operational/customer data.
    await db.query(
      "update sales_visit_lines set product_id=$1 where product_id is null and visit_id in (select sales_visit_id from sale_entries where company_entity_id=$2 and sale_date between $3 and $4)",
      [sold, id(4), "2026-07-01", "2026-07-31"],
    );
    for (const [product, status, unit, quantity] of [
      [sold, "in_stock", "pcs", 3],
      [unsold, "in_stock", "pcs", 4],
      [unsold, "in_stock", "metres", 2],
      [held, "reserved", "pcs", 9],
    ])
      await db.query(
        "insert into inventory_units(product_id,company_entity_id,status,quantity,metadata) values($1,$2,$3,$4,$5)",
        [product, id(4), status, quantity, JSON.stringify({ unit })],
      );
    const report = await executeReport(actor, id(4), {
      kind: "unsold",
      period: "fixed",
      from: "2026-07-01",
      to: "2026-07-31",
    });
    assert.equal(report.sources.length, 2);
    assert(report.sources.every((r) => r.id === unsold));
    assert.deepEqual(report.sources.map((r) => [r.unit, r.quantity]).sort(), [
      ["metres", 2],
      ["pcs", 4],
    ]);
    assert.equal(report.total, null, "Do not add incompatible units");
    console.log(
      "PASS unsold success: sold/reserved excluded; actual product IDs; units kept separate",
    );
  } finally {
    await db.query(
      "delete from inventory_units where product_id=any($1::uuid[])",
      [[sold, unsold, held]],
    );
    await db.query(
      "update sales_visit_lines set product_id=null where product_id=$1",
      [sold],
    );
    await db.query("delete from products where id=any($1::uuid[])", [
      [sold, unsold, held],
    ]);
  }
  console.log(
    "PASS redesign: 60-day bounds, incomplete/missing sales fail closed, exact sale attachment, tenant isolation",
  );
}
main()
  .finally(closeIntelligenceDB)
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
