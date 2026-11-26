import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";

async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const orderId = id(9500),
      lineId = id(9501);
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
            name: "Customer reference",
            code: "REF-LH12",
            quantity: 1,
            unit: "pcs",
            estimatedRate: 8000,
            fulfilment: "Source",
            instructions: "Maroon",
            invoiced: 0,
            cancelled: 0,
          },
        ],
      },
    ]);
    const purchased = (
      await db.query<any>(
        "select commit_purchase_inward($1,$2,$3,$4,'FICTIONAL-PAGING','2026-11-10',20500,0,20500,true,$5) result",
        [
          id(2),
          id(9),
          id(3),
          id(4),
          JSON.stringify([
            {
              product_id: id(6),
              location_id: id(5),
              quantity: 205,
              rate: 100,
              unit: "pcs",
              sku: "SOURCE-PAGING",
              internal_code: "SOURCE-PAGING",
              raw_description: "Fictional actual receipt",
              line_total: 20500,
              physical_identity: true,
            },
          ]),
        ],
      )
    ).rows[0].result;
    const read = async (after: string | null = null, query = "") =>
      (
        await db.query<any>(
          "select sales_v2_purchase_candidates_page($1,$2,$3,$4,$5,$6,$7,$8) result",
          [id(1), id(2), id(3), id(9), orderId, lineId, after, query],
        )
      ).rows[0].result as {
        pieces: { id: string; barcode: string }[];
        nextCursor: string | null;
        hasMore: boolean;
      };
    assert.equal(
      (await read()).pieces.length,
      0,
      "Unreceived ledger rows are not actual stock candidates",
    );
    await db.query(
      "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','received',$5)",
      [id(1), id(9502), id(2), purchased.purchaseId, id(9)],
    );
    const before = (
      await db.query<any>("select count(*)::int n from inventory_movements")
    ).rows[0].n;
    const first = await read();
    assert.equal(first.pieces.length, 100);
    assert.equal(first.hasMore, true);
    assert.equal(first.nextCursor, first.pieces[99].id);
    const second = await read(first.nextCursor),
      third = await read(second.nextCursor);
    assert.equal(second.pieces.length, 100);
    assert.equal(second.hasMore, true);
    assert.equal(third.pieces.length, 5);
    assert.equal(third.hasMore, false);
    assert.equal(third.nextCursor, null);
    const all = [...first.pieces, ...second.pieces, ...third.pieces];
    assert.equal(
      new Set(all.map((p) => p.id)).size,
      205,
      "No physical stock appears on two pages",
    );
    assert.deepEqual(
      all.map((p) => p.id),
      all.map((p) => p.id).sort(),
      "Keyset order is deterministic",
    );
    const target = third.pieces[4],
      searched = await read(null, target.barcode.toLowerCase());
    assert.deepEqual(
      searched.pieces.map((p) => p.id),
      [target.id],
      "Search includes physical stock beyond the original 100-row page",
    );
    assert.equal((await read(null, "not-a-received-article")).pieces.length, 0);
    assert.equal(
      (await read(null, "%")).pieces.length,
      0,
      "Percent is a literal, not wildcard inventory access",
    );
    assert.equal(
      (await read(null, "' OR 1=1 --")).pieces.length,
      0,
      "Search is bound input, not SQL",
    );
    assert.equal((await read(all[204].id)).pieces.length, 0);
    assert(!JSON.stringify(first).includes("cost_price"));
    assert(!JSON.stringify(first).includes("raw_ocr_payload"));
    await db.query(
      "update inventory_units set status='reserved',metadata=metadata||'{\"reservation\":\"another source\"}'::jsonb where id=$1",
      [target.id],
    );
    assert.equal(
      (await read(null, target.barcode)).pieces.length,
      0,
      "Search revalidates current reservation eligibility",
    );
    await assert.rejects(read(null, "x".repeat(121)), /source_search_too_long/);
    await assert.rejects(
      db.query(
        "select sales_v2_purchase_candidates_page($1,$2,$3,$4,$5,$6,null,'')",
        [id(1), id(2), id(3), id(9999), orderId, lineId],
      ),
      /scope|denied/,
    );
    await assert.rejects(
      db.query(
        "select sales_v2_purchase_candidates_page($1,$2,$3,$4,$5,$6,null,'')",
        [id(1), id(2), id(9998), id(9), orderId, lineId],
      ),
      /scope|denied/,
    );
    await assert.rejects(
      db.query(
        "select sales_v2_purchase_candidates_page($1,$2,$3,$4,$5,$6,null,'')",
        [id(1), id(2), id(3), id(9), orderId, id(9997)],
      ),
      /source_demand_required/,
    );
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'public.sales_v2_purchase_candidates_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)','EXECUTE') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.equal(
      (await db.query<any>("select count(*)::int n from inventory_movements"))
        .rows[0].n,
      before,
      "Searching never reserves, sells or posts stock",
    );
    console.log(
      "PASS received-item keyset search: real 205-piece Purchase receipt, 100/100/5 pages without duplicates, beyond-page barcode query, current eligibility, scoped/default-deny, literal input and zero search stock writes.",
    );
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
