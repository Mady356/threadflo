import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  emptyOrderWorkFilters,
  orderWorkSummary,
} from "../lib/threadflo/sales-order-worklist";
import type { SalesOrder } from "../lib/threadflo/sales-order";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    await db.exec(
      await readFile(
        "supabase/migrations/20261124110444_sales_v2_worklist_reservation_projection.sql",
        "utf8",
      ),
    );
    const orderId = randomUUID(),
      lineId = randomUUID();
    const result = (
      await db.query<{ result: { order: SalesOrder } }>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [
          id(1),
          id(2),
          id(9),
          id(3),
          randomUUID(),
          {
            id: orderId,
            entity: id(3),
            revision: 0,
            customer: { id: id(200) },
            neededBy: "",
            lines: [
              {
                id: lineId,
                kind: "ready",
                productId: id(6),
                name: "Fictional garment",
                code: "REF",
                colour: "Navy",
                quantity: 2,
                unit: "pcs",
                estimatedRate: 1050,
                fulfilment: "Ready",
                instructions: "",
              },
            ],
          },
        ],
      )
    ).rows[0].result;
    const read = async (actor: string = id(9), entity: string = id(3)) =>
      (
        await db.query<{
          result: {
            orders: SalesOrder[];
            summaries: Record<
              string,
              import("../lib/threadflo/sales-order-worklist").OrderWorkState
            >;
          };
        }>("select sales_v2_order_worklist($1,$2,$3,$4,'',$5,0) result", [
          id(1),
          id(2),
          entity,
          actor,
          emptyOrderWorkFilters,
        ])
      ).rows[0].result;
    let page = await read();
    assert.equal(page.summaries[orderId].reserved, 0);
    assert.equal(
      orderWorkSummary(result.order, page.summaries[orderId]),
      "2 ready-made pieces · not reserved",
    );
    await db.query(
      "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata) values($1,$2,2,$3,$4,'in_stock',$5)",
      [id(88001), id(6), id(3), id(5), { pieceColour: "Navy", unit: "pcs" }],
    );
    await db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
      id(1),
      id(2),
      id(3),
      id(9),
      orderId,
      randomUUID(),
      {
        action: "reserve",
        orderRevision: result.order.revision,
        revision: 0,
        pieces: [{ stockId: id(88001), lineId, quantity: 2, revision: 0 }],
      },
    ]);
    page = await read();
    assert.equal(page.summaries[orderId].reserved, 2);
    assert.equal(
      orderWorkSummary(result.order, page.summaries[orderId]),
      "2 ready-made pieces · 2 reserved",
    );
    const before = (
      await db.query<{ n: number; money: number; stock: number }>(
        "select (select count(*)::int from sales_order_reservations)n,(select count(*)::int from accounting_transactions)money,(select count(*)::int from inventory_movements)stock",
      )
    ).rows[0];
    await read();
    assert.deepEqual(
      (
        await db.query(
          "select (select count(*)::int from sales_order_reservations)n,(select count(*)::int from accounting_transactions)money,(select count(*)::int from inventory_movements)stock",
        )
      ).rows[0],
      before,
    );
    await assert.rejects(read(id(9999)), /scope|denied/);
    await assert.rejects(read(id(9), id(9998)), /scope|denied/);
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<{ allowed: boolean }>(
            "select has_function_privilege($1,'sales_v2_order_work_state(uuid,uuid,uuid,uuid,uuid)','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.equal(
      orderWorkSummary(result.order, {
        ...page.summaries[orderId],
        reserved: undefined,
        readyToInvoice: false,
      }),
      "2 pieces · awaiting fulfillment",
      "Unknown old-schema reservation state is not declared unreserved",
    );
    console.log(
      "PASS worklist actual reserved0/2 projection in existing scoped batch, native truthful captions, old-schema unknown fallback, actor/entity/default-deny and zero read-side stock/money/reservation changes.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
