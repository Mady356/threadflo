import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  validateSalesOrder,
  type SalesOrder,
} from "../lib/threadflo/sales-order";
import { accountingToday } from "../lib/threadflo/accounting-date";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const order: SalesOrder = {
      id: randomUUID(),
      entity: id(3),
      reference: "",
      revision: 0,
      status: "open",
      customer: { id: id(200), name: "Meera Textiles", phone: "" },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "ready",
          productId: id(6),
          name: "Fixture kurta",
          code: "FIC",
          colour: "Navy",
          size: "M",
          quantity: 2,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Ready",
          instructions: "",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
      initialAdvance: {
        amount: 3000,
        method: "UPI",
        reference: "FICTIONAL-INITIAL-ADVANCE",
        date: accountingToday(),
        received: true,
      },
    };
    const op = randomUUID(),
      invoke = (document = order, actor = id(9), operation = op) =>
        db.query<any>(
          "select sales_v2_order_with_initial_advance($1,$2,$3,$4,$5,$6) result",
          [id(1), id(2), actor, id(3), operation, document],
        );
    const counts = async () =>
      (
        await db.query<any>(
          "select (select count(*) from sales_orders)::int orders,(select count(*) from sales_order_advances)::int advances,(select count(*) from accounting_transactions)::int accounting,(select count(*) from inventory_movements)::int movements,(select count(*) from sale_entries)::int invoices,(select count(*) from sales_order_operations)::int operations,(select count(*) from sales_order_initial_receipt_operations)::int initial_operations",
        )
      ).rows[0];
    validateSalesOrder(order);
    validateSalesOrder({
      ...order,
      initialAdvance: {
        ...order.initialAdvance!,
        method: "Cash",
        reference: "",
      },
    });
    assert.throws(
      () =>
        validateSalesOrder({
          ...order,
          initialAdvance: { ...order.initialAdvance!, received: false as true },
        }),
      /Verify the actual/,
    );
    const before = await counts();
    await assert.rejects(
      invoke({
        ...order,
        initialAdvance: { ...order.initialAdvance!, received: false as true },
      }),
      /verify_actual_advance_receipt/,
    );
    assert.deepEqual(
      await counts(),
      before,
      "Invalid receipt rolls the demand, source revision, operation and money back together",
    );
    await assert.rejects(
      invoke({
        ...order,
        initialAdvance: { ...order.initialAdvance!, date: "2099-01-01" },
      }),
      /verify_actual_advance_receipt/,
    );
    assert.deepEqual(await counts(), before);
    const first = (await invoke()).rows[0].result,
      after = await counts();
    assert.equal(after.orders, before.orders + 1);
    assert.equal(after.advances, before.advances + 1);
    assert.equal(after.accounting, before.accounting + 1);
    assert.equal(after.movements, before.movements);
    assert.equal(after.invoices, before.invoices);
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select amount from sales_order_advances where order_id=$1",
            [order.id],
          )
        ).rows[0].amount,
      ),
      3000,
    );
    assert.deepEqual(
      (await invoke()).rows[0].result,
      first,
      "Lost response retries return the original order and one receipt",
    );
    assert.deepEqual(await counts(), after);
    const savedReceipt = (
      await db.query<any>(
        "select accounting_date::text accounting_day from sales_order_advances where order_id=$1",
        [order.id],
      )
    ).rows[0];
    assert.equal(
      savedReceipt.accounting_day,
      order.initialAdvance!.date,
      "Keep the explicitly received calendar date; do not rewrite it to the order UTC creation day",
    );
    const sourceDate = (
      await db.query<any>(
        "select (created_at::date-1)::text prior_day,fulfilment_revision from sales_orders where id=$1",
        [order.id],
      )
    ).rows[0];
    await assert.rejects(
      db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
        id(1),
        id(2),
        id(3),
        id(9),
        order.id,
        randomUUID(),
        {
          action: "advance",
          orderRevision: 1,
          revision: sourceDate.fulfilment_revision,
          received: true,
          amount: 100,
          method: "UPI",
          reference: "FICTIONAL-LATER-SPOOF",
          date: sourceDate.prior_day,
          initialOrderOperation: op,
        },
      ]),
      /verify_actual_advance_receipt/,
      "A later request cannot claim the creation-only date exception by copying an old operation ID",
    );
    assert.deepEqual(await counts(), after);
    await assert.rejects(
      invoke({
        ...order,
        initialAdvance: { ...order.initialAdvance!, amount: 3100 },
      }),
      /order_operation_changed/,
    );
    assert.deepEqual(await counts(), after);
    await assert.rejects(invoke(order, id(99999)), /scope_denied/);
    assert.deepEqual(await counts(), after);
    const legacy = { ...order, id: randomUUID() };
    delete legacy.initialAdvance;
    const legacyOp = randomUUID();
    await db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)", [
      id(1),
      id(2),
      id(9),
      id(3),
      legacyOp,
      legacy,
    ]);
    const legacyBefore = await counts();
    await assert.rejects(
      invoke(
        { ...legacy, initialAdvance: order.initialAdvance },
        id(9),
        legacyOp,
      ),
      /order_operation_changed/,
    );
    assert.deepEqual(
      await counts(),
      legacyBefore,
      "An existing demand-only identity cannot later acquire an unconfirmed receipt",
    );
    const concurrent = { ...order, id: randomUUID() },
      raceOp = randomUUID(),
      raceBefore = await counts();
    const race = await Promise.all([
      invoke(concurrent, id(9), raceOp),
      invoke(concurrent, id(9), raceOp),
    ]);
    assert.deepEqual(race[0].rows[0].result, race[1].rows[0].result);
    const raceAfter = await counts();
    assert.equal(
      raceAfter.advances,
      raceBefore.advances + 1,
      "Two concurrent retries create one actual receipt",
    );
    assert.equal(raceAfter.accounting, raceBefore.accounting + 1);
    assert.equal(raceAfter.orders, raceBefore.orders + 1);
    const earlier = {
      ...order,
      id: randomUUID(),
      initialAdvance: { ...order.initialAdvance!, date: sourceDate.prior_day },
    };
    await invoke(earlier, id(9), randomUUID());
    assert.equal(
      (
        await db.query<any>(
          "select accounting_date::text accounting_day from sales_order_advances where order_id=$1",
          [earlier.id],
        )
      ).rows[0].accounting_day,
      sourceDate.prior_day,
      "Actual initial money may predate committing the new demand; its stated date remains intact",
    );
    const cashOrder = {
        ...order,
        id: randomUUID(),
        initialAdvance: {
          ...order.initialAdvance!,
          method: "Cash" as const,
          reference: "",
        },
      },
      cashOperation = randomUUID();
    const cashReceipt = (await invoke(cashOrder, id(9), cashOperation)).rows[0]
      .result;
    assert.deepEqual(
      (await invoke(cashOrder, id(9), cashOperation)).rows[0].result,
      cashReceipt,
    );
    assert.equal(
      (
        await db.query<any>(
          "select payment_reference from sales_order_advances where order_id=$1",
          [cashOrder.id],
        )
      ).rows[0].payment_reference,
      "",
      "Cash creates one actual receipt with no fabricated external reference",
    );
    for (const role of ["anon", "authenticated"]) {
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'public.sales_v2_order_with_initial_advance(uuid,uuid,uuid,uuid,uuid,jsonb)','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
      assert.equal(
        (
          await db.query<any>(
            "select has_table_privilege($1,'public.sales_order_initial_receipt_operations','select') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    }
    assert.equal(
      (
        await db.query<any>(
          "select relrowsecurity enabled from pg_class where oid='public.sales_order_initial_receipt_operations'::regclass",
        )
      ).rows[0].enabled,
      true,
    );
    console.log(
      "PASS initial order advance: explicit actual money, atomic demand/receipt rollback, one liability/no invoice or stock movement, immutable exact replay, changed payload/actor rejection, no retroactive money on a legacy operation, RLS and browser RPC denial.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
