import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { id } from "./retail-test-fixture";
import { purchaseFinancialFixture } from "./purchase-financial-fixture";
import {
  calculate,
  type VoucherDocument,
} from "../lib/threadflo/voucher-config";
import { purchaseIntent } from "../lib/threadflo/retail-workflow";
import { hashPayload } from "../lib/server/operational/authz";
import { purchaseAdjustment } from "../lib/threadflo/purchase-adjustment";
async function main() {
  const db = await purchaseFinancialFixture();
  try {
    await db.exec(
      await readFile(
        "supabase/migrations/20261124073226_purchase_credit_evidence_targets.sql",
        "utf8",
      ),
    );
    async function purchase(suffix: string) {
      const doc: VoucherDocument = {
        id: randomUUID(),
        form: "pe",
        h: {
          item_identity_version: 3,
          purchase_receiving_version: 1,
          physical_receipt_confirmed: true,
          party: id(4),
          supplier_name: "Kalpana",
          company_entity_id: id(3),
          godown: id(5),
          bill_no: `CREDIT-EVIDENCE-${suffix}`,
          date: "2026-10-01",
          reverse: false,
          tax_treatment: "cgst_sgst",
        },
        conf: {},
        history: [],
        lines: [
          {
            id: randomUUID(),
            pid: "",
            name: "Actual source kurta",
            code: `Evidence/${suffix}`,
            supplierCode: `EVIDENCE-${suffix}`,
            category: "kurta",
            qty: 5,
            receivedQty: 5,
            unit: "pcs",
            rate: 100,
            gst: 5,
            hsn: "6204",
            receiptPartitions: JSON.stringify([
              {
                id: "navy",
                colour: "Navy",
                size: "M",
                quantity: 5,
                location: id(5),
              },
            ]),
          },
        ],
      };
      doc.h.retailRequestHash = hashPayload(purchaseIntent(doc));
      const t = calculate(doc, false);
      return (
        await db.query<any>(
          "select share_post_purchase($1,$2,$3,$4,$5,false) r",
          [id(1), id(2), id(9), doc, { ...t, tax: t.cgst + t.sgst }],
        )
      ).rows[0].r;
    }
    const record = await purchase("ONE"),
      other = await purchase("TWO"),
      doc = record.document as VoucherDocument;
    async function correct(source: any) {
      const saved = source.document as VoucherDocument,
        value = purchaseAdjustment(
          saved,
          525,
          [],
          `line:${saved.lines[0].id}`,
          80,
        ),
        request = {
          id: randomUUID(),
          purchaseId: source.purchaseId,
          revision: 0,
          target: value.target,
          value: 80,
          reason: "Actual source correction",
          date: "2026-10-01",
          reviewedTotal: value.total,
        };
      return (
        await db.query<any>(
          "select purchase_amount_correct($1,$2,$3,$4,$5,0,$6,$7,$8) r",
          [
            id(1),
            id(2),
            id(9),
            source.purchaseId,
            request.id,
            saved,
            request,
            value,
          ],
        )
      ).rows[0].r;
    }
    const adjustment = await correct(record),
      otherAdjustment = await correct(other),
      batch = randomUUID(),
      otherBatch = randomUUID();
    for (const [request, purchaseId] of [
      [batch, record.purchaseId],
      [otherBatch, other.purchaseId],
    ])
      await db.query(
        "insert into purchase_return_batches(id,business_id,purchase_id,actor_id,request,response)values($1,$2,$3,$4,$5,$6)",
        [request, id(1), purchaseId, id(9), [], {}],
      );
    await db.query(
      "insert into purchase_returns(id,purchase_entry_id,supplier_id,reason,status,total_amount,product_id,quantity,metadata)values($1,$2,$3,'Actual fixture return','posted',105,$4,1,$5)",
      [
        randomUUID(),
        record.purchaseId,
        id(4),
        doc.lines[0].pid,
        { batchId: batch },
      ],
    );
    const file = async (
      target: string | null = null,
      returnBatch: string | null = null,
    ) => {
      const fileId = randomUUID();
      await db.query(
        "insert into purchase_supplier_credit_files(id,business_id,purchase_id,return_batch_id,adjustment_id,actor_id,object_path,sha256,mime,bytes)values($1,$2,$3,$4,$5,$6,$7,'actual-fixture-hash','application/pdf',100)",
        [
          fileId,
          id(1),
          record.purchaseId,
          returnBatch,
          target,
          id(9),
          `fixture/${fileId}`,
        ],
      );
      return fileId;
    };
    const originalFile = await file(),
      correctionFile = await file(adjustment.id),
      returnFile = await file(null, batch);
    const foreignPurchase = randomUUID(),
      foreignAdjustment = randomUUID();
    await db.query("insert into businesses values($1)", [id(91)]);
    await db.query(
      "insert into business_groups(id,auth_business_id) values($1,$2)",
      [id(92), id(91)],
    );
    await db.query(
      "insert into purchase_entries(id,business_group_id,company_entity_id,supplier_id,invoice_date,status,total)values($1,$2,$3,$4,'2026-10-01','confirmed',525)",
      [foreignPurchase, id(92), id(3), id(4)],
    );
    await db.query(
      "insert into purchase_amount_adjustments(id,business_id,purchase_id,actor_id,revision,target,original_value,corrected_value,total_delta,tax_snapshot,reason,accounting_date,source_document,request) select $1,$2,$3,actor_id,revision,target,original_value,corrected_value,total_delta,tax_snapshot,reason,accounting_date,source_document,request from purchase_amount_adjustments where id=$4",
      [foreignAdjustment, id(91), foreignPurchase, otherAdjustment.id],
    );
    const request = (
      reference: string,
      extra: Record<string, unknown> = {},
    ) => ({
      id: randomUUID(),
      purchaseId: record.purchaseId,
      reference,
      date: "2026-10-01",
      amount: 33.33,
      attachmentId: null,
      ...extra,
    });
    const link = (
      body: any,
      batchId: string | null = body.batchId || null,
      actor = id(9),
      purchaseId = body.purchaseId,
    ) =>
      db.query<any>(
        "select purchase_supplier_credit_link($1,$2,$3,$4,$5,$6,$7) r",
        [id(1), id(2), actor, purchaseId, batchId, body.id, body],
      );
    const tables = [
      "purchase_entries",
      "purchase_line_items",
      "inventory_units",
      "inventory_movements",
      "accounting_transactions",
      "purchase_payments",
      "purchase_returns",
      "purchase_amount_adjustments",
    ];
    const snapshot = async () =>
      Object.fromEntries(
        await Promise.all(
          tables.map(async (table) => [
            table,
            (
              await db.query(
                `select to_jsonb(t) row from ${table} t order by to_jsonb(t)::text`,
              )
            ).rows,
          ]),
        ),
      );
    const before = await snapshot(),
      balanceBefore = (
        await db.query<any>(
          "select party_account_read($1,$2,$3,$4,$5,'supplier',0) r",
          [id(1), id(2), id(3), id(9), id(4)],
        )
      ).rows;
    const original = request("ORIGINAL-DOCUMENT", {
        attachmentId: originalFile,
      }),
      originalSaved = (await link(original)).rows[0].r;
    assert.equal(originalSaved.purchase_id, record.purchaseId);
    assert.equal(originalSaved.return_batch_id, null);
    assert.equal(originalSaved.adjustment_id, null);
    assert.equal(Number(originalSaved.amount), 33.33);
    assert.deepEqual((await link(original)).rows[0].r, originalSaved);
    const correction = request("CORRECTION-DOCUMENT", {
        adjustmentId: adjustment.id,
        attachmentId: correctionFile,
        amount: 8.88,
      }),
      correctionSaved = (await link(correction)).rows[0].r;
    assert.equal(correctionSaved.adjustment_id, adjustment.id);
    assert.equal(correctionSaved.return_batch_id, null);
    assert.equal(
      Number(correctionSaved.amount),
      8.88,
      "Documentary amount does not fabricate or apply a new financial delta",
    );
    assert.deepEqual((await link(correction)).rows[0].r, correctionSaved);
    await link(
      request("SECOND-CORRECTION-DOCUMENT", {
        adjustmentId: adjustment.id,
        amount: 1,
      }),
    );
    const returned = request("RETURN-DOCUMENT", {
      batchId: batch,
      amount: 105,
      attachmentId: returnFile,
    });
    const returnSaved = (await link(returned)).rows[0].r;
    assert.equal(returnSaved.return_batch_id, batch);
    assert.equal(returnSaved.adjustment_id, null);
    assert.deepEqual((await link(returned)).rows[0].r, returnSaved);
    for (const changed of [
      { ...original, amount: 34 },
      { ...original, adjustmentId: adjustment.id },
      { ...correction, adjustmentId: otherAdjustment.id },
      { ...original, purchaseId: other.purchaseId },
    ])
      await assert.rejects(link(changed), /already_linked/);
    await assert.rejects(
      link(
        request("DUAL-TARGET", { batchId: batch, adjustmentId: adjustment.id }),
      ),
      /credit_target_unavailable/,
    );
    await assert.rejects(
      link(request("WRONG-CORRECTION", { adjustmentId: otherAdjustment.id })),
      /credit_target_unavailable/,
    );
    await assert.rejects(
      link(request("UNKNOWN-CORRECTION", { adjustmentId: randomUUID() })),
      /credit_target_unavailable/,
    );
    await assert.rejects(
      link(request("FOREIGN-CORRECTION", { adjustmentId: foreignAdjustment })),
      /credit_target_unavailable/,
    );
    await assert.rejects(
      link(request("FOREIGN-PURCHASE", { purchaseId: foreignPurchase })),
      /purchase_scope_denied/,
    );
    await assert.rejects(
      link(request("WRONG-RETURN", { batchId: otherBatch })),
      /return_batch_unavailable/,
    );
    await assert.rejects(
      link(request("MISMATCHED-RETURN", { batchId: otherBatch }), batch),
      /credit_target_unavailable/,
    );
    await assert.rejects(
      link(request("WRONG-ORIGINAL-FILE", { attachmentId: correctionFile })),
      /credit_document_unavailable/,
    );
    await assert.rejects(
      link(
        request("WRONG-CORRECTION-FILE", {
          adjustmentId: adjustment.id,
          attachmentId: originalFile,
        }),
      ),
      /credit_document_unavailable/,
    );
    await assert.rejects(
      link(request("ORIGINAL-DOCUMENT")),
      /unique/,
      "Supplier document references remain unique",
    );
    for (const fields of [
      { amount: 0 },
      { amount: -1 },
      { amount: 1.001 },
      { amount: "NaN" },
      { amount: "Infinity" },
      { amount: "-Infinity" },
      { date: "2026-09-30" },
      { date: "2999-01-01" },
      { reference: " " },
    ])
      await assert.rejects(
        link(request(`INVALID-${randomUUID()}`, fields)),
        /credit_note_needs_review/,
      );
    await db.query("insert into user_profiles values($1,$2,'viewer')", [
      id(90),
      id(1),
    ]);
    await assert.rejects(
      link(request("VIEWER"), null, id(90)),
      /not_authorised/,
    );
    await db.query(
      "insert into entity_access values($1,$2,'{\"view\":false}')",
      [id(9), id(3)],
    );
    await assert.rejects(
      link(request("ENTITY-DENIED")),
      /purchase_scope_denied/,
    );
    await db.query("delete from entity_access");
    await db.query("update purchase_entries set status='draft' where id=$1", [
      record.purchaseId,
    ]);
    await assert.rejects(link(request("UNCONFIRMED")), /purchase_scope_denied/);
    await db.query(
      "update purchase_entries set status='confirmed' where id=$1",
      [record.purchaseId],
    );
    const fenced = request("FENCED");
    const resolved = (
      await db.query<any>(
        "select purchase_financial_resolve($1,$2,$3,$4,$5,'credit',null) r",
        [id(1), id(2), id(9), record.purchaseId, fenced.id],
      )
    ).rows[0].r;
    assert.equal(resolved.status, "not_committed");
    await assert.rejects(link(fenced), /request_cancelled/);
    const recovered = (
      await db.query<any>(
        "select purchase_financial_resolve($1,$2,$3,$4,$5,'credit',null) r",
        [id(1), id(2), id(9), record.purchaseId, correction.id],
      )
    ).rows[0].r;
    assert.equal(recovered.status, "committed");
    assert.equal(recovered.record.adjustment_id, adjustment.id);
    assert.deepEqual(
      await snapshot(),
      before,
      "All credit-evidence linking leaves original purchase, lines, stock, accounting, payments, returns and financial corrections byte-for-byte unchanged",
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select party_account_read($1,$2,$3,$4,$5,'supplier',0) r",
          [id(1), id(2), id(3), id(9), id(4)],
        )
      ).rows,
      balanceBefore,
      "Supplier balance and account history are unchanged by documentary evidence",
    );
    const grants = (
      await db.query(
        "select p.prosecdef,has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('authenticated',p.oid,'execute') member,has_function_privilege('service_role',p.oid,'execute') service from pg_proc p where p.oid='public.purchase_supplier_credit_link(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure",
      )
    ).rows[0];
    assert.deepEqual(grants, {
      prosecdef: false,
      anon: false,
      member: false,
      service: true,
    });
    console.log(
      "PASS supplier credit evidence targets: canonical original/return/correction, exact replay, changed/mismatched target denial, private-file target matching, legacy return/reference rules, cancellation recovery, role/entity ACL and unchanged stock/accounting/purchase/supplier balance.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
