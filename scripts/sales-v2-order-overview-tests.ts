import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const order = {
      id: randomUUID(),
      entity: id(3),
      revision: 0,
      customer: { id: id(200) },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Fictional embroidered kurtas",
          code: "REF-FICTIONAL",
          colour: "Navy",
          quantity: 10,
          unit: "pcs",
          estimatedRate: 2500,
          fulfilment: "Make",
          instructions: "Blue thread",
        },
      ],
    };
    const before = (
      await db.query<any>("select count(*)::int n from inventory_movements")
    ).rows[0].n;
    await db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)", [
      id(1),
      id(2),
      id(9),
      id(3),
      randomUUID(),
      order,
    ]);
    const overview = async () =>
      (
        await db.query<any>(
          "select sales_v2_order_overview($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), order.id],
        )
      ).rows[0].result;
    assert.equal((await overview()).workState.unplanned, 10);
    const plan = async (quantity: number) =>
      (
        await db.query<any>(
          "select plan_production_lines($1,$2,$3,$4,$5,'Fictional source plan','Embroidery','',$6) result",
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
                quantity,
              },
            ]),
          ],
        )
      ).rows[0].result.order;
    const first = await plan(6),
      partial = await overview();
    assert.equal(partial.workState.unplanned, 4);
    assert.equal(partial.plans.length, 1);
    assert.equal(partial.plans[0].reference, first.reference);
    assert.equal(partial.plans[0].issued, false);
    const second = await plan(4),
      full = await overview();
    assert.equal(full.plans.length, 2);
    assert.equal(
      full.plans.reduce((n: number, p: any) => n + p.quantity, 0),
      10,
    );
    assert.equal(full.workState.unplanned, 0);
    const linked=(await db.query<any>("select production_source_plan_page($1,$2,$3,$4,$5,0) result",[id(1),id(2),id(3),id(9),order.id])).rows[0].result;
    assert.equal(linked.orders.length,2);assert.equal(linked.next,null);
    assert.deepEqual(new Set(linked.orders.map((p:any)=>p.id)),new Set([first.id,second.id]));
    assert.equal((await db.query<any>("select has_function_privilege('authenticated','public.production_source_plan_page(uuid,uuid,uuid,uuid,uuid,integer)','execute') allowed")).rows[0].allowed,false);
    assert.deepEqual(
      new Set(full.plans.map((p: any) => p.productionOrderId)),
      new Set([first.id, second.id]),
    );
    const group = randomUUID(),
      workspace = {
        status: "active",
        privateWorkerRate: "NEVER RETURN",
        orderGroups: [{ id: group, orderId: first.id }],
        inputs: [{ orderGroupId: group, orderItemId: first.items[0].id }],
      };
    await db.query(
      "insert into production_jobs(id,business_group_id,company_entity_id,status,workspace) values($1,$2,$3,'active',$4)",
      [randomUUID(), id(2), id(3), workspace],
    );
    const issued = await overview();
    assert.equal(
      issued.plans.find((p: any) => p.productionOrderId === first.id).issued,
      true,
    );
    assert.equal(
      issued.plans.find((p: any) => p.productionOrderId === second.id).issued,
      false,
    );
    assert(!JSON.stringify(issued).includes("NEVER RETURN"));
    assert.equal(
      (await db.query<any>("select count(*)::int n from inventory_movements"))
        .rows[0].n,
      before,
      "Overview/planning never creates a physical handover",
    );
    await assert.rejects(
      db.query("select sales_v2_order_overview($1,$2,$3,$4,$5)", [
        id(1),
        id(2),
        id(3),
        id(99999),
        order.id,
      ]),
      /scope_denied/,
    );
    console.log(
      "PASS actual SO plan overview: unplanned 10, preserved partial6+remaining4, two immutable PRD references, only actual issued input marks its own plan, private worker details excluded, scope guard and zero inventory side effects.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
