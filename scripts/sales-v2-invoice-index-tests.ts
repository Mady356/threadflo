import assert from "node:assert/strict";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";

async function main() {
  const db = await salesV2FinancialFixture();
  try {
    // Original fictional issued sources. This read test does not purport to
    // issue stock or attest new payments; write/replay tests run separately.
    for (let i = 0; i < 26; i++) {
      const visit = id(18000 + i),
        sale = id(18100 + i),
        doc = {
          id: visit,
          status: "confirmed",
          document: {
            h: {
              customer_name: `Fictional customer ${i}`,
              sale_type: "Wholesale",
              date: "2026-11-01",
              due_date: "2026-11-30",
            },
            lines: [{ id: id(18200 + i), name: "Cotton kurta", qty: 1 }],
          },
        };
      await db.query(
        "insert into sale_entries(id,business_group_id,company_entity_id,invoice_number,total,status) values($1,$2,$3,$4,100,'confirmed')",
        [sale, id(2), id(3), `SI-F${i}`],
      );
      await db.query(
        "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,total,paid,created_at,status,sale_id) values($1,$2,$3,$4,$5,$6,$7,100,$8,$9,'confirmed',$10)",
        [
          visit,
          id(1),
          id(2),
          id(3),
          id(5),
          id(9),
          doc,
          i ? 100 : 0,
          `2026-11-01T12:00:${String(i).padStart(2, "0")}Z`,
          sale,
        ],
      );
      await db.query(
        "update sale_entries set sales_visit_id=$1 where id=$2",
        [visit, sale],
      );
    }
    await db.query(
      "insert into sale_entries(business_group_id,company_entity_id,invoice_number,customer_name,total,status) values($1,$2,'EXTERNAL-F1','Earlier source customer',500,'confirmed')",
      [id(2), id(3)],
    );
    await db.query(
      "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document) values($1,$2,$3,$4,$5,$6,'{}')",
      [id(18999), id(1), id(2), id(3), id(5), id(9)],
    );
    const read = async (
      filter = "All",
      offset = 0,
      query = "",
      actor = id(9),
      entity = id(3),
    ) =>
      (
        await db.query<any>(
          "select sales_v2_invoice_index($1,$2,$3,$4,$5,$6,$7,20) result",
          [actor, id(1), id(2), entity, filter, query, offset],
        )
      ).rows[0].result;
    const before = (
      await db.query<any>(
        "select (select count(*) from sales_visit_events) events,(select count(*) from sales_receipts) receipts,(select count(*) from inventory_movements) moves",
      )
    ).rows[0];
    const all = await read();
    assert.equal(all.total, 26);
    assert.equal(all.invoices.length, 20);
    assert.deepEqual(all.counts, { All: 26, Outstanding: 1, Paid: 25 });
    assert.equal(all.outstandingTotal, 100);
    assert.equal(all.legacy.length, 1);
    assert(
      !all.invoices.some((row: any) => row.id === id(18000)),
      "Oldest unpaid source is beyond the first All page",
    );
    const due = await read("Outstanding");
    assert.equal(due.total, 1);
    assert.equal(due.invoices[0].id, id(18000));
    assert.equal(due.invoices[0].balance_due, 100);
    assert.equal(due.legacy.length, 0);
    assert.equal((await read("Paid")).total, 25);
    assert.equal((await read("All", 20)).invoices.length, 6);
    assert.equal((await read("All", 0, "SI-F0")).invoices[0].id, id(18000));
    assert.equal(
      (await read("All", 0, "EXTERNAL-F1")).legacy[0].invoice_number,
      "EXTERNAL-F1",
    );
    for (const term of ["%", "_", "' OR 1=1 --"])
      assert.equal(
        (await read("All", 0, term)).total,
        0,
        "Search input is literal data",
      );
    assert(
      !JSON.stringify(all).includes('"document"'),
      "List DTO does not expose measurements/private visit context",
    );
    await assert.rejects(read("Completed"), /invoice_filter_invalid/);
    await assert.rejects(
      read("All", 0, "x".repeat(121)),
      /invoice_search_too_long/,
    );
    await assert.rejects(read("All", 0, "", id(19999)), /scope|denied/);
    await assert.rejects(read("All", 0, "", id(9), id(19998)), /scope|denied/);
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'public.sales_v2_invoice_index(uuid,uuid,uuid,uuid,text,text,integer,integer)','EXECUTE') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from sales_visit_events) events,(select count(*) from sales_receipts) receipts,(select count(*) from inventory_movements) moves",
        )
      ).rows[0],
      before,
    );
    console.log(
      `PASS ${db.native ? "native PostgreSQL" : "PGlite"} invoice index: confirmed sources only, filters before 20-row pagination, global corrected-balance projection, literal search, legacy references separate, tenant/actor/default-deny, minimal DTO and no money/stock writes.`,
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
