import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  advanceAftercareFixture,
  id,
} from "./sales-v2-advance-aftercare-fixture";
import {
  readAdvanceAftercareIntent,
  readAdvanceAftercareResult,
  readAdvanceAftercareState,
} from "../lib/threadflo/sales-advance-aftercare";
import { readOrderAdvancePage } from "../lib/threadflo/sales-order-advances";
import {
  readCreditGrants,
  readStoreCreditHistory,
} from "../lib/threadflo/sales-store-credit";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";

async function main() {
  const db = await advanceAftercareFixture();
  try {
    const date = (
      await db.query<any>(
        "select (now() at time zone 'Asia/Kolkata')::date::text date",
      )
    ).rows[0].date;
    const order = (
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
            customer: { id: id(200) },
            neededBy: "",
            lines: [
              {
                id: randomUUID(),
                kind: "ready",
                productId: id(6),
                name: "Fictional item",
                code: "CK18",
                colour: "Navy",
                quantity: 10,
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
    const advance = randomUUID();
    await db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
      id(1),
      id(2),
      id(3),
      id(9),
      order.id,
      advance,
      {
        action: "advance",
        orderRevision: order.revision,
        revision: 0,
        amount: 1000,
        method: "UPI",
        reference: "original-upi",
        date,
        received: true,
      },
    ]);
    const state = async () =>
      (
        await db.query<any>(
          "select sales_v2_advance_aftercare_state($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), order.id],
        )
      ).rows[0].result;
    const command = async (
      request: any,
      operation = randomUUID(),
      actor = id(9),
      entity = id(3),
    ) =>
      (
        await db.query<any>(
          "select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7) result",
          [
            id(1),
            id(2),
            entity,
            actor,
            order.id,
            operation,
            { action: "advance_aftercare", request, demo: false },
          ],
        )
      ).rows[0].result;
    const request = async (action: string, extra: any = {}) => ({
      version: 1,
      action,
      advanceId: advance,
      orderRevision: order.revision,
      fulfilmentRevision: (await state()).fulfilmentRevision,
      date,
      ...extra,
    });
    assert.equal((await state()).remaining, 1000);
    const dueId = randomUUID(),
      dueRequest = await request("refund_due", {
        amount: 300,
        reason: "Customer requested refund",
      });
    const due = await command(dueRequest, dueId);
    readAdvanceAftercareResult(
      due,
      readAdvanceAftercareIntent({
        version: 1,
        entity: id(3),
        orderId: order.id,
        operation: dueId,
        request: dueRequest,
      }),
    );
    assert.equal(due.state.remaining, 700);
    assert.equal(due.state.refundDue, 300);
    assert.equal(due.state.refunded, 0);
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from accounting_transactions where transaction_type='refund'",
        )
      ).rows[0].n,
      0,
    );
    assert.deepEqual(await command(dueRequest, dueId), due);
    const reconcile = (
      await db.query<any>(
        "select sales_v2_advance_aftercare_operation($1,$2,$3,$4,$5,$6) result",
        [id(1), id(2), id(3), id(9), order.id, dueId],
      )
    ).rows[0].result;
    assert.equal(reconcile.confirmedAbsent, false);
    assert.deepEqual(reconcile.request, dueRequest);
    assert.deepEqual(reconcile.result, due);
    const absent = (
      await db.query<any>(
        "select sales_v2_advance_aftercare_operation($1,$2,$3,$4,$5,$6) result",
        [id(1), id(2), id(3), id(9), order.id, randomUUID()],
      )
    ).rows[0].result;
    assert.equal(absent.confirmedAbsent, true);
    assert.equal(absent.result, null);
    await assert.rejects(
      command({ ...dueRequest, amount: 301 }, dueId),
      /operation_payload_changed/,
    );
    const credit = await command(
      await request("credit", {
        amount: 400,
        reason: "Agreed customer credit",
      }),
    );
    assert.match(credit.reference, /^SC\/\d{4}\/\d{6}$/);
    assert.equal(credit.state.remaining, 300);
    assert.equal(credit.state.converted, 400);
    const captured = credit.state.resolutions.find(
      (r: any) => r.id === credit.operation,
    ).source_snapshot;
    assert.equal(captured.order, order.reference);
    assert.equal(captured.advance.id, advance);
    assert.equal(captured.advance.method, "UPI");
    assert.equal(captured.advance.reference, "original-upi");
    assert.equal(captured.advance.amount, 1000);
    assert.equal(captured.customerId, id(200));
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Different fictional customer','')",
      [id(9201), id(2)],
    );
    const unchanged = (
      await db.query<any>("select document from sales_orders where id=$1", [
        order.id,
      ])
    ).rows[0].document;
    await assert.rejects(
      db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)", [
        id(1),
        id(2),
        id(9),
        id(3),
        randomUUID(),
        {
          ...unchanged,
          customer: { id: id(9201), name: "Different fictional customer" },
        },
      ]),
      /allocated_order_customer_immutable/,
    );
    assert.deepEqual(
      (
        await db.query<any>("select document from sales_orders where id=$1", [
          order.id,
        ])
      ).rows[0].document,
      unchanged,
      "A real receipt prevents silent customer reassignment atomically",
    );
    await db.query(
      "update customers set name='Renamed after conversion' where id=$1",
      [id(200)],
    );
    const payoutId = randomUUID(),
      payoutRequest = await request("refund_payment", {
        resolutionId: dueId,
        revision: 1,
        sent: true,
        payments: [{ method: "UPI", amount: 100, reference: "sent-upi" }],
      });
    const payout = await command(payoutRequest, payoutId);
    assert.match(payout.reference, /^RF\/\d{4}\/\d{6}$/);
    assert.equal(payout.state.refunded, 100);
    assert.equal(payout.state.refundDue, 200);
    assert.equal(payout.state.remaining, 300);
    assert.deepEqual(await command(payoutRequest, payoutId), payout);
    await assert.rejects(
      command({
        ...payoutRequest,
        fulfilmentRevision: payout.state.fulfilmentRevision,
        revision: 1,
      }),
      /advance_refund_changed/,
    );
    await assert.rejects(
      command(
        await request("refund_payment", {
          resolutionId: dueId,
          revision: 2,
          sent: false,
          payments: [{ method: "UPI", amount: 100, reference: "" }],
        }),
      ),
      /verify_actual_advance_refund/,
    );
    await assert.rejects(
      command(await request("refund_due", { amount: 301, reason: "Too much" })),
      /advance_exceeds_available/,
    );
    await assert.rejects(
      command(
        await request("credit", { amount: 1, reason: "Foreign" }),
        randomUUID(),
        randomUUID(),
      ),
      /scope|denied/,
    );
    await assert.rejects(
      command(
        await request("credit", { amount: 1, reason: "Foreign" }),
        randomUUID(),
        id(9),
        randomUUID(),
      ),
      /scope|denied/,
    );
    const credits = (
      await db.query<any>(
        "select sales_v2_customer_credits($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result.credits;
    assert.equal(credits[0].kind, "advance");
    assert.equal(credits[0].remaining, 400);
    assert.equal(credits[0].source_id, order.id);
    readCreditGrants({ version: 1, credits });
    const ledger = readOrderAdvancePage(
      (
        await db.query<any>(
          "select sales_v2_order_advance_page($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), order.id],
        )
      ).rows[0].result,
      order.id,
      id(3),
    );
    assert.equal(ledger.remaining, 300);
    assert.equal(ledger.resolved, 700);
    assert.equal(ledger.events.length, 1);
    assert.equal(
      ledger.events[0].kind,
      "received",
      "Owner-approved I32 rows remain unchanged",
    );
    const history = (
      await db.query<any>(
        "select sales_v2_store_credit_history($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result;
    const parsedHistory = readStoreCreditHistory(
      { ...history, documentVersion: 1, next: null },
      { entity: id(3), customer: id(200) },
    );
    assert.equal(parsedHistory.documents[0].source_kind, "advance");
    assert.equal(parsedHistory.documents[0].visit_id, null);
    assert.equal(parsedHistory.documents[0].order_id, order.id);
    assert.equal(
      parsedHistory.documents[0].snapshot.customer,
      captured.customer,
      "SC historical customer is captured, not current master",
    );
    assert.equal(
      parsedHistory.documents[0].snapshot.advance?.reference,
      "original-upi",
    );
    for (const bad of [
      {
        ...history,
        documents: [{ ...history.documents[0], visit_id: id(999) }],
      },
      {
        ...history,
        documents: [{ ...history.documents[0], order_id: undefined }],
      },
    ])
      assert.throws(() =>
        readStoreCreditHistory(
          { ...bad, documentVersion: 1, next: null },
          { entity: id(3), customer: id(200) },
        ),
      );
    const fulfilled = (
      await db.query<any>(
        "select sales_v2_order_fulfilment($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), order.id],
      )
    ).rows[0].result;
    assert.equal(fulfilled.advances[0].remaining, 300);
    const review = (
      await db.query<any>(
        "select sales_v2_cancellation_review($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), order.id],
      )
    ).rows[0].result;
    assert.equal(review.advanceRemaining, 300);
    const account = (
      await db.query<any>(
        "select party_account_read($1,$2,$3,$4,$5,'customer',0) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result;
    assert.equal(account.summary.unappliedAdvance, 300);
    assert.equal(account.summary.spendableCredit, 400);
    assert.equal(account.summary.advanceRefundDue, 200);
    assert.equal(account.summary.advanceRefunded, 100);
    const snapshot = readAdvanceAftercareState(await state(), {
      entity: id(3),
      orderId: order.id,
    });
    for (const bad of [
      { ...snapshot, remaining: 999 },
      { ...snapshot, entity: id(999) },
      {
        ...snapshot,
        resolutions: [{ ...snapshot.resolutions[0], customer_id: id(999) }],
      },
    ])
      assert.throws(() =>
        readAdvanceAftercareState(bad, { entity: id(3), orderId: order.id }),
      );
    await assert.rejects(
      command({
        ...(await request("credit", { amount: 1, reason: "No transfer" })),
        targetCustomer: id(999),
      }),
      /invalid_advance_request/,
    );
    const actual = (
      await db.query<any>("select * from sales_order_advances where id=$1", [
        advance,
      ])
    ).rows[0];
    assert.equal(Number(actual.amount), 1000);
    assert.equal(actual.payment_reference, "original-upi");
    for (const role of ["anon", "authenticated", "service_role"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'sales_v2_advance_aftercare_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.equal(
      (
        await db.query<any>(
          "select prosecdef from pg_proc where oid='sales_v2_advance_aftercare_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean)'::regprocedure",
        )
      ).rows[0].prosecdef,
      false,
    );
    assert.equal(
      (await db.query<any>("select count(*)::int n from sale_entries")).rows[0]
        .n,
      0,
    );
    assert.equal(
      (await db.query<any>("select count(*)::int n from inventory_movements"))
        .rows[0].n,
      0,
    );
    const sequenceBefore = (
      await db.query<any>(
        "select kind,fiscal_year,last_number from sales_v2_document_sequences order by kind,fiscal_year",
      )
    ).rows;
    await command(dueRequest, dueId);
    await command(payoutRequest, payoutId);
    assert.deepEqual(
      (
        await db.query<any>(
          "select kind,fiscal_year,last_number from sales_v2_document_sequences order by kind,fiscal_year",
        )
      ).rows,
      sequenceBefore,
      "Unknown exact replay never allocates a second SC/RF number",
    );
    // Actual invoice commands, not direct inserts into allocation ledgers.
    const profile: TaxProfile = {
      id: id(9101),
      effectiveFrom: "2017-07-01",
      status: "approved",
      hsn: "620442",
      description: "Fictional reviewed cotton garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Fictional test",
      evidence: "No real customer evidence",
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
    const makeStock = async () => {
      const stock = randomUUID(),
        barcode = `FICTIONAL-${stock}`;
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata,barcode) values($1,$2,1,$3,$4,'in_stock',$5,$6)",
        [stock, id(6), id(3), id(5), { pieceColour: "Navy" }, barcode],
      );
      return { stock, barcode };
    };
    const makeInvoice = async (
      options: {
        credit?: { id: string; amount: number };
        sourceOrder?: any;
        advanceId?: string;
        advanceAmount?: number;
        customer?: string;
      } = {},
    ) => {
      const stock = await makeStock(),
        event = randomUUID(),
        document: VoucherDocument = {
          id: randomUUID(),
          form: "si",
          h: {
            date,
            seller_gstin: "27AAACF1234A1Z3",
            tax_inclusive: true,
            supply_mode: "pickup",
            company_entity_id: id(3),
            godown: id(5),
            party: options.customer || id(200),
          },
          conf: {},
          history: [],
          lines: [
            {
              id: randomUUID(),
              pid: id(6),
              name: "Fictional cotton kurta",
              code: "CK18",
              qty: 1,
              unit: "pcs",
              rate: 1050,
              stockId: stock.stock,
              stockBarcode: stock.barcode,
              stockRevision: 0,
              pieceColour: "Navy",
              tax_profile: JSON.stringify(profile),
              handover: "Collect later",
              ...(options.sourceOrder
                ? {
                    sourceSalesOrderId: options.sourceOrder.id,
                    sourceSalesOrderLineId: options.sourceOrder.lines[0].id,
                    sourceSalesOrderRevision: options.sourceOrder.revision,
                  }
                : {}),
            },
          ],
        };
      document.taxSnapshot = saleTax(document).snapshot!;
      assert(document.taxSnapshot);
      const t = voucherTotalsFromTax(document, document.taxSnapshot),
        visit = {
          id: document.id,
          status: "active",
          revision: 0,
          document,
          ...(options.advanceAmount
            ? {
                advanceAllocations: [
                  {
                    id: options.advanceId || advance,
                    amount: options.advanceAmount,
                  },
                ],
              }
            : {}),
        };
      const payload = {
        requestHash: event,
        payments: [
          {
            id: event,
            mode: "UPI",
            amount:
              t.net -
              (options.credit?.amount || 0) -
              (options.advanceAmount || 0),
          },
        ],
        ...(options.credit
          ? { creditAllocations: [{ ...options.credit, kind: "advance" }] }
          : {}),
      };
      const financial = {
        ...t,
        lines: t.lines.map((l, i) => ({
          ...l,
          settledAmount: l.amount + (i === 0 ? t.round : 0),
        })),
      };
      return {
        visit,
        event,
        payload,
        financial,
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
    const inv1 = await makeInvoice({
        credit: { id: credit.operation, amount: 400 },
      }),
      inv2 = await makeInvoice({
        credit: { id: credit.operation, amount: 400 },
      });
    const creditRace = await Promise.allSettled([inv1.run(), inv2.run()]);
    assert.equal(
      creditRace.filter((r) => r.status === "fulfilled").length,
      1,
      "Exactly one concurrent explicit credit use commits",
    );
    assert.match(
      String(
        (
          creditRace.find(
            (r) => r.status === "rejected",
          ) as PromiseRejectedResult
        ).reason,
      ),
      /credit_already_spent/,
    );
    const chosen = creditRace[0].status === "fulfilled" ? inv1 : inv2;
    assert.equal(
      Number(
        (
          await db.query<any>("select paid from sales_visits where id=$1", [
            chosen.visit.id,
          ])
        ).rows[0].paid,
      ),
      1050,
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_advance_credit_allocations where grant_id=$1",
          [credit.operation],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_receipts where mode='Return credit' and status='allocated'",
        )
      ).rows[0].n,
      1,
    );
    assert.deepEqual(
      await chosen.run(),
      (
        creditRace.find(
          (r) => r.status === "fulfilled",
        ) as PromiseFulfilledResult<any>
      ).value,
      "Invoice replay never spends credit twice",
    );
    const historyUsed = (
      await db.query<any>(
        "select sales_v2_store_credit_history($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result;
    const used = readStoreCreditHistory(
      { ...historyUsed, documentVersion: 1, next: null },
      { entity: id(3), customer: id(200) },
    );
    assert.equal(used.available, 0);
    assert.equal(used.allocations[0].source_order_id, order.id);
    assert.equal(used.allocations[0].source_visit_id, null);
    assert(used.allocations[0].target_invoice);
    // A canceled order can settle only its existing liability, without changing
    // its demand/history or creating a fake invoice/production job.
    await db.query("select sales_order_command($1,$2,$3,$4,$5,'cancel',$6)", [
      id(1),
      id(2),
      id(9),
      id(3),
      randomUUID(),
      order,
    ]);
    const cancelled = await state();
    assert.equal(cancelled.remaining, 300);
    const later = {
      version: 1,
      action: "refund_due",
      advanceId: advance,
      orderRevision: cancelled.orderRevision,
      fulfilmentRevision: cancelled.fulfilmentRevision,
      date,
      amount: 300,
      reason: "Canceled remaining demand",
    };
    const cancelledResult = await command(later);
    assert.equal(cancelledResult.state.remaining, 0);
    assert.equal(cancelledResult.state.refundDue, 500);
    assert.deepEqual(
      await command(dueRequest, dueId),
      due,
      "Earlier exact operation replays even after cancellation and payouts",
    );
    await assert.rejects(
      db.query("update sales_advance_resolutions set amount=1 where id=$1", [
        dueId,
      ]),
      /immutable/,
    );
    const payoutNow = await state(),
      finalPay = {
        version: 1,
        action: "refund_payment",
        advanceId: advance,
        orderRevision: payoutNow.orderRevision,
        fulfilmentRevision: payoutNow.fulfilmentRevision,
        date,
        resolutionId: dueId,
        revision: 2,
        sent: true,
        payments: [
          { method: "Cash", amount: 125, reference: "" },
          { method: "Bank transfer", amount: 75, reference: "actual-bank" },
        ],
      };
    const payoutRace = await Promise.allSettled([
      command(finalPay),
      command(finalPay),
    ]);
    assert.equal(
      payoutRace.filter((r) => r.status === "fulfilled").length,
      1,
      "Concurrent partial payable settlement cannot pay twice",
    );
    assert.match(
      String(
        (
          payoutRace.find(
            (r) => r.status === "rejected",
          ) as PromiseRejectedResult
        ).reason,
      ),
      /advance_source_changed|advance_refund_changed/,
    );
    assert.equal((await state()).refunded, 300);
    assert.equal((await state()).refundDue, 300);
    const methods = (
      await db.query<any>(
        "select methods from sales_advance_refund_payments where resolution_id=$1 order by created_at,id",
        [dueId],
      )
    ).rows.flatMap((r) => r.methods);
    assert(
      methods.some(
        (m) => m.method === "Bank transfer" && m.reference === "actual-bank",
      ),
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select sum(amount)::numeric amount from accounting_transactions where transaction_type='refund'",
          )
        ).rows[0].amount,
      ),
      300,
    );
    // Real invoice application and refund conversion compete for one original
    // advance row. The losing whole transaction leaves no stock/SI/allocation.
    const raceOrder = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [
          id(1),
          id(2),
          id(9),
          id(3),
          randomUUID(),
          {
            ...order,
            id: randomUUID(),
            revision: 0,
            lines: [{ ...order.lines[0], id: randomUUID(), quantity: 1 }],
          },
        ],
      )
    ).rows[0].result.order;
    const raceAdvance = randomUUID();
    await db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
      id(1),
      id(2),
      id(3),
      id(9),
      raceOrder.id,
      raceAdvance,
      {
        action: "advance",
        orderRevision: raceOrder.revision,
        revision: 0,
        amount: 500,
        method: "UPI",
        reference: "race-receipt",
        date,
        received: true,
      },
    ]);
    const invoiceRace = await makeInvoice({
      sourceOrder: raceOrder,
      advanceId: raceAdvance,
      advanceAmount: 500,
    });
    const resolveRace = () =>
      db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
        id(1),
        id(2),
        id(3),
        id(9),
        raceOrder.id,
        randomUUID(),
        {
          action: "advance_aftercare",
          request: {
            version: 1,
            action: "refund_due",
            advanceId: raceAdvance,
            orderRevision: raceOrder.revision,
            fulfilmentRevision: 1,
            date,
            amount: 500,
            reason: "Actual customer refund requested",
          },
          demo: false,
        },
      ]);
    const applicationRace = await Promise.allSettled([
      invoiceRace.run(),
      resolveRace(),
    ]);
    assert.equal(
      applicationRace.filter((r) => r.status === "fulfilled").length,
      1,
      "Only invoice application OR liability resolution consumes the source",
    );
    assert.match(
      String(
        (
          applicationRace.find(
            (r) => r.status === "rejected",
          ) as PromiseRejectedResult
        ).reason,
      ),
      /advance_already_applied|advance_source_changed/,
    );
    const raced = (
      await db.query<any>(
        "select sales_v2_advance_aftercare_state($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), raceOrder.id],
      )
    ).rows[0].result;
    readAdvanceAftercareState(raced, { entity: id(3), orderId: raceOrder.id });
    assert.equal(raced.remaining, 0);
    assert.equal(raced.applied + raced.refundDue, 500);
    const invoiceCommitted = (
      await db.query<any>(
        "select count(*)::int n from sales_visits where id=$1 and status='confirmed'",
        [invoiceRace.visit.id],
      )
    ).rows[0].n;
    assert.equal(
      invoiceCommitted,
      applicationRace[0].status === "fulfilled" ? 1 : 0,
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_order_advance_allocations where advance_id=$1",
          [raceAdvance],
        )
      ).rows[0].n,
      invoiceCommitted,
    );
    console.log(
      `PASS ${db.native ? "native PostgreSQL multi-client races" : "PGlite serial-equivalent"} advance aftercare: refund due is not payout; partial actual split-method RF, genuine same-customer SC/redemption, unchanged receipt/canceled demand, correct account/fulfilment/I32/cancellation reads, changed/foreign/unsupported transfer denial, immutable/private INVOKER sources, exact replay, credit double-spend + refund payout + invoice-versus-resolution races with full loser rollback.`,
    );
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
