import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  cancellationBreakdown,
  cancellationQuantity,
} from "../lib/threadflo/sales-order-cancellation";
import type { SalesOrder } from "../lib/threadflo/sales-order";

async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const create = {
      id: randomUUID(),
      entity: id(3),
      revision: 0,
      customer: { id: id(200) },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Fictional navy kurta",
          code: "REF-FICTIONAL",
          colour: "Navy",
          quantity: 5,
          unit: "pcs",
          estimatedRate: 1500,
          fulfilment: "Make",
          instructions: "Original instruction",
        },
      ],
    };
    const command = async (
      action: string,
      order: unknown,
      operation = randomUUID(),
      actor = id(9),
    ) =>
      (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,$6,$7) result",
          [id(1), id(2), actor, id(3), operation, action, order],
        )
      ).rows[0].result;
    const source = (await command("save", create)).order;
    const plan = (
      await db.query<any>(
        "select plan_production_lines($1,$2,$3,$4,$5,'Fictional cancellation plan','Embroidery','',$6) result",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          randomUUID(),
          JSON.stringify([
            {
              orderId: source.id,
              lineId: source.lines[0].id,
              revision: 1,
              quantity: 5,
            },
          ]),
        ],
      )
    ).rows[0].result.order;
    const read = async (actor = id(9), entity = id(3)) =>
      (
        await db.query<any>(
          "select sales_v2_cancellation_review($1,$2,$3,$4,$5) result",
          [id(1), id(2), entity, actor, source.id],
        )
      ).rows[0].result;
    const before = await read();
    assert.equal(before.order.revision, 1);
    assert.equal(before.advanceRemaining, 0);
    assert.equal(before.overview.plans[0].reference, plan.reference);
    // An actual receipt remains a liability after cancelling demand.
    await db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
      id(1),
      id(2),
      id(3),
      id(9),
      source.id,
      randomUUID(),
      {
        action: "advance",
        orderRevision: 1,
        revision: 0,
        amount: 1000,
        method: "UPI",
        reference: "",
        received: true,
        date: new Date().toISOString().slice(0, 10),
      },
    ]);
    assert.equal((await read()).advanceRemaining, 1000);
    // Source fixture represents a previous partial invoice. Cancellation must
    // preserve its cumulative counters, never trust changed client counters.
    const partial = { ...source, lines: [{ ...source.lines[0], invoiced: 3 }] };
    await db.query("update sales_orders set document=$2 where id=$1", [
      source.id,
      partial,
    ]);
    const frozen = (
      await db.query<any>(
        "select document from production_orders where id=$1",
        [plan.id],
      )
    ).rows[0].document;
    const counts = async () =>
      (
        await db.query<any>(
          "select (select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money,(select count(*) from sales_order_production_impacts)::int impacts",
        )
      ).rows[0];
    const baseline = await counts(),
      operation = randomUUID();
    await assert.rejects(
      command("cancel", { ...partial, revision: 0 }, randomUUID()),
      /revision_changed/,
    );
    assert.deepEqual(await counts(), baseline);
    const result = await command("cancel", partial, operation);
    assert.equal(result.order.status, "cancelled");
    assert.equal(result.order.lines[0].quantity, 5);
    assert.equal(result.order.lines[0].invoiced, 3);
    assert.equal(result.order.lines[0].cancelled, 2);
    assert.deepEqual(await command("cancel", partial, operation), result);
    await assert.rejects(
      command("cancel", { ...partial, neededBy: "2026-11-29" }, operation),
      /operation_changed/,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select document from production_orders where id=$1",
          [plan.id],
        )
      ).rows[0].document,
      frozen,
    );
    const after = await counts();
    assert.equal(after.stock, baseline.stock);
    assert.equal(after.money, baseline.money);
    assert.equal(after.impacts, baseline.impacts + 1);
    const impact = (
      await db.query<any>(
        "select * from sales_order_production_impacts where order_id=$1",
        [source.id],
      )
    ).rows[0];
    assert.equal(impact.requested_snapshot.cancelled, 2);
    assert.equal(impact.original_snapshot.instructions, "Original instruction");
    assert.equal(impact.status, "needs_production_review");
    const final = await read();
    assert.equal(final.advanceRemaining, 1000);
    assert.equal(final.overview.impacts.length, 1);
    await assert.rejects(read(id(999)), /scope_denied/);
    await assert.rejects(read(id(9), id(999)), /scope_denied/);
    for (const fn of [
      "sales_v2_cancellation_review(uuid,uuid,uuid,uuid,uuid)",
      "sales_v2_cancellation_version()",
    ])
      for (const role of ["anon", "authenticated"])
        assert.equal(
          (
            await db.query<any>(
              "select has_function_privilege($1,$2,'execute') allowed",
              [role, fn],
            )
          ).rows[0].allowed,
          false,
        );
    assert.equal(
      cancellationQuantity(partial as SalesOrder, "open"),
      "2 pieces",
    );
    assert.equal(
      cancellationQuantity(result.order, "cancelled", "open"),
      "2 open pieces",
    );
    const mixed = {
      ...partial,
      lines: [
        { ...partial.lines[0], unit: "mtr", quantity: 5.5, invoiced: 3 },
        {
          ...partial.lines[0],
          kind: "ready",
          unit: "sets",
          quantity: 2,
          invoiced: 1,
        },
      ],
    } as SalesOrder;
    assert.equal(cancellationQuantity(mixed, "open"), "2.5 mtr + 1 sets");
    assert.equal(
      cancellationBreakdown(mixed),
      "2.5 mtr custom + 1 sets ready-made",
    );
    console.log(
      "PASS cancellation: scoped coherent review, only open quantities cancelled, original PRD/invoiced counters/advance/stock/accounting retained, durable separate review event, exact replay and changed-payload denial, rollback and browser-role denial, mixed-unit labels.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
