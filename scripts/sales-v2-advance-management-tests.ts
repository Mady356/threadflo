import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  advanceAftercareFixture,
  id,
} from "./sales-v2-advance-aftercare-fixture";
import {
  readAdvanceManagementIntent,
  readAdvanceManagementResult,
  readAdvanceManagementState,
  readAdvanceManagementTargets,
} from "../lib/threadflo/sales-advance-management";
import { readAdvanceAftercareState } from "../lib/threadflo/sales-advance-aftercare";
import { readOrderAdvancePage } from "../lib/threadflo/sales-order-advances";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
async function main() {
  const db = await advanceAftercareFixture();
  try {
    await db.exec(
      await readFile(
        "supabase/migrations/20261124220511_sales_v2_advance_management_transfers.sql",
        "utf8",
      ),
    );
    const date = (
      await db.query<any>(
        "select (now() at time zone 'Asia/Kolkata')::date::text date",
      )
    ).rows[0].date;
    const newOrder = async (customer = id(200), quantity = 10) =>
      (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
          [
            id(1),
            id(2),
            id(9),
            id(3),
            randomUUID(),
            {
              id: randomUUID(),
              entity: id(3),
              revision: 0,
              customer: { id: customer, name: "Fictional customer" },
              neededBy: "",
              lines: [
                {
                  id: randomUUID(),
                  kind: "ready",
                  productId: id(6),
                  name: "Fictional item",
                  code: "CK18",
                  colour: "Navy",
                  quantity,
                  unit: "pcs",
                  estimatedRate: 1050,
                  fulfilment: "Ready",
                  instructions: "",
                },
              ],
            },
          ],
        )
      ).rows[0].result.order;
    const source = await newOrder(),
      target = await newOrder(),
      third = await newOrder();
    const state = async (order = source, offset = 0) =>
      readAdvanceManagementState(
        (
          await db.query<any>(
            "select sales_v2_advance_management_state($1,$2,$3,$4,$5,$6) result",
            [id(1), id(2), id(3), id(9), order.id, offset],
          )
        ).rows[0].result,
        { entity: id(3), orderId: order.id },
        offset,
      );
    const addAdvance = async (amount: number, order = source) => {
      const s = await state(order);
      const operation = randomUUID();
      await db.query(
        "select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          order.id,
          operation,
          {
            action: "advance",
            orderRevision: s.orderRevision,
            revision: s.fulfilmentRevision,
            amount,
            method: "UPI",
            reference: `original-${amount}`,
            date,
            received: true,
          },
        ],
      );
      return operation;
    };
    const a = await addAdvance(500),
      b = await addAdvance(500);
    const originalRoots = new Set<string>([a, b]);
    const intent = async (action: string, extra: any = {}, order = source) => {
      const s = await state(order);
      return readAdvanceManagementIntent({
        version: 2,
        entity: id(3),
        orderId: order.id,
        operation: randomUUID(),
        request: {
          version: 2,
          action,
          orderRevision: s.orderRevision,
          fulfilmentRevision: s.fulfilmentRevision,
          amount: 1000,
          date,
          ...extra,
        },
      });
    };
    const command = async (i: any) => {
      const value = (
        await db.query<any>(
          "select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7) result",
          [
            id(1),
            id(2),
            i.entity,
            id(9),
            i.orderId,
            i.operation,
            { action: "manage_advance", request: i.request, demo: false },
          ],
        )
      ).rows[0].result;
      return readAdvanceManagementResult(value, i);
    };
    assert.equal((await state()).received, 1000);
    assert.equal((await state()).remaining, 1000);
    const targets = readAdvanceManagementTargets(
      (
        await db.query<any>(
          "select sales_v2_advance_management_targets($1,$2,$3,$4,$5,'',0) result",
          [id(1), id(2), id(3), id(9), source.id],
        )
      ).rows[0].result,
      { entity: id(3), orderId: source.id, customerId: id(200) },
    );
    assert(targets.targets.some((t) => t.id === target.id));
    const targetBefore = await state(target),
      transfer = await intent("transfer", {
        targetOrderId: target.id,
        targetRevision: targetBefore.orderRevision,
        targetFulfilmentRevision: targetBefore.fulfilmentRevision,
      });
    const canonicalProbe = "abcdef12-1234-4234-9234-123456789abc";
    for (const key of ["operation", "entity", "orderId"] as const) {
      assert.doesNotThrow(() =>
        readAdvanceManagementIntent({ ...transfer, [key]: canonicalProbe }),
      );
      assert.throws(
        () =>
          readAdvanceManagementIntent({
            ...transfer,
            [key]: canonicalProbe.toUpperCase(),
          }),
        /Review the original advance request/,
        `Noncanonical uppercase ${key} is rejected before any command`,
      );
    }
    assert.doesNotThrow(() =>
      readAdvanceManagementIntent({
        ...transfer,
        request: { ...transfer.request, targetOrderId: canonicalProbe },
      }),
    );
    assert.throws(
      () =>
        readAdvanceManagementIntent({
          ...transfer,
          request: {
            ...transfer.request,
            targetOrderId: canonicalProbe.toUpperCase(),
          },
        }),
      /Choose another eligible order/,
      "Noncanonical uppercase target is rejected before any command",
    );
    const moved = await command(transfer);
    assert.equal(moved.allocations.length, 2);
    assert.equal(moved.state.remaining, 0);
    assert.equal(moved.state.transferOut, 1000);
    assert.equal(moved.state.received, 1000);
    const targetAfter = await state(target);
    assert.equal(targetAfter.remaining, 1000);
    assert.equal(targetAfter.received, 0);
    assert.equal(targetAfter.transferIn, 1000);
    assert.equal(targetAfter.funding.length, 2);
    assert(
      targetAfter.funding.every(
        (f) => f.kind === "transfer" && originalRoots.has(f.rootAdvanceId),
      ),
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from accounting_transactions where transaction_type='customer_advance'",
        )
      ).rows[0].n,
      2,
      "Transfer never records original cash twice",
    );
    assert.deepEqual(await command(transfer), moved);
    await assert.rejects(
      command({ ...transfer, request: { ...transfer.request, amount: 999 } }),
      /operation_payload_changed/,
    );
    const sourceAfterTransfer = await state(source);
    await assert.rejects(
      db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
        id(1),
        id(2),
        id(3),
        id(9),
        source.id,
        transfer.operation,
        {
          action: "advance",
          orderRevision: sourceAfterTransfer.orderRevision,
          revision: sourceAfterTransfer.fulfilmentRevision,
          amount: 1,
          method: "UPI",
          reference: "must-not-reuse-management-identity",
          date,
          received: true,
        },
      ]),
      /operation_payload_changed/,
      "A normal receipt may never reuse a committed management parent identity",
    );
    assert.deepEqual(await state(source), sourceAfterTransfer);
    const account = (
      await db.query<any>(
        "select party_account_read($1,$2,$3,$4,$5,'customer',0) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result;
    assert.equal(account.summary.actualCollected, 1000);
    assert.equal(account.summary.unappliedAdvance, 1000);
    const legacy = readAdvanceAftercareState(
      (
        await db.query<any>(
          "select sales_v2_advance_aftercare_state($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), target.id],
        )
      ).rows[0].result,
      { entity: id(3), orderId: target.id },
    );
    assert.equal(legacy.received, 0);
    assert.equal(legacy.transferIn, 1000);
    const oldLedger = readOrderAdvancePage(
      (
        await db.query<any>(
          "select sales_v2_order_advance_page($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), target.id],
        )
      ).rows[0].result,
      target.id,
      id(3),
    );
    assert.equal(oldLedger.received, 0);
    assert.equal(oldLedger.remaining, 1000);
    const dueIntent = await intent("refund_due", { amount: 750 }, target),
      due = await command(dueIntent);
    assert.equal(due.allocations.length, 2);
    assert.equal(due.state.refundDue, 750);
    assert.equal(due.state.refunded, 0);
    assert.equal(due.state.remaining, 250);
    assert.equal(
      due.state.payables.find((p) => p.id === dueIntent.operation)?.remaining,
      750,
    );
    const pay = due.state.payables.find((p) => p.id === dueIntent.operation)!;
    const payoutIntent = await intent(
        "refund_payment",
        {
          amount: 750,
          payableId: pay.id,
          payableRevision: pay.revision,
          method: "Cash",
          reference: "Actual POS voucher",
          sent: true,
        },
        target,
      ),
      paid = await command(payoutIntent);
    assert.equal(paid.state.refundDue, 0);
    assert.equal(paid.state.refunded, 750);
    assert.equal(paid.state.remaining, 250);
    assert.equal(paid.allocations.length, 2);
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select sum(amount) amount from accounting_transactions where transaction_type='refund'",
          )
        ).rows[0].amount,
      ),
      750,
    );
    const next = await state(third),
      again = await intent(
        "transfer",
        {
          amount: 250,
          targetOrderId: third.id,
          targetRevision: next.orderRevision,
          targetFulfilmentRevision: next.fulfilmentRevision,
        },
        target,
      );
    const retransferred = await command(again);
    assert.equal(retransferred.allocations.length, 1);
    const last = await state(third);
    assert.equal(last.received, 0);
    assert.equal(last.remaining, 250);
    assert(originalRoots.has(last.funding[0].rootAdvanceId));
    const cash = await intent(
      "refund_paid",
      { amount: 250, method: "UPI", reference: "Actual UPI proof", sent: true },
      third,
    );
    const cashResult = await command(cash);
    assert.equal(cashResult.state.remaining, 0);
    assert.equal(cashResult.state.refunded, 250);
    assert.equal(cashResult.state.refundDue, 0);
    assert.deepEqual(await command(cash), cashResult);
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select sum(amount) amount from accounting_transactions where transaction_type='refund'",
          )
        ).rows[0].amount,
      ),
      1000,
    );
    const finalAccount = (
      await db.query<any>(
        "select party_account_read($1,$2,$3,$4,$5,'customer',0) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result;
    assert.equal(finalAccount.summary.actualCollected, 1000);
    assert.equal(finalAccount.summary.unappliedAdvance, 0);
    assert.equal(finalAccount.summary.advanceRefunded, 1000);
    for (const bad of [
      { ...targetAfter, remaining: 999 },
      {
        ...targetAfter,
        funding: targetAfter.funding.map((f, i) =>
          i ? f : { ...f, remaining: f.remaining - 1 },
        ),
      },
      {
        ...due.state,
        payables: due.state.payables.map((p) => ({
          ...p,
          remaining: p.remaining - 1,
          paid: p.paid + 1,
        })),
      },
    ])
      assert.throws(() =>
        readAdvanceManagementState(bad, { entity: id(3), orderId: target.id }),
      );
    for (const bad of [
      {
        ...moved,
        state: {
          ...moved.state,
          fulfilmentRevision: transfer.request.fulfilmentRevision,
        },
      },
      {
        ...moved,
        allocations: moved.allocations.map((p) => ({
          ...p,
          sourceAdvanceId: randomUUID(),
        })),
      },
      {
        ...moved,
        allocations: moved.allocations.map((p) => ({
          ...p,
          resolutionId: randomUUID(),
        })),
      },
      {
        ...paid,
        allocations: paid.allocations.map((p) => ({ ...p, paymentId: null })),
      },
      {
        ...due,
        allocations: due.allocations.map((p) => ({
          ...p,
          transferId: randomUUID(),
        })),
      },
    ])
      assert.throws(() =>
        readAdvanceManagementResult(
          bad,
          bad.action === "transfer"
            ? transfer
            : bad.action === "refund_payment"
              ? payoutIntent
              : dueIntent,
        ),
      );
    // Both directions contend for sorted funding->SO locks. Exactly one
    // reviewed revision wins; a deadlock error is never accepted as success.
    const forward = await newOrder(),
      backward = await newOrder();
    await addAdvance(500, forward);
    await addAdvance(500, backward);
    const f = await state(forward),
      g = await state(backward),
      leftToRight = await intent(
        "transfer",
        {
          amount: 500,
          targetOrderId: backward.id,
          targetRevision: g.orderRevision,
          targetFulfilmentRevision: g.fulfilmentRevision,
        },
        forward,
      ),
      rightToLeft = await intent(
        "transfer",
        {
          amount: 500,
          targetOrderId: forward.id,
          targetRevision: f.orderRevision,
          targetFulfilmentRevision: f.fulfilmentRevision,
        },
        backward,
      );
    const opposite = await Promise.allSettled([
      command(leftToRight),
      command(rightToLeft),
    ]);
    assert.equal(opposite.filter((r) => r.status === "fulfilled").length, 1);
    assert.match(
      String(
        (opposite.find((r) => r.status === "rejected") as PromiseRejectedResult)
          .reason,
      ),
      /advance_source_changed|advance_target_changed/,
    );
    assert.equal(
      (await state(forward)).remaining + (await state(backward)).remaining,
      1000,
    );
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Other fictional customer','')",
      [id(9301), id(2)],
    );
    const foreign = await newOrder(id(9301)),
      foreignState = await state(foreign),
      rich = opposite[0].status === "fulfilled" ? backward : forward;
    await assert.rejects(
      command(
        await intent(
          "transfer",
          {
            amount: 1,
            targetOrderId: foreign.id,
            targetRevision: foreignState.orderRevision,
            targetFulfilmentRevision: foreignState.fulfilmentRevision,
          },
          rich,
        ),
      ),
      /advance_target_not_eligible/,
    );
    const staleTarget = await state(third),
      staleRequest = await intent(
        "transfer",
        {
          amount: 1,
          targetOrderId: third.id,
          targetRevision: staleTarget.orderRevision,
          targetFulfilmentRevision: staleTarget.fulfilmentRevision + 1,
        },
        rich,
      );
    await assert.rejects(command(staleRequest), /advance_target_changed/);
    const profile: TaxProfile = {
      id: id(9401),
      effectiveFrom: "2017-07-01",
      status: "approved",
      hsn: "620442",
      description: "Fictional reviewed garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Fictional ADV SQL",
      evidence: "No real document",
    };
    const master = (
      await db.query<any>(
        "select coalesce(item_master_id,id) id from products where id=$1",
        [id(6)],
      )
    ).rows[0].id;
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(2),
      master,
      profile,
    ]);
    const makeInvoice = async (
      order: any,
      fundingId: string,
      advanceAmount: number,
    ) => {
      const stock = randomUUID(),
        barcode = `FICTIONAL-${stock}`,
        event = randomUUID();
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata,barcode) values($1,$2,1,$3,$4,'in_stock',$5,$6)",
        [stock, id(6), id(3), id(5), { pieceColour: "Navy" }, barcode],
      );
      const document: VoucherDocument = {
        id: randomUUID(),
        form: "si",
        h: {
          date,
          seller_gstin: "27AAACF1234A1Z3",
          tax_inclusive: true,
          supply_mode: "pickup",
          company_entity_id: id(3),
          godown: id(5),
          party: id(200),
        },
        conf: {},
        history: [],
        lines: [
          {
            id: randomUUID(),
            pid: id(6),
            name: "Fictional actual kurta",
            code: "CK18",
            qty: 1,
            unit: "pcs",
            rate: 1050,
            stockId: stock,
            stockBarcode: barcode,
            stockRevision: 0,
            pieceColour: "Navy",
            tax_profile: JSON.stringify(profile),
            handover: "Collect later",
            sourceSalesOrderId: order.id,
            sourceSalesOrderLineId: order.lines[0].id,
            sourceSalesOrderRevision: order.revision,
          },
        ],
      };
      document.taxSnapshot = saleTax(document).snapshot!;
      assert(document.taxSnapshot);
      const total = voucherTotalsFromTax(document, document.taxSnapshot),
        visit = {
          id: document.id,
          status: "active",
          revision: 0,
          document,
          advanceAllocations: [{ id: fundingId, amount: advanceAmount }],
        },
        payload = {
          requestHash: event,
          payments: [
            { id: event, amount: total.net - advanceAmount, mode: "UPI" },
          ],
        },
        financial = {
          ...total,
          lines: total.lines.map((l, i) => ({
            ...l,
            settledAmount: l.amount + (i === 0 ? total.round : 0),
          })),
        };
      return {
        visit,
        event,
        stock,
        run: async () =>
          (
            await db.query<any>(
              "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true) result",
              [id(1), id(2), id(9), visit.id, event, visit, payload, financial],
            )
          ).rows[0].result,
      };
    };
    for (const action of ["refund_due", "transfer"] as const) {
      const raceOrder = await newOrder(id(200), 1),
        raceAdvance = await addAdvance(500, raceOrder),
        destination = await newOrder(),
        destinationState = await state(destination),
        invoice = await makeInvoice(raceOrder, raceAdvance, 500),
        competing = await intent(
          action,
          {
            amount: 500,
            ...(action === "transfer"
              ? {
                  targetOrderId: destination.id,
                  targetRevision: destinationState.orderRevision,
                  targetFulfilmentRevision: destinationState.fulfilmentRevision,
                }
              : {}),
          },
          raceOrder,
        );
      const race = await Promise.allSettled([
        invoice.run(),
        command(competing),
      ]);
      assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
      assert.match(
        String(
          (race.find((r) => r.status === "rejected") as PromiseRejectedResult)
            .reason,
        ),
        /advance_already_applied|advance_source_changed/,
      );
      const s = await state(raceOrder);
      assert.equal(s.remaining, 0);
      assert.equal(s.applied + s.resolved + s.transferOut, 500);
      const committed = (
        await db.query<any>(
          "select count(*)::int n from sales_visits where id=$1 and status='confirmed'",
          [invoice.visit.id],
        )
      ).rows[0].n;
      assert.equal(committed, race[0].status === "fulfilled" ? 1 : 0);
      assert.equal(
        (
          await db.query<any>(
            "select count(*)::int n from sales_order_advance_allocations where advance_id=$1",
            [raceAdvance],
          )
        ).rows[0].n,
        committed,
      );
    }
    // A transferred child is spendable on the actual target SI without a new
    // receipt/account collection. Original receipt remains in the root SO.
    const payer = await newOrder(),
      recipient = await newOrder(id(200), 1);
    await addAdvance(500, payer);
    const recipientState = await state(recipient),
      moveToInvoice = await command(
        await intent(
          "transfer",
          {
            amount: 500,
            targetOrderId: recipient.id,
            targetRevision: recipientState.orderRevision,
            targetFulfilmentRevision: recipientState.fulfilmentRevision,
          },
          payer,
        ),
      );
    const childFunding = moveToInvoice.allocations[0].targetAdvanceId!;
    const invoiceFromChild = await makeInvoice(recipient, childFunding, 500);
    await invoiceFromChild.run();
    const consumed = await state(recipient);
    assert.equal(consumed.received, 0);
    assert.equal(consumed.transferIn, 500);
    assert.equal(consumed.applied, 500);
    assert.equal(consumed.remaining, 0);
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_order_advance_allocations where advance_id=$1",
          [childFunding],
        )
      ).rows[0].n,
      1,
    );
    // Cancellation changes demand, never the already collected liability.
    // Its unused funding can still be explicitly refunded or moved to an
    // eligible same-customer SO without resurrecting any canceled demand.
    const canceledOrder = await newOrder(),
      canceledTarget = await newOrder();
    await addAdvance(50, canceledOrder);
    await db.query("select sales_order_command($1,$2,$3,$4,$5,'cancel',$6)", [
      id(1),
      id(2),
      id(9),
      id(3),
      randomUUID(),
      canceledOrder,
    ]);
    const canceledBefore = await state(canceledOrder);
    assert.equal(canceledBefore.order.status, "cancelled");
    const canceledDue = await command(
      await intent("refund_due", { amount: 25 }, canceledOrder),
    );
    assert.equal(canceledDue.state.refundDue, 25);
    assert.equal(canceledDue.state.remaining, 25);
    const canceledTargetBefore = await state(canceledTarget);
    const canceledMove = await command(
      await intent(
        "transfer",
        {
          amount: 25,
          targetOrderId: canceledTarget.id,
          targetRevision: canceledTargetBefore.orderRevision,
          targetFulfilmentRevision: canceledTargetBefore.fulfilmentRevision,
        },
        canceledOrder,
      ),
    );
    assert.equal(canceledMove.state.remaining, 0);
    assert.deepEqual(canceledMove.state.order, canceledBefore.order);
    assert.equal((await state(canceledTarget)).remaining, 25);
    for (const role of ["anon", "authenticated", "service_role"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'sales_v2_advance_management_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.equal(
      (
        await db.query<any>(
          "select prosecdef from pg_proc where oid='sales_v2_advance_management_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean)'::regprocedure",
        )
      ).rows[0].prosecdef,
      false,
    );
    console.log(
      `PASS ${db.native ? "native PostgreSQL multi-client" : "PGlite serial-equivalent"} ADV management: aggregate500+500 transfer, no duplicate cash, immutable root/retransfer, aggregate750due+actual payout/250atomic UPI, source/target/customer/CAS/defaultdeny, strict allocation and balance DTO negatives; opposite transfers and invoice-vs-refund/transfer serialize without deadlock/overspend; actual transferred funding→target SI preserves receipt lineage.`,
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
