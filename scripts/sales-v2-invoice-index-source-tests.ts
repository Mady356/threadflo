/** Read-projection proof with explicit fictional seeds. No invoice, adjustment,
 * payment or stock mutation is asserted as an application write in this suite. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { parseInvoiceIndex } from "../lib/threadflo/sales-invoice-index";
const migration =
  "supabase/migrations/20261124082744_sales_v2_invoice_index_adjustment_source.sql";
async function main() {
  const api = process.env.SOURCE_INDEX_API === "1";
  let db: {
    query: (sql: string, args?: any[]) => Promise<{ rows: any[] }>;
    close: () => Promise<void>;
  };
  let business: string,
    group: string,
    entity: string,
    actor: string,
    location: string;
  if (api) {
    const url = new URL(process.env.THREADFLO_SALES_TEST_DATABASE_URL || "");
    assert(
      ["localhost", "127.0.0.1"].includes(url.hostname) &&
        url.port === "55498" &&
        /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
    );
    const pool = new Pool({ connectionString: url.toString() });
    db = {
      query: (sql, args) => pool.query(sql, args),
      close: () => pool.end(),
    };
    const key = (n: number) =>
      `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    [actor, business, group, entity, location] = [1, 2, 3, 4, 5].map(key);
    assert(
      (
        await db.query(
          "select to_regprocedure('sales_v2_invoice_index_before_adjustment_source(uuid,uuid,uuid,uuid,text,text,integer,integer)') f",
        )
      ).rows[0].f,
      "Migration35 must already be installed on the isolated local fixture",
    );
  } else {
    const fixture = await salesV2FinancialFixture();
    db = fixture;
    if (
      !(
        await fixture.query<any>(
          "select to_regprocedure('sales_v2_invoice_index_before_adjustment_source(uuid,uuid,uuid,uuid,text,text,integer,integer)') f",
        )
      ).rows[0].f
    )
      await fixture.exec(await readFile(migration, "utf8"));
    [business, group, entity, actor, location] = [1, 2, 3, 9, 5].map(id);
  }
  try {
    const prefix = `Index35-${randomUUID()}`;
    const sourceIds: string[] = [];
    for (let n = 0; n < 26; n++) {
      const visit = randomUUID(),
        sale = randomUUID();
      sourceIds.push(visit);
      await db.query(
        "insert into sale_entries(id,business_group_id,company_entity_id,invoice_number,total,status) values($1,$2,$3,$4,100,'confirmed')",
        [sale, group, entity, `${prefix}-${n}`],
      );
      await db.query(
        "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,total,paid,created_at,status,sale_id) values($1,$2,$3,$4,$5,$6,$7,100,0,$8,'confirmed',$9)",
        [
          visit,
          business,
          group,
          entity,
          location,
          actor,
          {
            id: visit,
            status: "confirmed",
            document: {
              h: {
                customer_name: prefix,
                sale_type: "Wholesale",
                date: "2026-11-01",
                due_date: null,
              },
              lines: [{ id: randomUUID(), qty: 1 }],
            },
          },
          `2026-11-01T12:00:${String(n).padStart(2, "0")}Z`,
          sale,
        ],
      );
      await db.query("update sale_entries set sales_visit_id=$1 where id=$2", [
        visit,
        sale,
      ]);
    }
    async function adjustment(
      visit: string,
      revision: number,
      reference: string,
      date: string,
    ) {
      const event = randomUUID();
      await db.query(
        "insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id) values($1,$2,$3,'amount_correction','{}',$4)",
        [event, visit, business, actor],
      );
      await db.query(
        "insert into sales_amount_adjustments(id,business_id,business_group_id,company_entity_id,visit_id,source_revision,amount,balance_reduction,reference,accounting_date,reason,settlement,snapshot,created_by,created_at) values($1,$2,$3,$4,$5,$6,10,10,$7,'2026-11-01','Explicit fictional history seed','Balance adjustment','{}',$8,$9)",
        [
          event,
          business,
          group,
          entity,
          visit,
          revision,
          reference,
          actor,
          date,
        ],
      );
    }
    // Accounting/backdate is deliberately opposite revision chronology.
    await adjustment(
      sourceIds[25],
      1,
      "ADJ-FICTIONAL-OLD",
      "2026-11-20T10:00:00Z",
    );
    await adjustment(
      sourceIds[25],
      2,
      "ADJ-FICTIONAL-CURRENT",
      "2026-11-01T10:00:00Z",
    );
    await adjustment(
      sourceIds[0],
      1,
      "ADJ-FICTIONAL-OTHER-SOURCE",
      "2026-11-22T10:00:00Z",
    );
    const before = (
      await db.query(
        "select (select count(*) from sales_visit_events)::int events,(select count(*) from sales_receipts)::int receipts,(select count(*) from inventory_movements)::int moves,(select count(*) from sales_amount_adjustments)::int corrections",
      )
    ).rows[0];
    const read = async (offset = 0, who = actor, store = entity) =>
      (
        await db.query(
          "select sales_v2_invoice_index($1,$2,$3,$4,'All',$5,$6,20) result",
          [who, business, group, store, prefix, offset],
        )
      ).rows[0].result;
    const first = parseInvoiceIndex(await read(), "All"),
      second = parseInvoiceIndex(await read(20), "All");
    assert.equal(first.total, 26);
    assert.equal(first.invoices.length, 20);
    assert.equal(second.invoices.length, 6);
    assert.equal(first.invoices[0].id, sourceIds[25]);
    assert.equal(
      first.invoices[0].adjustment_reference,
      "ADJ-FICTIONAL-CURRENT",
      "Highest immutable source revision wins, not latest timestamp/backdated accounting date",
    );
    assert.equal(first.invoices[0].balance_due, 80);
    assert.equal(
      second.invoices.at(-1)?.adjustment_reference,
      "ADJ-FICTIONAL-OTHER-SOURCE",
    );
    assert(
      first.invoices.slice(1).every((row) => row.adjustment_reference === null),
    );
    await assert.rejects(read(0, randomUUID()), /scope|denied/);
    await assert.rejects(read(0, actor, randomUUID()), /scope|denied/);
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query(
            "select has_function_privilege($1,'public.sales_v2_invoice_index(uuid,uuid,uuid,uuid,text,text,integer,integer)','EXECUTE') ok",
            [role],
          )
        ).rows[0].ok,
        false,
      );
    if (api) {
      const base = process.env.SALES_API_TEST_BASE || "http://localhost:3201";
      assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
      assert(process.env.THREADFLO_SALES_TEST_TOKEN);
      const params = new URLSearchParams({
        entity,
        records: "invoices",
        filter: "All",
        q: prefix,
        cursor: "0",
      });
      const response = await fetch(`${base}/api/sales/home?${params}`, {
        headers: {
          "x-sales-test-token": process.env.THREADFLO_SALES_TEST_TOKEN!,
          cookie: "satvaseekr_dev_auth=1",
        },
      });
      assert.equal(response.status, 200);
      assert.deepEqual(parseInvoiceIndex(await response.json(), "All"), first);
      params.set("entity", randomUUID());
      assert.equal(
        (
          await fetch(`${base}/api/sales/home?${params}`, {
            headers: {
              "x-sales-test-token": process.env.THREADFLO_SALES_TEST_TOKEN!,
              cookie: "satvaseekr_dev_auth=1",
            },
          })
        ).status,
        403,
      );
    }
    assert.deepEqual(
      (
        await db.query(
          "select (select count(*) from sales_visit_events)::int events,(select count(*) from sales_receipts)::int receipts,(select count(*) from inventory_movements)::int moves,(select count(*) from sales_amount_adjustments)::int corrections",
        )
      ).rows[0],
      before,
      "Read projection has no money, stock, receipt, correction or event side effects",
    );
    const older = structuredClone(first);
    delete older.invoices[0].adjustment_reference;
    assert(parseInvoiceIndex(older, "All"));
    for (const change of [
      (v: any) => (v.invoices[0].total = null),
      (v: any) => (v.invoices[0].adjustment_reference = {}),
      (v: any) => v.invoices.push(v.invoices[0]),
      (v: any) => v.counts.All++,
      (v: any) => (v.version = 2),
    ]) {
      const bad = structuredClone(first);
      change(bad);
      assert.throws(() => parseInvoiceIndex(bad, "All"), /invalid source/);
    }
    console.log(
      `PASS ${api ? "native PostgreSQL + actual HTTP" : "PGlite"} invoice index source: actual latest source-revision ADJ, nullable historical absence, no cross-source leakage, paging, auth, malformed DTO/cache fence and zero read-side effects`,
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
