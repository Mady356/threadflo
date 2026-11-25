import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    await db.exec(
      await readFile(
        "supabase/migrations/20261124093950_sales_v2_source_comparison_reads.sql",
        "utf8",
      ),
    );
    const orderId = randomUUID(),
      lineId = randomUUID();
    await db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)", [
      id(1),
      id(2),
      id(9),
      id(3),
      randomUUID(),
      {
        id: orderId,
        entity: id(3),
        revision: 0,
        status: "open",
        customer: { id: id(200) },
        neededBy: "",
        lines: [
          {
            id: lineId,
            kind: "custom",
            name: "Reference request",
            code: "REF-LH12",
            quantity: 1,
            unit: "pcs",
            estimatedRate: 1,
            fulfilment: "Source",
            instructions: "Reference",
            invoiced: 0,
            cancelled: 0,
          },
        ],
      },
    ]);
    const purchased = (
      await db.query<{ result: { purchaseId: string } }>(
        "select commit_purchase_inward($1,$2,$3,$4,'FICTIONAL-OUT-OF-STOCK','2026-11-10',4500,0,4500,true,$5) result",
        [
          id(2),
          id(9),
          id(3),
          id(4),
          JSON.stringify([
            {
              product_id: id(6),
              location_id: id(5),
              quantity: 45,
              rate: 100,
              unit: "pcs",
              sku: "EX-LH47",
              internal_code: "EX-LH47",
              raw_description: "Actual received comparison",
              line_total: 4500,
              physical_identity: true,
            },
          ]),
        ],
      )
    ).rows[0].result;
    const read = async (
      after: string | null = null,
      query = "",
      actor: string = id(9),
      entity: string = id(3),
      line: string = lineId,
    ) =>
      (
        await db.query<{
          result: {
            version: number;
            pieces: { id: string; quantity: number; barcode: string }[];
            nextCursor: string | null;
            hasMore: boolean;
          };
        }>(
          "select sales_v2_purchase_unavailable_page($1,$2,$3,$4,$5,$6,$7,$8) result",
          [id(1), id(2), entity, actor, orderId, line, after, query],
        )
      ).rows[0].result;
    const rows = (
      await db.query<{ id: string }>(
        "select id from inventory_units where metadata->>'purchaseId'=$1 order by id",
        [purchased.purchaseId],
      )
    ).rows;
    await db.query(
      "update inventory_units set quantity=0,status='sold' where metadata->>'purchaseId'=$1",
      [purchased.purchaseId],
    );
    assert.equal(
      (await read()).pieces.length,
      0,
      "Unreceived Purchase ledger cannot imply a comparison receipt",
    );
    await db.query(
      "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','received',$5)",
      [id(1), randomUUID(), id(2), purchased.purchaseId, id(9)],
    );
    const before = (
      await db.query<{ stock: number; money: number }>(
        "select (select count(*)::int from inventory_movements) stock,(select count(*)::int from accounting_transactions) money",
      )
    ).rows[0];
    const first = await read(),
      second = await read(first.nextCursor),
      third = await read(second.nextCursor),
      all = [...first.pieces, ...second.pieces, ...third.pieces];
    assert.equal(first.pieces.length, 20);
    assert.equal(second.pieces.length, 20);
    assert.equal(third.pieces.length, 5);
    assert.equal(first.nextCursor, first.pieces[19].id);
    assert.equal(third.nextCursor, null);
    assert.equal(third.hasMore, false);
    assert.equal(new Set(all.map((row) => row.id)).size, 45);
    assert(all.every((row) => row.quantity === 0));
    assert.deepEqual(
      all.map((row) => row.id),
      all.map((row) => row.id).sort(),
    );
    const target = all[44];
    assert.deepEqual(
      (await read(null, target.barcode.toLowerCase())).pieces.map(
        (row) => row.id,
      ),
      [target.id],
    );
    assert.equal((await read(null, "%")).pieces.length, 0);
    assert.equal((await read(null, "' OR 1=1 --")).pieces.length, 0);
    await db.query(
      "update inventory_units set quantity=1,status='in_stock' where id=$1",
      [target.id],
    );
    assert.equal(
      (await read(null, target.barcode)).pieces.length,
      0,
      "Replenished item is no longer falsely unavailable",
    );
    await db.query(
      'update inventory_units set metadata=metadata||\'{"ownership":"customer"}\' where id=$1',
      [rows[0].id],
    );
    assert.equal(
      (await read(null, all.find((row) => row.id === rows[0].id)!.barcode))
        .pieces.length,
      0,
      "Customer-owned stock is never a business comparison",
    );
    await assert.rejects(read(null, "x".repeat(121)), /source_search_too_long/);
    await assert.rejects(read(null, "", id(99999)), /scope|denied/);
    await assert.rejects(read(null, "", id(9), id(99998)), /scope|denied/);
    await assert.rejects(
      read(null, "", id(9), id(3), id(99997)),
      /source_demand_required/,
    );
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<{ allowed: boolean }>(
            "select has_function_privilege($1,'public.sales_v2_purchase_unavailable_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)','EXECUTE') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.deepEqual(
      (
        await db.query(
          "select (select count(*)::int from inventory_movements) stock,(select count(*)::int from accounting_transactions) money",
        )
      ).rows[0],
      before,
    );
    assert.equal(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from sales_order_source_matches where order_id=$1",
          [orderId],
        )
      ).rows[0].n,
      0,
    );
    await assert.rejects(
      db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
        id(1),
        id(2),
        id(3),
        id(9),
        orderId,
        randomUUID(),
        {
          action: "matchPurchase",
          lineId,
          stockId: all[1].id,
          barcode: all[1].barcode,
          stockRevision: 0,
          acknowledged: true,
          orderRevision: 1,
          revision: 0,
        },
      ]),
      /exact_source_piece_changed/,
      "A stale/manual request cannot match an unavailable comparison row",
    );
    console.log(
      `PASS ${db.native ? "native Postgres" : "PGlite"} forward36: actual received zero-stock comparisons20/20/5, exact beyond-page barcode, no duplicates/private fields/customer-owned rows; actor/entity/line/default-deny scope, no inventory/accounting/match writes.`,
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
