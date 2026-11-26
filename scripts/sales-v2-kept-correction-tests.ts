import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import {
  amountCorrectionPreview,
  correctionComponentKeys,
  type AmountCorrectionPreview,
} from "../lib/threadflo/sales-finance";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const profile: TaxProfile = {
      id: randomUUID(),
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
      reference: "Fictional review",
      evidence: "Generated local fixture only",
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
    async function issue() {
      const stock = randomUUID(),
        visit = randomUUID(),
        line = randomUUID(),
        event = randomUUID();
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata) values($1,$2,3,$3,$4,'in_stock','{}')",
        [stock, id(6), id(3), id(5)],
      );
      const document: VoucherDocument = {
        id: visit,
        form: "si",
        h: {
          date: "2026-11-01",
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
            id: line,
            pid: id(6),
            name: "Fictional kurta",
            code: "CK-FIXTURE",
            qty: 3,
            rate: 1050,
            unit: "pcs",
            stockId: stock,
            tax_profile: JSON.stringify(profile),
            handover: "Take now",
          },
        ],
      };
      document.taxSnapshot = saleTax(document).snapshot!;
      assert(document.taxSnapshot);
      const t = voucherTotalsFromTax(document, document.taxSnapshot);
      await db.query(
        "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true)",
        [
          id(1),
          id(2),
          id(9),
          visit,
          event,
          { id: visit, revision: 0, status: "active", document },
          {
            requestHash: event,
            payments: [{ id: event, mode: "UPI", amount: 3150 }],
            allowCredit: false,
          },
          {
            ...t,
            lines: t.lines.map((l) => ({
              ...l,
              settledAmount: l.amount + t.round,
            })),
          },
        ],
      );
      return { id: visit, line, document };
    }
    const state = async (source: Awaited<ReturnType<typeof issue>>) =>
      (
        await db.query<any>(
          "select sales_v2_financial_state($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), source.id],
        )
      ).rows[0].result;
    const revision = async (visit: string) =>
      Number(
        (
          await db.query<any>("select revision from sales_visits where id=$1", [
            visit,
          ])
        ).rows[0].revision,
      );
    async function correct(
      source: Awaited<ReturnType<typeof issue>>,
      price: number,
    ) {
      const financial = await state(source),
        prices: Record<string, number> = {};
      for (const a of financial.adjustments)
        for (const l of a.snapshot.lines) prices[l.lineId] = l.newPrice;
      const preview = amountCorrectionPreview(
        source.document,
        [{ lineId: source.line, unitPrice: price }],
        financial.adjustments.at(-1)?.snapshot.revised,
        prices,
        financial.lineBasis,
      );
      const op = randomUUID(),
        request = {
          revision: await revision(source.id),
          date: "2026-11-04",
          reason: "Fictional price correction",
          settlement: "Refund later",
          legalReview: {
            annualReturnNotFiled: true,
            taxEligibilityReviewed: true,
            recipientTaxReviewed: true,
          },
        };
      const command = (p: AmountCorrectionPreview = preview) =>
        db.query<any>(
          "select sales_v2_adjust_amount($1,$2,$3,$4,$5,$6,$7,$8) result",
          [id(1), id(2), id(3), id(9), source.id, op, request, p],
        );
      const forged = structuredClone(preview);
      forged.allocations![0].before.amount++;
      await assert.rejects(command(forged), /retained_invoice_basis_changed/);
      const first = (await command()).rows[0].result;
      assert.deepEqual((await command()).rows[0].result, first);
      return { preview, result: first };
    }
    async function physicalReturn(
      source: Awaited<ReturnType<typeof issue>>,
      quantity: number,
    ) {
      const op = randomUUID(),
        r = await revision(source.id),
        payload = {
          requestHash: op,
          refundPayableVersion: 1,
          outcome: "Refund",
          refundMethod: "UPI",
          accountingDate: "2026-11-05",
          lines: [
            {
              id: source.line,
              quantity,
              condition: "Sellable",
              disposition: "Back to sale",
              checked: true,
            },
          ],
        };
      const command = () =>
        db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,$5,$6,'return','{}',$7,'{}',true) result",
          [id(1), id(2), id(9), source.id, r, op, payload],
        );
      const before = await db.query<any>(
        "select count(*)::int n from inventory_movements where movement_type='return'",
      );
      const first = (await command()).rows[0].result;
      assert.deepEqual((await command()).rows[0].result, first);
      assert.equal(
        (
          await db.query<any>(
            "select count(*)::int n from inventory_movements where movement_type='return'",
          )
        ).rows[0].n,
        before.rows[0].n + 1,
      );
      return Number(
        (
          await db.query<any>(
            "select sum(amount) amount from sales_return_resolutions where event_id=$1",
            [op],
          )
        ).rows[0].amount,
      );
    }
    const a = await issue(),
      original = (
        await db.query<any>("select document from sales_visits where id=$1", [
          a.id,
        ])
      ).rows[0].document;
    assert.equal(await physicalReturn(a, 1), 1050);
    const first = await correct(a, 1000);
    assert.equal(first.preview.amount, 100);
    assert.equal(first.preview.lines[0].quantity, 2);
    assert.equal(await physicalReturn(a, 1), 1000);
    const returnedTax=(await db.query<any>("select tax_snapshot from sales_return_resolutions where visit_id=$1 order by created_at desc,id desc",[a.id])).rows.map(r=>r.tax_snapshot).find(t=>t.retainedBasisVersion===1);
    assert.equal(returnedTax.hsn,profile.hsn);assert.equal(returnedTax.profileId,profile.id);assert.equal(returnedTax.rate,5);
    const second = await correct(a, 950);
    assert.equal(second.preview.amount, 50);
    assert.equal(second.preview.lines[0].quantity, 1);
    assert.equal(await physicalReturn(a, 1), 950);
    const aState = await state(a);
    assert.equal(aState.adjusted, 150);
    assert.equal(aState.balanceDue, 0);
    assert.equal(aState.lineBasis[0].kept, 0);
    for (const key of correctionComponentKeys)
      assert.equal(
        aState.lineBasis[0].components[key],
        0,
        `Final ${key} paise reconcile after alternating corrections/returns`,
      );
    assert.deepEqual(
      (
        await db.query<any>("select document from sales_visits where id=$1", [
          a.id,
        ])
      ).rows[0].document,
      original,
    );
    assert.throws(
      () =>
        amountCorrectionPreview(
          a.document,
          [{ lineId: a.line, unitPrice: 900 }],
          second.preview.revised,
          { [a.line]: 950 },
          aState.lineBasis,
        ),
      /No retained units/,
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select (select sum(amount) from sales_return_resolutions where visit_id=$1)+(select sum(amount) from sales_amount_adjustments where visit_id=$1) total",
            [a.id],
          )
        ).rows[0].total,
      ),
      3150,
    );
    const zero = await issue();
    assert.equal((await correct(zero, 0)).preview.amount, 3150);
    assert.equal(
      await physicalReturn(zero, 3),
      0,
      "A zero-value corrected article may still physically return once, without inventing a refund payable",
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_refund_payables where visit_id=$1",
          [zero.id],
        )
      ).rows[0].n,
      1,
      "Only the genuine price-correction payable exists; the zero-value physical return creates none",
    );
    const b = await issue();
    assert.equal((await correct(b, 1000)).preview.amount, 150);
    assert.equal(await physicalReturn(b, 1), 1000);
    assert.equal((await correct(b, 950)).preview.amount, 100);
    assert.equal(await physicalReturn(b, 2), 1900);
    for (const key of correctionComponentKeys)
      assert.equal((await state(b)).lineBasis[0].components[key], 0);
    const forbidden = (
      await db.query<any>(
        "select has_function_privilege('authenticated','public.sales_v2_remaining_basis(uuid,uuid,uuid,uuid,uuid)','execute') allowed",
      )
    ).rows[0].allowed;
    assert.equal(forbidden, false);
    await assert.rejects(
      db.query("select sales_v2_remaining_basis($1,$2,$3,$4,$5)", [
        id(1),
        id(2),
        id(3),
        id(99999),
        a.id,
      ]),
      /scope_denied/,
    );
    if(db.native){
      const racing=await issue(),financial=await state(racing),r=await revision(racing.id),correctionOp=randomUUID(),returnOp=randomUUID();
      const preview=amountCorrectionPreview(racing.document,[{lineId:racing.line,unitPrice:1000}],undefined,undefined,financial.lineBasis);
      const request={revision:r,date:"2026-11-04",reason:"Fictional concurrent correction",settlement:"Refund later",legalReview:{annualReturnNotFiled:true,taxEligibilityReviewed:true,recipientTaxReviewed:true}};
      const returnPayload={requestHash:returnOp,refundPayableVersion:1,outcome:"Refund",refundMethod:"UPI",accountingDate:"2026-11-05",lines:[{id:racing.line,quantity:1,condition:"Sellable",disposition:"Back to sale",checked:true}]};
      const race=await Promise.allSettled([
        db.query("select sales_v2_adjust_amount($1,$2,$3,$4,$5,$6,$7,$8)",[id(1),id(2),id(3),id(9),racing.id,correctionOp,request,preview]),
        db.query("select sales_visit_command($1,$2,$3,$4,$5,$6,'return','{}',$7,'{}',true)",[id(1),id(2),id(9),racing.id,r,returnOp,returnPayload]),
      ]);
      assert.equal(race.filter(result=>result.status==="fulfilled").length,1,"Concurrent correction and physical return serialize; the stale one rolls back");
      assert.match(String(race.find(result=>result.status==="rejected")?.reason),/revision_conflict/);
      assert.equal(await revision(racing.id),r+1);
    }
    console.log(
      "PASS kept-unit price corrections: return→correct→return→correct→final return and correction→return→correction→return, only retained quantities credited, exact retries, altered basis rejection, immutable original SI, single stock effects, every original tax/amount paise fully reconciled and scope/RPC denial.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
