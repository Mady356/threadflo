import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import type { TaxProfile } from "../lib/tax/classification";
import { amountCorrectionPreview } from "../lib/threadflo/sales-finance";

async function main() {
  const db = await salesV2FinancialFixture({ checkoutReceipts: true, readProjections: true, returnBalanceFirst:true });
  try {
    const profile: TaxProfile = { id: id(8201), effectiveFrom: "2017-07-01", status: "approved", hsn: "620442", description: "Reviewed fictional woven garment", category: "dress", form: "finished garment", construction: "woven", fibre: "cotton", rule: "apparel", treatment: "standard", source: "manual", reference: "Fictional review", evidence: "SQL fixture only" };
    const master = (await db.query<any>("select coalesce(item_master_id,id) id from products where id=$1", [id(6)])).rows[0].id;
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [id(2), master, profile]);
    async function issue(quantity = 2, paid = 600, secondLine = false) {
      const stock = randomUUID(), event = randomUUID();
      const doc: VoucherDocument = { id: randomUUID(), form: "si", h: { date: "2026-11-03", seller_gstin: "27AAACF1234A1Z3", tax_inclusive: true, supply_mode: "pickup", company_entity_id: id(3), godown: id(5), party: id(200), discount_ch: 0 }, conf: {}, history: [], lines: [{ id: randomUUID(), pid: id(6), name: "Fictional cotton kurta", code: "CK18", qty: quantity, unit: "pcs", rate: 1050, tax_profile: JSON.stringify(profile), stockId: stock, handover: "Take now" }] };
      await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata) values($1,$2,$3,$4,$5,'in_stock','{}')", [stock, id(6), quantity, id(3), id(5)]);
      if(secondLine){const extraStock=randomUUID();await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata) values($1,$2,1,$3,$4,'in_stock','{}')",[extraStock,id(6),id(3),id(5)]);doc.lines.push({...doc.lines[0],id:randomUUID(),qty:1,rate:2100,stockId:extraStock});}
      doc.taxSnapshot = saleTax(doc).snapshot!;
      const totals = voucherTotalsFromTax(doc, doc.taxSnapshot);
      await db.query("select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true)", [id(1), id(2), id(9), doc.id, event, { id: doc.id, revision: 0, status: "active", document: doc }, { requestHash: event, payments: paid ? [{ id: event, amount: paid, mode: "UPI" }] : [], creditAllocations: [], allowCredit: true }, { ...totals, lines: totals.lines.map((line, i) => ({ ...line, settledAmount: line.amount + (i === 0 ? totals.round : 0) })) }]);
      return { doc, stock };
    }
    type Source = Awaited<ReturnType<typeof issue>>;
    async function state(source: Source) { return (await db.query<any>("select revision,paid,returned,total,document,sales_v2_due(id) due from sales_visits where id=$1", [source.doc.id])).rows[0]; }
    async function snapshot(source: Source) { return (await db.query<any>(`select jsonb_build_object('visit',(select to_jsonb(v) from sales_visits v where id=$1),'lines',(select jsonb_agg(l order by id) from sales_visit_lines l where visit_id=$1),'events',(select jsonb_agg(e order by id) from sales_visit_events e where visit_id=$1),'resolutions',(select jsonb_agg(r order by id) from sales_return_resolutions r where visit_id=$1),'payables',(select jsonb_agg(p order by id) from sales_refund_payables p where visit_id=$1),'receipts',(select jsonb_agg(r order by id) from sales_receipts r where visit_id=$1),'allocations',(select jsonb_agg(a order by event_id) from sales_return_financial_allocations a where visit_id=$1),'sequences',(select jsonb_agg(s order by kind,fiscal_year) from sales_v2_document_sequences s)) result`, [source.doc.id])).rows[0].result; }
    async function prepare(source: Source, quantity: number, outcome = "Refund", value = quantity * 1050, extra: Record<string, unknown> = {}) {
      const current = await state(source), due = Number(current.due), event = randomUUID();
      const payload = { requestHash: event, outcome, ...(outcome === "Refund" ? { refundPayableVersion: 1, refundMethod: "UPI" } : {}), accountingDate: "2026-11-05", returnAllocation: { version: 1, dueBefore: due, returnValue: value, balanceReduction: Math.min(due, value), excess: Math.max(0, value - due) }, lines: [{ id: source.doc.lines[0].id, quantity, condition: "Sellable", disposition: "Back to sale", checked: true }], ...extra };
      const run = (body: Record<string, unknown> = payload, operation = event, actor = id(9), entityBusiness = id(1)) => db.query<any>("select sales_visit_command($1,$2,$3,$4,$5,$6,'return','{}',$7,'{}',true) result", [entityBusiness, id(2), actor, source.doc.id, current.revision, operation, body]).then(result => result.rows[0].result);
      return { event, payload, run };
    }
    const first = await issue();
    const immutable = (await state(first)).document;
    const one = await prepare(first, 1);
    const before = await snapshot(first);
    const { returnAllocation: _review, ...missing } = one.payload;
    await assert.rejects(one.run(missing), /review_return_balance_allocation/);
    assert.deepEqual(await snapshot(first), before, "No stock, money, document or counter changes without reviewed split");
    await assert.rejects(one.run({ ...one.payload, returnAllocation: { ...one.payload.returnAllocation, excess: 1 } }), /review_return_balance_allocation/);
    const ack = await one.run();
    assert.deepEqual(await one.run(), ack, "Identical retry retains exact original acknowledgement");
    assert.deepEqual([Number((await state(first)).paid), Number((await state(first)).returned), Number((await state(first)).due)], [600, 1050, 450]);
    assert.equal(Number((await db.query<any>("select count(*) n from sales_refund_payables where visit_id=$1", [first.doc.id])).rows[0].n), 0);
    const firstAccount = (await db.query<any>("select party_account_read($1,$2,$3,$4,$5,'customer',0) result", [id(1), id(2), id(3), id(9), id(200)])).rows[0].result;
    assert.equal(firstAccount.summary.refundDue, 0, "A balance-only physical return is not a cash liability");
    await assert.rejects(one.run({ ...one.payload, requestHash: "changed-intent", refundMethod: "Cash" }), /idempotency|operation|payload|replay/i);
    await assert.rejects(one.run(one.payload, one.event, id(991)), /scope|author|actor|profile|member|permission/i);
    await assert.rejects(one.run(one.payload, one.event, id(9), id(992)), /scope|business|profile|member|permission|actor/i);
    const allocation = (await db.query<any>("select * from sales_return_financial_allocations where event_id=$1", [one.event])).rows[0];
    assert.deepEqual([Number(allocation.return_value), Number(allocation.balance_reduction), Number(allocation.excess)], [1050, 1050, 0]);
    // Use the authoritative kept-unit projection rather than original quantity.
    const finance = (await db.query<any>("select sales_v2_financial_state($1,$2,$3,$4,$5) result", [id(1), id(2), id(3), id(9), first.doc.id])).rows[0].result;
    const keptPreview = amountCorrectionPreview(first.doc, [{ lineId: first.doc.lines[0].id, unitPrice: 1000 }], undefined, undefined, finance.lineBasis);
    assert.equal(keptPreview.amount, 50);
    assert.equal(finance.returnAllocationVersion, 1);
    const correctionEvent = randomUUID();
    await db.query("select sales_v2_adjust_amount($1,$2,$3,$4,$5,$6,$7,$8)", [id(1), id(2), id(3), id(9), first.doc.id, correctionEvent, { revision: (await state(first)).revision, date: "2026-11-05", reason: "Reviewed kept-unit correction", settlement: "Refund later", lines: [{ lineId: first.doc.lines[0].id, unitPrice: 1000 }], legalReview: { annualReturnNotFiled: true, taxEligibilityReviewed: true, recipientTaxReviewed: true } }, keptPreview]);
    assert.equal(Number((await state(first)).due), 400);
    const final = await prepare(first, 1, "Refund", 1000);
    await final.run();
    assert.deepEqual([Number((await state(first)).paid), Number((await state(first)).returned), Number((await state(first)).due)], [0, 2050, 0]);
    const payable = (await db.query<any>("select amount,paid from sales_refund_payables where id=$1", [final.event])).rows[0];
    assert.equal(Number(payable.amount), 600); assert.equal(Number(payable.paid), 0);
    assert.deepEqual((await state(first)).document, immutable, "Original issued SI/tax snapshot stays immutable");
    const sourceDoc = (await db.query<any>("select amount,snapshot from sales_return_documents where event_id=$1", [final.event])).rows[0];
    assert.equal(Number(sourceDoc.amount), 1000); assert.equal(sourceDoc.snapshot.financialAllocation.excess, 600);
    const store = await issue(); const credit = await prepare(store, 2, "Store credit"); await credit.run();
    assert.equal(Number((await db.query<any>("select sum(credit_remaining) n from sales_return_resolutions where event_id=$1", [credit.event])).rows[0].n), 600);
    assert.equal(Number((await db.query<any>("select amount from sales_store_credit_documents where event_id=$1", [credit.event])).rows[0].amount), 600);
    const correctedFirst=await issue(3,1200),correctedBasis=(await db.query<any>("select sales_v2_financial_state($1,$2,$3,$4,$5) result",[id(1),id(2),id(3),id(9),correctedFirst.doc.id])).rows[0].result;
    const correctionBefore=amountCorrectionPreview(correctedFirst.doc,[{lineId:correctedFirst.doc.lines[0].id,unitPrice:1000}],undefined,undefined,correctedBasis.lineBasis);
    await db.query("select sales_v2_adjust_amount($1,$2,$3,$4,$5,$6,$7,$8)",[id(1),id(2),id(3),id(9),correctedFirst.doc.id,randomUUID(),{revision:(await state(correctedFirst)).revision,date:"2026-11-05",reason:"Agreed correction before return",settlement:"Refund later",lines:[{lineId:correctedFirst.doc.lines[0].id,unitPrice:1000}],legalReview:{annualReturnNotFiled:true,taxEligibilityReviewed:true,recipientTaxReviewed:true}},correctionBefore]);
    assert.equal(Number((await state(correctedFirst)).due),1800);
    const correctedReturn=await prepare(correctedFirst,2,"Store credit",2000);await correctedReturn.run();
    assert.equal(Number((await db.query<any>("select sum(credit_remaining) amount from sales_return_resolutions where event_id=$1",[correctedReturn.event])).rows[0].amount),200,"Correction first still grants only excess against actual corrected retained basis");
    const many=await issue(1,1,true),multiEvent=randomUUID();
    const multiPayload={requestHash:multiEvent,outcome:"Store credit",accountingDate:"2026-11-05",returnAllocation:{version:1,dueBefore:3149,returnValue:3150,balanceReduction:3149,excess:1},lines:many.doc.lines.map(line=>({id:line.id,quantity:1,condition:"Sellable",disposition:"Back to sale",checked:true}))};
    await db.query("select sales_visit_command($1,$2,$3,$4,$5,$6,'return','{}',$7,'{}',true)",[id(1),id(2),id(9),many.doc.id,(await state(many)).revision,multiEvent,multiPayload]);
    const multiRows=(await db.query<any>("select amount,credit_remaining from sales_return_resolutions where event_id=$1 order by amount",[multiEvent])).rows;
    assert.deepEqual(multiRows.map(r=>[Number(r.amount),Number(r.credit_remaining)]),[[1050,0.33],[2100,0.67]],"Actual SQL grants conserve paise proportionally; full physical lines stay unchanged");
    const actual = await issue();
    const payout = await prepare(actual, 2, "Refund", 2100, { actualRefund: { sent: true, reference: "" } });
    const payoutBefore = await snapshot(actual);
    await assert.rejects(payout.run({ ...payout.payload, actualRefund: { sent: false, reference: "" } }), /verify_actual_refund/);
    assert.deepEqual(await snapshot(actual), payoutBefore, "Unattested payout rolls the physical return and all money back");
    await payout.run();
    assert.equal(Number((await db.query<any>("select amount from sales_receipts where visit_id=$1 and mode='Refund'", [actual.doc.id])).rows[0].amount), 600);
    const unpaid = await issue(2, 0); await (await prepare(unpaid, 1)).run();
    assert.equal(Number((await state(unpaid)).due), 1050);
    const zeroPayout=await issue(),zeroIntent=await prepare(zeroPayout,1,"Refund",1050,{actualRefund:{sent:true,reference:""}}),zeroBefore=await snapshot(zeroPayout);
    await assert.rejects(zeroIntent.run(),/no_refund_due_review_return/);
    assert.deepEqual(await snapshot(zeroPayout),zeroBefore,"A conflicting payout intent is rejected, not acknowledged as money sent");
    const exchange = await issue(); await assert.rejects((await prepare(exchange, 1, "Exchange")).run(), /mixed_unpaid_exchange_requires_review/);
    await assert.rejects(db.query("update sales_return_financial_allocations set excess=0 where event_id=$1", [final.event]), /immutable/);
    const perms = (await db.query<any>("select has_function_privilege('service_role','public.sales_allocate_return_finance(uuid,uuid,uuid,uuid,uuid,uuid,numeric,jsonb)','execute') allowed,has_table_privilege('authenticated','public.sales_return_financial_allocations','select') readable")).rows[0];
    assert.equal(perms.allowed, false); assert.equal(perms.readable, false);
    if (db.native) {
      const race = await issue(); const a = await prepare(race, 1), b = await prepare(race, 1);
      const results = await Promise.allSettled([a.run(), b.run()]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1, "Only one competing reviewed source revision commits");
      assert.equal(Number((await db.query<any>("select count(*) n from sales_return_financial_allocations where visit_id=$1", [race.doc.id])).rows[0].n), 1);
      const replay = await issue(); const op = await prepare(replay, 2);
      const same = await Promise.all([op.run(), op.run()]); assert.deepEqual(same[0], same[1]);
      assert.equal(Number((await db.query<any>("select count(*) n from sales_return_financial_allocations where visit_id=$1", [replay.doc.id])).rows[0].n), 1);
    }
    console.log(`PASS balance-first physical returns: kept-unit tax/value, due-first/excess, deferred and attested payout, credit, source scope, immutable SI/SR, replay and ${db.native ? "native competing writes" : "PGlite transaction rollback"}`);
  } finally { await db.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
