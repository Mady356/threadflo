import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";

async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const doc = {
      id: randomUUID(),
      entity: id(3),
      revision: 0,
      customer: { id: id(200) },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "ready",
          productId: id(6),
          name: "Fictional navy kurta",
          code: "CK18",
          colour: "Navy",
          size: "M",
          quantity: 1,
          unit: "pcs",
          estimatedRate: 900,
          fulfilment: "Ready",
          instructions: "",
        },
        {
          id: randomUUID(),
          kind: "custom",
          name: "Fictional custom kurta",
          code: "REF-NAVY",
          colour: "Navy",
          size: "M",
          quantity: 1,
          unit: "pcs",
          estimatedRate: 2000,
          fulfilment: "Make",
          instructions: "Full sleeves",
        },
      ],
    };
    const order = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [id(1), id(2), id(9), id(3), randomUUID(), doc],
      )
    ).rows[0].result.order;
    const plan = (
      await db.query<any>(
        "select plan_production_lines($1,$2,$3,$4,$5,'Fictional source projection','Stitching','',$6) result",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          randomUUID(),
          JSON.stringify([
            {
              orderId: order.id,
              lineId: order.lines[1].id,
              revision: 1,
              quantity: 1,
            },
          ]),
        ],
      )
    ).rows[0].result.order;
    const stockIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const [index, colour] of ["Navy", "Red", "Navy", "Navy"].entries()) {
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,cost_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,$6,912345,$7)",
        [
          stockIds[index],
          id(6),
          id(3),
          id(5),
          `FIC-PROJECTION-${index}`,
          index === 0 ? 1111 : null,
          {
            unit: "pcs",
            pieceColour: colour,
            pieceSize: "M",
            privateWorkerCost: "PRIVATE-FIXTURE-COST",
            ...(index >= 2
              ? {
                  salesOrder: order.id,
                  salesOrderLine: order.lines[1].id,
                  receiptId: randomUUID(),
                }
              : {}),
          },
        ],
      );
    }
    const read = async () =>
      (
        await db.query<any>(
          "select sales_v2_order_fulfilment($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), order.id],
        )
      ).rows[0].result;
    const before = (
      await db.query<any>(
        "select (select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money,(select count(*) from sales_order_revisions)::int revisions",
      )
    ).rows[0];
    const initial = await read();
    assert.equal(initial.sourceProjectionVersion, 1);
    assert.deepEqual(
      initial.pieces.map((p: any) => p.id),
      [stockIds[0]],
      "Wrong variant and invented Production receipt tags are excluded before the bounded page",
    );
    assert.equal(
      initial.pieces[0].retailPreset,
      1111,
      "Actual receipt price, not the900 SO quote",
    );
    assert.equal(initial.pieces[0].unit, "pcs");
    assert.equal(initial.overview.plans[0].reference, plan.reference);
    assert.equal(initial.overview.plans[0].issued, false);
    assert(
      !/912345|PRIVATE-FIXTURE-COST|cost_price|privateWorkerCost/.test(
        JSON.stringify(initial),
      ),
    );
    const job = randomUUID(),
      receive = randomUUID(),
      output = randomUUID(),
      item = plan.items[0].id;
    await db.query(
      "insert into production_jobs(id,status,company_entity_id,business_group_id,workspace) values($1,'active',$2,$3,'{}')",
      [job, id(3), id(2)],
    );
    await db.query(
      "insert into job_receive_records(id,job_id,workspace_lines) values($1,$2,$3)",
      [
        receive,
        job,
        JSON.stringify([{ id: output, productId: id(6), orderItemId: item }]),
      ],
    );
    await db.query(
      "update inventory_units set metadata=metadata||$2::jsonb where id=$1",
      [
        stockIds[2],
        JSON.stringify({
          productionOrder: plan.id,
          productionOrderItem: item,
          productionJob: job,
          receiptId: receive,
          outputId: output,
        }),
      ],
    );
    const received = await read();
    assert.deepEqual(
      new Set(received.pieces.map((p: any) => p.id)),
      new Set([stockIds[0], stockIds[2]]),
    );
    assert.equal(
      received.pieces.find((p: any) => p.id === stockIds[2]).retailPreset,
      null,
      "Unpriced physical output does not borrow a quote/Master price",
    );
    assert.equal(
      received.order.lines[1].invoiced,
      0,
      "Job Receive fixture is not an invoice or handover",
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money,(select count(*) from sales_order_revisions)::int revisions",
        )
      ).rows[0],
      before,
      "Projection makes no business writes",
    );
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.equal(
      (
        await db.query<any>(
          "select prosecdef from pg_proc where oid='sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)'::regprocedure",
        )
      ).rows[0].prosecdef,
      false,
    );
    console.log(
      "PASS fulfilment source projection: original order and exact plans, real receipt price/null/unit, variant and actual Production receipt lineage before paging, no private cost leak, no inferred invoice/handover or read-side writes, existing INVOKER/default-deny boundary retained. Job Receive setup is an explicit read fixture, not a physical UI handover proof.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
