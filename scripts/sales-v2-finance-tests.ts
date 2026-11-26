import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import type { TaxProfile } from "../lib/tax/classification";
import { amountCorrectionPreview } from "../lib/threadflo/sales-finance";
import { assertAftercareDocuments } from "./sales-v2-aftercare-document-assertions";
import { assertStoreCreditDocuments } from "./sales-v2-store-credit-document-assertions";
async function main() {
  const db = await salesV2FinancialFixture({checkoutReceipts:true,readProjections:true});
  try {
    const profile: TaxProfile = {
      id: id(201),
      effectiveFrom: "2017-07-01",
      status: "approved",
      hsn: "620442",
      description: "Reviewed woven cotton garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Fictional tax review",
      evidence: "Fictional SQL test only",
    };
    const document: VoucherDocument = {
      id: id(210),
      form: "si",
      h: {
        date: "2026-11-01",
        seller_gstin: "27AAACF1234A1Z3",
        tax_inclusive: true,
        supply_mode: "pickup",
        company_entity_id: id(3),
        godown: id(5),
        party: id(200),
        discount_ch: 600,
      },
      conf: {},
      history: [],
      lines: [
        {
          id: id(211),
          pid: id(6),
          name: "Cotton kurta",
          code: "CK18",
          qty: 20,
          unit: "pcs",
          rate: 1000,
          tax_profile: JSON.stringify(profile),
        },
        {
          id: id(212),
          pid: id(6),
          name: "Kids shirt",
          code: "KS10",
          qty: 20,
          unit: "pcs",
          rate: 630,
          tax_profile: JSON.stringify(profile),
        },
      ],
    };
    const tax = saleTax(document);
    assert.deepEqual(tax.issues, []);
    assert(tax.snapshot);
    document.taxSnapshot = tax.snapshot;
    assert.equal(tax.snapshot.totals.payable, 3200000);
    const source = {
      id: document.id,
      revision: 1,
      status: "confirmed",
      document,
    };
    await db.query(
      "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,total,paid,revision) values($1,$2,$3,$4,$5,$6,$7,$8,$9,32000,12000,1)",
      [
        document.id,
        id(1),
        id(2),
        id(3),
        id(5),
        id(200),
        id(9),
        source,
        "confirmed",
      ],
    );
    const sale = (
      await db.query<any>(
        "insert into sale_entries(business_group_id,company_entity_id,customer_id,sale_date,total,status,sales_visit_id) values($1,$2,$3,'2026-11-01',32000,'confirmed',$4) returning id",
        [id(2), id(3), id(200), document.id],
      )
    ).rows[0].id;
    // The original issued immutable snapshot is seeded as a source fixture, not
    // reissued by this financial command.
    await db.exec(
      "alter table sales_visits disable trigger freeze_sales_tax_snapshot",
    );
    await db.query("update sales_visits set sale_id=$1 where id=$2", [
      sale,
      document.id,
    ]);
    await db.exec(
      "alter table sales_visits enable trigger freeze_sales_tax_snapshot",
    );
    for (const line of document.lines)
      await db.query(
        "insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total,handed) values($1,$2,$3,$4,$5,$6,$5)",
        [
          line.id,
          document.id,
          id(6),
          line,
          20,
          line.id === id(211) ? 20000 : 12000,
        ],
      );
    const initial = randomUUID();
    await db.query(
      "insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id) values($1,$2,$3,'payment','{}',$4)",
      [initial, document.id, id(1), id(9)],
    );
    await db.query(
      "insert into sales_receipts(visit_id,event_id,amount,mode) values($1,$2,12000,'UPI')",
      [document.id, initial],
    );
    const before = (
      await db.query<any>(
        "select document,total,sale_id from sales_visits where id=$1",
        [document.id],
      )
    ).rows[0];
    const preview = amountCorrectionPreview(document, [
      { lineId: id(211), unitPrice: 995 },
    ]);
    assert.equal(preview.amount, 100);
    const request = {
      revision: 1,
      date: "2026-11-02",
      reason: "Agreed unit-price correction",
      settlement: "Refund later",
      legalReview: {
        annualReturnNotFiled: true,
        taxEligibilityReviewed: true,
        recipientTaxReviewed: true,
      },
    };
    async function adjust(
      req = request,
      op = randomUUID(),
      actor = id(9),
      value = preview,
    ) {
      return (
        await db.query<any>(
          "select sales_v2_adjust_amount($1,$2,$3,$4,$5,$6,$7,$8) result",
          [id(1), id(2), id(3), actor, document.id, op, req, value],
        )
      ).rows[0].result;
    }
    const op = randomUUID(),
      adjustment = await adjust(request, op);
    assert.equal(adjustment.balanceDue, 19900);
    const balance = async () =>
      Number(
        (
          await db.query<any>(
            "select sales_customer_balance($1,$2,$3,null) value",
            [id(1), id(3), id(200)],
          )
        ).rows[0].value,
      );
    const duePage = async () =>
      (
        await db.query<any>(
          "select sales_home_page_for_actor($1,$2,$3,$4,'Payment due','',0,20) result",
          [id(9), id(1), id(2), id(3)],
        )
      ).rows[0].result;
    assert.equal(await balance(), 19900);
    assert.equal(
      (await duePage()).visits[0].balance_due,
      19900,
      "History uses corrected due before filtering/pagination",
    );
    assert.equal(adjustment.settlement, "Balance adjustment");
    assert.equal(adjustment.refundDue, 0);
    assert.deepEqual(await adjust(request, op), adjustment);
    await assert.rejects(
      adjust({ ...request, reason: "Changed" }, op),
      /operation_payload_changed/,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select document,total,sale_id from sales_visits where id=$1",
          [document.id],
        )
      ).rows[0],
      before,
      "Issued legal document stays unchanged",
    );
    assert.equal(
      (await db.query<any>("select count(*) n from sales_refund_payables"))
        .rows[0].n,
      0,
      "Unpaid correction is not a refund or cash",
    );
    await db.query("insert into user_profiles values($1,$2,'sales')", [
      id(202),
      id(1),
    ]);
    await db.query(
      'insert into entity_access values($1,$2,\'{"view":true,"sales_entry":true}\')',
      [id(202), id(3)],
    );
    await assert.rejects(
      adjust({ ...request, revision: 2 }, randomUUID(), id(202)),
      /permission/,
    );
    const state = async () =>
      (
        await db.query<any>(
          "select sales_v2_financial_state($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), document.id],
        )
      ).rows[0].result;
    async function collect(
      amount: number,
      mode: string,
      revision: number,
      event = randomUUID(),
      collector = id(9),
    ) {
      const payload = {
        requestHash: event,
        payments: [{ id: event, amount, mode }],
        accountingDate: "2026-11-02",
      };
      return (
        await db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) result",
          [
            id(1),
            id(2),
            collector,
            document.id,
            revision,
            event,
            "payment",
            {},
            payload,
            {},
          ],
        )
      ).rows[0].result;
    }
    let cash = randomUUID();
    if(db.native){
      const second= randomUUID();await db.query('insert into user_profiles values($1,$2,\'owner\')',[id(203),id(1)]);
      const raced=await Promise.allSettled([collect(8000,'Cash',2,cash),collect(8000,'Cash',2,second,id(203))]);
      assert.equal(raced.filter(result=>result.status==='fulfilled').length,1,'Two actors with the same reviewed revision can collect only once');
      assert.match(String((raced.find(result=>result.status==='rejected') as PromiseRejectedResult).reason),/revision_conflict/);
      if(raced[1].status==='fulfilled')cash=second;
    }else await collect(8000, "Cash", 2, cash);
    assert.equal((await state()).balanceDue, 11900);
    const receiptBeforeReplay=(await db.query<any>('select * from sales_collection_documents where event_id=$1',[cash])).rows[0];
    assert.equal(Number(receiptBeforeReplay.amount),8000);
    assert.equal(Number(receiptBeforeReplay.due_before),19900);
    assert.equal(Number(receiptBeforeReplay.due_after),11900);
    assert.equal(Number(receiptBeforeReplay.actual_received_total),20000);
    assert.match(receiptBeforeReplay.reference,/^RC\/2627\/000001$/);
    assert.deepEqual(receiptBeforeReplay.snapshot.methods,[{mode:'Cash',amount:8000,reference:''}]);
    const collector=(await db.query<any>('select actor_id from sales_visit_events where id=$1',[cash])).rows[0].actor_id;
    await collect(8000, "Cash", 2, cash,collector);
    assert.deepEqual((await db.query<any>('select * from sales_collection_documents where event_id=$1',[cash])).rows[0],receiptBeforeReplay,'Replay retains the identical immutable receipt number/date/balance snapshot');
    assert.equal(
      (await state()).balanceDue,
      11900,
      "Receipt replay does not collect again",
    );
    await assert.rejects(
      collect(12000, "Bank transfer", 3),
      /payment_exceeds_corrected_balance/,
    );
    await collect(11900, "Bank transfer", 3);
    const receiptDocuments=(await db.query<any>('select * from sales_collection_documents where visit_id=$1 order by reference',[document.id])).rows;
    assert.equal(receiptDocuments.length,2,'No invented document for the historical initial receipt or failed overcollection');
    assert.equal(Number(receiptDocuments[1].due_before),11900);
    assert.equal(Number(receiptDocuments[1].due_after),0);
    assert.equal(Number(receiptDocuments[1].actual_received_total),31900);
    await assert.rejects(db.query('update sales_collection_documents set amount=1 where event_id=$1',[cash]),/immutable/);
    await assert.rejects(db.query('delete from sales_collection_documents where event_id=$1',[cash]),/immutable/);
    assert.equal((await state()).balanceDue, 0);
    assert.equal(await balance(), 0);
    assert.equal(
      (await duePage()).total,
      0,
      "Fully settled corrected invoice disappears from Payment due",
    );
    const account = (
      await db.query<any>(
        "select party_account_read($1,$2,$3,$4,$5,'customer',0) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result;
    assert.equal(account.summary.balanceDue, 0);
    assert.equal(account.summary.actualCollected, 31900);
    assert.equal(account.summary.amountCorrections, 100);
    assert.equal(
      (await db.query<any>("select sum(amount) n from sales_receipts")).rows[0]
        .n,
      "31900.00",
    );
    assert.equal(
      (await db.query<any>("select count(*) n from inventory_movements"))
        .rows[0].n,
      0,
      "Corrections/Collections never move stock",
    );
    assert.equal(account.amountCorrections.length, 1);
    assert.throws(
      () =>
        amountCorrectionPreview(document, [
          { lineId: id(211), unitPrice: 1000 },
        ]),
      /positive difference/,
    );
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
    let ordinal = 300;
    async function issue(
      quantity = 2,
      price = 1050,
      paid = quantity * price,
      creditAllocations: unknown[] = [],
      actor = id(9),
    ) {
      const n = ordinal;
      ordinal += 10;
      const stock = id(n + 1),
        doc: VoucherDocument = {
          ...structuredClone(document),
          id: id(n),
          h: { ...document.h, discount_ch: 0, date: "2026-11-03" },
          lines: [
            {
              id: id(n + 2),
              pid: id(6),
              name: "Fictional cotton kurta",
              code: "CK18",
              qty: quantity,
              unit: "pcs",
              rate: price,
              tax_profile: JSON.stringify(profile),
              stockId: stock,
              handover: "Take now",
            },
          ],
        };
      delete doc.taxSnapshot;
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata) values($1,$2,$3,$4,$5,'in_stock','{}')",
        [stock, id(6), quantity, id(3), id(5)],
      );
      doc.taxSnapshot = saleTax(doc).snapshot!;
      assert(doc.taxSnapshot);
      const totals = voucherTotalsFromTax(doc, doc.taxSnapshot),
        event = randomUUID();
      const v = { id: doc.id, revision: 0, status: "active", document: doc };
      const payload = {
        requestHash: event,
        payments: paid ? [{ id: event, amount: paid, mode: "UPI" }] : [],
        creditAllocations,
        allowCredit: false,
      };
      const financial = {
        ...totals,
        lines: totals.lines.map((l, i) => ({
          ...l,
          settledAmount: l.amount + (i === 0 ? totals.round : 0),
        })),
      };
      const commit = async () =>
        (
          await db.query<any>(
            "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true) result",
            [id(1), id(2), actor, doc.id, event, v, payload, financial],
          )
        ).rows[0].result;
      return { doc, stock, event, commit, visit: v, payload, financial };
    }
    const paidSource = await issue();
    await paidSource.commit();
    const paidPreview = amountCorrectionPreview(paidSource.doc, [
      { lineId: paidSource.doc.lines[0].id, unitPrice: 1000 },
    ]);
    assert.equal(paidPreview.amount, 100);
    async function correction(
      source: typeof paidSource,
      settlement: string,
      extra = {},
    ) {
      const event = randomUUID(),
        reduction = amountCorrectionPreview(source.doc, [
          { lineId: source.doc.lines[0].id, unitPrice: 1000 },
        ]);
      const revision = (
        await db.query<any>("select revision from sales_visits where id=$1", [
          source.doc.id,
        ])
      ).rows[0].revision;
      return (
        await db.query<any>(
          "select sales_v2_adjust_amount($1,$2,$3,$4,$5,$6,$7,$8) result",
          [
            id(1),
            id(2),
            id(3),
            id(9),
            source.doc.id,
            event,
            { ...request, revision, date: "2026-11-04", settlement, ...extra },
            reduction,
          ],
        )
      ).rows[0].result;
    }
    const liability = await correction(paidSource, "Refund later");
    assert.equal(liability.refundDue, 100);
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from sales_receipts where visit_id=$1 and mode='Refund'",
          [paidSource.doc.id],
        )
      ).rows[0].n,
      0,
    );
    const credited = await issue();
    await credited.commit();
    const grant = await correction(credited, "Store credit");
    assert.equal(grant.creditIssued, 100);
    const credits = (
      await db.query<any>(
        "select sales_v2_customer_credits($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result.credits;
    assert.equal(credits.find((c: any) => c.id === grant.id).remaining, 100);
    await db.query("insert into user_profiles values($1,$2,'owner')", [
      id(203),
      id(1),
    ]);
    const redemption = await issue(1, 1950, 1850, [
        { kind: "adjustment", id: grant.id, amount: 100 },
      ]),
      competing = await issue(
        1,
        1950,
        1850,
        [{ kind: "adjustment", id: grant.id, amount: 100 }],
        id(203),
      );
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from sales_adjustment_credit_allocations",
        )
      ).rows[0].n,
      0,
      "Selecting draft credits does not consume them",
    );
    if (db.native) {
      const race = await Promise.allSettled([
        redemption.commit(),
        competing.commit(),
      ]);
      assert.equal(
        race.filter((r) => r.status === "fulfilled").length,
        1,
        "Two distinct actors cannot spend the same grant",
      );
    } else {
      await redemption.commit();
      await assert.rejects(competing.commit(), /credit_already_spent/);
    }
    assert.equal(
      (
        await db.query<any>(
          "select sum(amount) n from sales_adjustment_credit_allocations where grant_id=$1",
          [grant.id],
        )
      ).rows[0].n,
      "100.00",
    );
    const paidRefund = await issue();
    await paidRefund.commit();
    await assert.rejects(
      correction(paidRefund, "Refund paid", {
        method: "UPI",
        paymentReference: "",
        paymentSent: false,
      }),
      /verify_actual_refund/,
    );
    const paidAdjustment = await correction(paidRefund, "Refund paid", {
      method: "UPI",
      paymentReference: "FICTIONAL-UPI-ADJ",
      paymentSent: true,
    });
    assert.equal(
      (
        await db.query<any>(
          "select paid from sales_refund_payables where id=$1",
          [paidAdjustment.id],
        )
      ).rows[0].paid,
      "100.00",
    );
    const returned = await issue();
    await returned.commit();
    const returnOp = randomUUID(),
      returnPayload = {
        requestHash: returnOp,
        refundPayableVersion: 1,
        outcome: "Refund",
        refundMethod: "UPI",
        accountingDate: "2026-11-05",
        actualRefund: { sent: true, reference: "" },
        lines: [
          {
            id: returned.doc.lines[0].id,
            quantity: 1,
            condition: "Sellable",
            disposition: "Back to sale",
            checked: true,
          },
        ],
      };
    const rev = (
      await db.query<any>("select revision from sales_visits where id=$1", [
        returned.doc.id,
      ])
    ).rows[0].revision;
    async function physicalReturn(
      payload: Record<string, unknown> = returnPayload,
      event: string = returnOp,
    ) {
      return (
        await db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,$5,$6,'return','{}',$7,'{}',true) result",
          [id(1), id(2), id(9), returned.doc.id, rev, event, payload],
        )
      ).rows[0].result;
    }
    const invalid = {
      ...returnPayload,
      requestHash: "invalid",
      actualRefund: { sent: false, reference: "" },
    };
    await assert.rejects(
      physicalReturn(invalid, randomUUID()),
      /verify_actual_refund/,
    );
    assert.equal(
      Number(
        (
          await db.query<any>("select returned from sales_visits where id=$1", [
            returned.doc.id,
          ])
        ).rows[0].returned,
      ),
      0,
      "Failed payout rolls physical return back",
    );
    const result = await physicalReturn();
    assert.deepEqual(await physicalReturn(), result);
    assert.equal(
      (
        await db.query<any>(
          "select paid from sales_refund_payables where id=$1",
          [returnOp],
        )
      ).rows[0].paid,
      "1050.00",
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from sales_receipts where visit_id=$1 and mode='Refund'",
          [returned.doc.id],
        )
      ).rows[0].n,
      1,
      "Atomic refund replay has one payout",
    );
    const creditSource = await issue();
    await creditSource.commit();
    const creditReturnOp = randomUUID();
    const creditSourceRevision = (
      await db.query<any>("select revision from sales_visits where id=$1", [
        creditSource.doc.id,
      ])
    ).rows[0].revision;
    await db.query(
      "select sales_visit_command($1,$2,$3,$4,$5,$6,'return','{}',$7,'{}',true)",
      [
        id(1),
        id(2),
        id(9),
        creditSource.doc.id,
        creditSourceRevision,
        creditReturnOp,
        {
          requestHash: creditReturnOp,
          outcome: "Store credit",
          location: id(5),
          lines: [
            {
              id: creditSource.doc.lines[0].id,
              quantity: 1,
              condition: "Sellable",
              disposition: "Back to sale",
              checked: true,
            },
          ],
        },
      ],
    );
    const storeCredit = (
      await db.query<any>(
        "select id,credit_remaining from sales_return_resolutions where event_id=$1",
        [creditReturnOp],
      )
    ).rows[0];
    assert.equal(Number(storeCredit.credit_remaining), 1050);
    const draftUsingCredit = await issue(1, 1950, 900, [
      { kind: "return", id: storeCredit.id, amount: 1050 },
    ]);
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select credit_remaining from sales_return_resolutions where id=$1",
            [storeCredit.id],
          )
        ).rows[0].credit_remaining,
      ),
      1050,
      "Draft selection never spends SC-1050",
    );
    await draftUsingCredit.commit();
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select credit_remaining from sales_return_resolutions where id=$1",
            [storeCredit.id],
          )
        ).rows[0].credit_remaining,
      ),
      0,
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select sum(amount) n from sales_receipts where visit_id=$1 and mode not in ('Return credit','Advance applied','Refund')",
            [draftUsingCredit.doc.id],
          )
        ).rows[0].n,
      ),
      900,
      "1050 credit plus only 900 actual UPI settles the 1950 invoice",
    );

    // Exchange commits the original return, replacement invoice and genuine
    // top-up atomically. A stock conflict must undo the original return too.
    const exchangeSource = await issue();
    await exchangeSource.commit();
    const replacement = await issue(1, 1950, 900),
      exchangeOp = randomUUID();
    const exchangeRevision = (
      await db.query<any>("select revision from sales_visits where id=$1", [
        exchangeSource.doc.id,
      ])
    ).rows[0].revision;
    const exchangeDoc = {
      ...replacement.visit,
      exchange: {
        sourceId: exchangeSource.doc.id,
        sourceRevision: exchangeRevision,
        location: id(5),
        value: 1050,
        lines: [
          {
            id: exchangeSource.doc.lines[0].id,
            quantity: 1,
            condition: "Damaged",
            disposition: "Hold for check",
            checked: false,
          },
        ],
      },
    };
    const exchangePayload = {
      ...replacement.payload,
      requestHash: exchangeOp,
      sourceId: exchangeSource.doc.id,
      sourceRevision: exchangeRevision,
      returnPayload: {
        outcome: "Store credit",
        location: id(5),
        lines: exchangeDoc.exchange.lines,
      },
    };
    const exchangeCommit = async () =>
      (
        await db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,0,$5,'exchange',$6,$7,$8,true) result",
          [
            id(1),
            id(2),
            id(9),
            replacement.doc.id,
            exchangeOp,
            exchangeDoc,
            exchangePayload,
            replacement.financial,
          ],
        )
      ).rows[0].result;
    await db.query(
      "update inventory_units set quantity=0,status='archived' where id=$1",
      [replacement.stock],
    );
    await assert.rejects(exchangeCommit(), /stock|piece|unavailable/);
    assert.equal(
      Number(
        (
          await db.query<any>("select returned from sales_visits where id=$1", [
            exchangeSource.doc.id,
          ])
        ).rows[0].returned,
      ),
      0,
      "Replacement conflict rolls back the original physical return",
    );
    await db.query(
      "update inventory_units set quantity=1,status='in_stock' where id=$1",
      [replacement.stock],
    );
    const exchanged = await exchangeCommit();
    assert.deepEqual(
      await exchangeCommit(),
      exchanged,
      "Uncertain exchange retry returns the original replacement",
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select sum(amount) n from sales_receipts where visit_id=$1 and mode='UPI'",
            [replacement.doc.id],
          )
        ).rows[0].n,
      ),
      900,
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from inventory_units where metadata->>'returnLine'=$1 and metadata->>'condition'='held' and status='damaged'",
          [exchangeSource.doc.lines[0].id],
        )
      ).rows[0].n,
      1,
      "Damaged original remains in owner-gated hold",
    );
    console.log(
      "PASS paid correction: exclusive refund-due / customer credit / actual payout; 1950 invoice with 100 credit + 1850 real UPI; draft leaves credit intact; two-actor redemption conflict; atomic physical return + actual payout rolls back and replays exactly.",
    );
    const sequential = await issue();
    await sequential.commit();
    const firstReduction = amountCorrectionPreview(sequential.doc, [
      { lineId: sequential.doc.lines[0].id, unitPrice: 1000 },
    ]);
    const secondReduction = amountCorrectionPreview(
      sequential.doc,
      [{ lineId: sequential.doc.lines[0].id, unitPrice: 990 }],
      firstReduction.revised,
      { [sequential.doc.lines[0].id]: 1000 },
    );
    const priorRevision = (
      await db.query<any>("select revision from sales_visits where id=$1", [
        sequential.doc.id,
      ])
    ).rows[0].revision;
    // Equal transaction timestamps and reverse-sorted UUIDs must not reorder
    // tax snapshots. The locked source revision is the authoritative sequence.
    await db.exec("begin");
    try {
      for (const [offset, operation, value] of [
        [0, id(9900), firstReduction],
        [1, id(9899), secondReduction],
      ] as const)
        await db.query(
          "select sales_v2_adjust_amount($1,$2,$3,$4,$5,$6,$7,$8)",
          [
            id(1),
            id(2),
            id(3),
            id(9),
            sequential.doc.id,
            operation,
            {
              ...request,
              revision: priorRevision + offset,
              date: "2026-11-04",
              settlement: "Refund later",
            },
            value,
          ],
        );
      const ordered = (
        await db.query<any>(
          "select sales_v2_financial_state($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), sequential.doc.id],
        )
      ).rows[0].result;
      assert.deepEqual(
        ordered.adjustments.map((a: any) => a.id),
        [id(9900), id(9899)],
      );
      assert.equal(ordered.adjusted, 120);
      assert.deepEqual(
        ordered.adjustments.at(-1).snapshot.revised,
        secondReduction.revised,
      );
      await db.exec("commit");
    } catch (error) {
      await db.exec("rollback");
      throw error;
    }
    console.log(
      "PASS successive price corrections use locked source revision, not timestamp/UUID ordering, and preserve their original tax snapshots.",
    );
    for (const method of ["Cash", "UPI", "Bank transfer", "Card"]) {
      const source = await issue();
      await source.commit();
      const original = (await db.query<any>("select document,total from sales_visits where id=$1", [source.doc.id])).rows[0];
      const revision = (await db.query<any>("select revision from sales_visits where id=$1", [source.doc.id])).rows[0].revision;
      const operation = randomUUID();
      const value = amountCorrectionPreview(source.doc, [{ lineId: source.doc.lines[0].id, unitPrice: 1000 }]);
      const req = { ...request, revision, date: "2026-11-04", settlement: "Refund paid", method, paymentReference: "", paymentSent: true };
      const run = (body = req, event = operation, actor = id(9)) => db.query<any>("select sales_v2_adjust_amount($1,$2,$3,$4,$5,$6,$7,$8) result", [id(1),id(2),id(3),actor,source.doc.id,event,body,value]);
      const before = Number((await db.query<any>("select count(*) n from inventory_movements")).rows[0].n);
      for (const bad of [{ ...req, paymentSent: false }, { ...req, method: "Unknown" }, { ...req, paymentReference: null }, { ...req, paymentReference: "x".repeat(201) }])
        await assert.rejects(run(bad as typeof req, randomUUID()), /verify_actual_refund/);
      await assert.rejects(run(req, randomUUID(), id(202)), /permission/);
      const result = (await run()).rows[0].result;
      assert.deepEqual((await run()).rows[0].result,result);
      await assert.rejects(run({ ...req, paymentReference: "different" }), /operation_payload_changed/);
      const payouts = (await db.query<any>("select r.amount,e.payload from sales_receipts r join sales_visit_events e on e.id=r.event_id where r.visit_id=$1 and r.mode='Refund'", [source.doc.id])).rows;
      assert.equal(payouts.length,1);
      assert.equal(Number(payouts[0].amount),100);
      assert.equal(payouts[0].payload.refundReference, "");
      assert.equal(payouts[0].payload.refundMethod,method);
      assert.equal(Number((await db.query<any>("select count(*) n from inventory_movements")).rows[0].n), before);
      assert.deepEqual((await db.query<any>("select document,total from sales_visits where id=$1", [source.doc.id])).rows[0],original);
    }
    const capability = (await db.query<any>("select sales_v2_optional_refund_reference_version() n")).rows[0].n;
    assert.equal(capability,1);
    for (const role of ["anon","authenticated"]) {
      await db.exec(`set role ${role}`);
      try { await assert.rejects(db.query("select sales_v2_optional_refund_reference_version()"), /permission denied/); }
      finally { await db.exec("reset role"); }
    }
    console.log("PASS optional refund references: Cash/UPI/Bank/Card blank external text preserves explicit-sent/type/length/method/actor guards, exact replay, one actual payout, immutable source and no correction stock effect; blank-reference physical return remains atomic and idempotent; capability default-deny.");
    await assertAftercareDocuments(db);
    await assertStoreCreditDocuments(db);
    console.log(
      "PASS Sales V2 finance: immutable reviewed source, Meera 32000 - 100 - 12000 - 8000 - 11900 = 0; actual receipts 31900; exact replay, overcollection and permission guards; no physical stock effects.",
    );
  } catch (error) {
    // Preserve the actual SQL/assertion cause if the WASM fixture subsequently
    // fails while shutting down after an exception.
    console.error("Sales V2 finance failure before fixture shutdown:", error);
    throw error;
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
