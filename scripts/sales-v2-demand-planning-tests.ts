import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  demandCompatibility,
  demandLineKey,
  selectedDemand,
  validateDemandPlan,
  type UnplannedOrder,
} from "../lib/production/demand-planning";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const orders: any[] = [];
    for (const [index, quantity] of [2, 3].entries()) {
      const order = {
        id: randomUUID(),
        entity: id(3),
        revision: 0,
        customer: { id: id(200) },
        neededBy: "2026-11-28",
        lines: [
          {
            id: randomUUID(),
            kind: "custom",
            name: "Fictional navy kurta",
            code: "REF-NAVY-M",
            colour: "Navy",
            size: "M",
            quantity,
            unit: "pcs",
            estimatedRate: 1500,
            fulfilment: "Make",
            instructions: `Original customer ${index} instructions`,
          },
        ],
      };
      const saved = (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
          [id(1), id(2), id(9), id(3), randomUUID(), order],
        )
      ).rows[0].result.order;
      orders.push(saved);
    }
    const demand = (
      await db.query<any>(
        "select production_unplanned_demand($1,$2,$3) result",
        [id(1), id(2), id(3)],
      )
    ).rows[0].result as UnplannedOrder[];
    const selected = Object.fromEntries(
      demand.map((order) => [
        demandLineKey(order.id, order.lines[0].id),
        order.lines[0].quantity,
      ]),
    );
    assert.equal(selectedDemand(demand, selected).length, 2);
    assert.equal(
      demandCompatibility(demand[0].lines[0]),
      demandCompatibility(demand[1].lines[0]),
    );
    const request = validateDemandPlan(
      {
        entity: id(3),
        operationId: randomUUID(),
        name: "Fictional batch",
        workType: "Embroidery",
        due: "2026-11-28",
        planLines: orders.map((order, index) => ({
          orderId: order.id,
          lineId: order.lines[0].id,
          revision: 1,
          quantity: index === 0 ? 1 : 3,
          instructions: `Reviewed execution ${index}`,
          description: "Fictional cotton kurta",
        })),
      },
      demand,
    );
    assert.throws(() =>
      validateDemandPlan(
        { ...request, planLines: [request.planLines[0], request.planLines[0]] },
        demand,
      ),
    );
    assert.throws(
      () =>
        validateDemandPlan(
          {
            ...request,
            planLines: [{ ...request.planLines[0], quantity: 0.5 }],
          },
          demand,
        ),
      /whole/,
    );
    assert.throws(
      () =>
        validateDemandPlan(
          {
            ...request,
            planLines: [{ ...request.planLines[0], quantity: 100 }],
          },
          demand,
        ),
      /changed/,
    );
    const incompatible = structuredClone(demand);
    incompatible[1].lines[0].code = "DIFFERENT";
    assert.throws(
      () => validateDemandPlan(request, incompatible),
      /compatible/,
    );
    const count = async () =>
      (
        await db.query<any>(
          "select (select count(*) from inventory_movements)::int stock,(select count(*) from production_jobs)::int jobs",
        )
      ).rows[0];
    const before = await count();
    const commit = async (body = request, actor = id(9)) =>
      (
        await db.query<any>(
          "select plan_production_lines($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          [
            id(1),
            id(2),
            body.entity,
            actor,
            body.operationId,
            body.name,
            body.workType,
            body.due,
            JSON.stringify(body.planLines),
          ],
        )
      ).rows[0].result;
    const result = await commit();
    assert.deepEqual(
      await commit(),
      result,
      "Exact retry returns one saved plan",
    );
    assert.equal(
      result.order.items.length,
      2,
      "Same-looking demand keeps two customer items, never merges instruction authority",
    );
    for (const [index, item] of result.order.items.entries()) {
      assert.equal(item.instructions.text, `Reviewed execution ${index}`);
      assert.equal(item.description, "Fictional cotton kurta");
      assert.equal(
        item.instructions.sourceSnapshot.instructions,
        `Original customer ${index} instructions`,
      );
      assert.equal(
        item.instructions.sourceSnapshot.name,
        "Fictional navy kurta",
      );
    }
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from production_plan_allocations where production_order_id=$1",
          [result.order.id],
        )
      ).rows[0].n,
      2,
    );
    assert.deepEqual(
      await count(),
      before,
      "Creating a plan moves no stock and creates no Job Issue",
    );
    for (const source of orders)
      assert.deepEqual(
        (
          await db.query<any>("select document from sales_orders where id=$1", [
            source.id,
          ])
        ).rows[0].document,
        source,
        "Original SO is unchanged",
      );
    await assert.rejects(
      commit(
        { ...request, planLines: [{ ...request.planLines[0], quantity: 2 }] },
        id(9),
      ),
      /operation_payload_changed/,
    );
    await assert.rejects(
      commit({
        ...request,
        operationId: randomUUID(),
        planLines: [
          { ...request.planLines[0], instructions: 5 as unknown as string },
        ],
      }),
      /invalid_plan_instructions/,
    );
    assert.equal(
      (
        await db.query<any>(
          "select has_function_privilege('authenticated','production_planned_instruction_version()','execute') allowed",
        )
      ).rows[0].allowed,
      false,
    );
    console.log(
      "PASS selected/deselected compatible demand, partial quantities, reviewed plan wording separate from immutable customer evidence, two source allocations, unchanged SOs, no stock/job side effects, exact replay/payload guard and default-deny capability.",
    );
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
