import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const order = {
      id: id(1400),
      entity: id(3),
      revision: 0,
      customer: { id: id(200) },
      neededBy: "",
      lines: [
        {
          id: id(1401),
          kind: "custom",
          name: "Reference garment",
          code: "REF-LH12",
          colour: "Navy",
          size: "M",
          referenceAssets: [id(1402)],
          quantity: 10,
          unit: "pcs",
          estimatedRate: 8000,
          fulfilment: "Make",
          instructions: "Short sleeves",
        },
      ],
    };
    await db.query(
      "insert into capture_assets(id,business_id,user_id,entity_id,status,target_type,target_id,line_id) values($1,$2,$3,$4,'stored','draft',$5,$6)",
      [id(1402), id(1), id(9), id(3), order.id, order.lines[0].id],
    );
    const save = async (doc: any, operation: string = randomUUID()) =>
      (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
          [id(1), id(2), id(9), id(3), operation, doc],
        )
      ).rows[0].result;
    const first = await save(order);
    assert.deepEqual(first.order.lines[0].referenceAssets, [id(1402)]);
    assert.equal(first.order.lines[0].size, "M");
    assert.equal(first.order.lines[0].instructionVersion, 1);
    const plan = (
      await db.query<any>(
        "select plan_production_lines($1,$2,$3,$4,$5,'Fictional plan','Manufacturing','',$6) result",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          randomUUID(),
          JSON.stringify([
            {
              orderId: order.id,
              lineId: order.lines[0].id,
              revision: 1,
              quantity: 6,
            },
          ]),
        ],
      )
    ).rows[0].result;
    const originalPlan = (
      await db.query<any>(
        "select document from production_orders where id=$1",
        [plan.order.id],
      )
    ).rows[0].document;
    const changed = {
      ...first.order,
      lines: [
        { ...first.order.lines[0], size: "L", instructions: "Full sleeves" },
      ],
    };
    await assert.rejects(save(changed), /production_impact_review_required/);
    assert.equal(
      (
        await db.query<any>("select revision from sales_orders where id=$1", [
          order.id,
        ])
      ).rows[0].revision,
      1,
    );
    const impacts = (
      await db.query<any>(
        "select sales_v2_order_impact($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), changed],
      )
    ).rows[0].result;
    assert.equal(impacts.length, 1);
    await db.query('insert into customers(id,business_group_id,name,phone) values($1,$2,\'Another fictional customer\',\'\')',[id(1410),id(2)]);
    await assert.rejects(save({...first.order,customer:{id:id(1410)}}),/allocated_order_customer_immutable/);
    await assert.rejects(save({...first.order,lines:[{...first.order.lines[0],unit:'mtr'}],productionImpactReview:{revision:1,allocationIds:impacts.map((x:any)=>x.allocationId)}}),/planned_order_unit_immutable/);
    await assert.rejects(
      save({
        ...first.order,
        lines: [{ ...first.order.lines[0], quantity: 4 }],
        productionImpactReview: {
          revision: 1,
          allocationIds: impacts.map((x: any) => x.allocationId),
        },
      }),
      /quantity_below_existing_production_allocation/,
    );
    assert.equal(impacts[0].original.instructions, "Short sleeves");
    assert.equal(impacts[0].requested.instructions, "Full sleeves");
    const operation = randomUUID(),
      ack = {
        ...changed,
        productionImpactReview: {
          revision: 1,
          allocationIds: impacts.map((x: any) => x.allocationId),
        },
      };
    const second = await save(ack, operation);
    assert.deepEqual(await save(ack, operation), second);
    assert.equal(second.order.lines[0].instructionVersion, 2);
    const overview = (await db.query<any>('select sales_v2_order_overview($1,$2,$3,$4,$5) result',[id(1),id(2),id(3),id(9),order.id])).rows[0].result;
    assert.deepEqual(overview.plans.map((p:any)=>({lineId:p.lineId,quantity:p.quantity})),[{lineId:order.lines[0].id,quantity:6}]);
    assert.equal(overview.plans[0].productionOrderId,plan.order.id);
    assert.equal(overview.plans[0].reference,plan.order.reference);
    assert.equal(overview.impacts.length,1);
    assert.equal(overview.advanceReceived,0);
    assert.equal(overview.reserved,0);
    assert.deepEqual(
      (
        await db.query<any>(
          "select document from production_orders where id=$1",
          [plan.order.id],
        )
      ).rows[0].document,
      originalPlan,
      "Saving revised demand never rewrites the original PRD or worker instruction snapshot",
    );
    assert.equal(
      (
        await db.query<any>(
          "select status from sales_order_production_impacts where order_id=$1",
          [order.id],
        )
      ).rows[0].status,
      "needs_production_review",
    );
    await assert.rejects(
      db.query(
        "update capture_assets set removal_requested_at=now() where id=$1",
        [id(1402)],
      ),
      /saved_sales_reference_must_be_retained/,
    );
    await assert.rejects(
      save({
        ...second.order,
        lines: [{ ...second.order.lines[0], referenceAssets: [id(1499)] }],
      }),
      /production_impact_review_required|original_reference_photo_required/,
    );
    console.log(
      "PASS versioned reference facts: saved scoped photo/size preserved, spec revision increments, affected plan preview and explicit acknowledgement required, immutable PRD, durable Production-review event, original photo cleanup blocked, exact replay.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
