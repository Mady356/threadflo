/** Native PostgreSQL reproduction and regression; refuses any nonempty/hosted DB. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { purchaseFinancialFixture } from "./purchase-financial-fixture";
import { id } from "./retail-test-fixture";
import {
  calculate,
  type VoucherDocument,
} from "../lib/threadflo/voucher-config";
import { purchaseIntent } from "../lib/threadflo/retail-workflow";
import { hashPayload } from "../lib/server/operational/authz";
import {
  purchaseFinancialPosition,
  type PurchaseFinancialState,
} from "../lib/threadflo/purchase-financial-basis";
import { purchaseReturnValue } from "../lib/threadflo/purchase-return-basis";
const migration =
  "supabase/migrations/20261125001156_purchase_atomic_return_financial_fence.sql";
async function main() {
  const input = process.env.THREADFLO_PURCHASE_ATOMIC_TEST_DATABASE_URL;
  assert(input);
  const url = new URL(input);
  assert(
    url.hostname === "127.0.0.1" &&
      url.pathname === "/threadflo_purchase_atomic_return_20261125",
    "Only the named disposable loopback fixture is allowed",
  );
  const db = new Client({ connectionString: input });
  await db.connect();
  try {
    assert.equal(
      (await db.query("select 1 from pg_tables where schemaname='public'"))
        .rowCount,
      0,
      "Refuse nonempty database",
    );
    await purchaseFinancialFixture({
      exec: (sql: string) => db.query(sql),
      query: (sql: string, values?: unknown[]) => db.query(sql, values),
    } as unknown as PGlite);
    await db.query(
      await readFile(
        "supabase/migrations/20261120222635_purchase_retained_unit_financial_basis.sql",
        "utf8",
      ),
    );
    await db.query("insert into inventory_locations values($1,$2,$3)", [
      id(55),
      id(3),
      "store",
    ]);
    const doc: VoucherDocument = {
      id: randomUUID(),
      form: "pe",
      h: {
        item_identity_version: 3,
        purchase_receiving_version: 1,
        physical_receipt_confirmed: true,
        party: id(4),
        supplier_name: "Fictional native supplier",
        company_entity_id: id(3),
        godown: id(5),
        bill_no: randomUUID(),
        date: "2026-11-24",
        reverse: false,
        tax_treatment: "cgst_sgst",
      },
      conf: {},
      history: [],
      lines: [
        {
          id: randomUUID(),
          pid: "",
          name: "Atomic location fixture",
          code: "",
          supplierCode: randomUUID(),
          category: "kurta",
          qty: 10,
          receivedQty: 10,
          unit: "pcs",
          rate: 100,
          gst: 5,
          hsn: "6204",
          receiptPartitions: JSON.stringify([
            {
              id: "main",
              colour: "Navy",
              size: "M",
              quantity: 5,
              location: id(5),
            },
            {
              id: "showroom",
              colour: "Navy",
              size: "M",
              quantity: 5,
              location: id(55),
            },
          ]),
        },
      ],
    };
    doc.h.retailRequestHash = hashPayload(purchaseIntent(doc));
    const totals = calculate(doc, false);
    const record = (
      await db.query("select share_post_purchase($1,$2,$3,$4,$5,false) r", [
        id(1),
        id(2),
        id(9),
        doc,
        { ...totals, tax: totals.cgst + totals.sgst },
      ])
    ).rows[0].r;
    const state = async () =>
      (
        await db.query<{ r: PurchaseFinancialState }>(
          "select purchase_financial_state($1,$2,$3,$4) r",
          [id(1), id(2), id(9), record.purchaseId],
        )
      ).rows[0].r;
    const snapshot = async () => ({
      state: await state(),
      stock: (
        await db.query(
          "select * from inventory_units where metadata->>'purchaseId'=$1 order by id",
          [record.purchaseId],
        )
      ).rows,
      source: (
        await db.query("select * from purchase_entries where id=$1", [
          record.purchaseId,
        ])
      ).rows,
    });
    const reviewed = await state(),
      position = purchaseFinancialPosition(record.document, 1050, reviewed),
      event = randomUUID();
    const allocations = [id(5), id(55)].map((location, index) => {
      const value = purchaseReturnValue(position.bases[0], index, 1),
        sourceLine = reviewed.lineIds[0],
        operationId = randomUUID();
      return {
        line: {
          sourceLine,
          productId: record.document.lines[0].pid,
          location,
          colour: "Navy",
          size: "M",
          quantity: 1,
          credit: value.total,
          operationId,
          requestHash: operationId,
        },
        basis: {
          sourceLine,
          sourceIndex: 0,
          colour: "Navy",
          size: "M",
          returnedBefore: index,
          total: value.total,
          source: {
            sourceLine,
            sourceDocumentLineId: record.document.lines[0].id,
            batchId: event,
            colour: "Navy",
            size: "M",
          },
          taxSnapshot: {
            amount: Math.round(value.total * 100),
            taxable: Math.round(value.base * 100),
            cgst: Math.round(value.cgst * 100),
            sgst: Math.round(value.sgst * 100),
            igst: 0,
            utgst: 0,
            roundOff: 0,
            hsn: value.hsn,
            rate: value.rate,
          },
        },
      };
    });
    const basis = {
      document: record.document,
      financialVersion: reviewed.version,
      clientHash: event,
      allocations: allocations.map((row) => row.basis),
    };
    const call = (
      eventId = event,
      lines = allocations.map((row) => row.line),
      proof = basis,
    ) =>
      db.query(
        "select purchase_return_batch($1,$2,$3,$4,$5,$6,$7,$8,false,$9) r",
        [
          id(1),
          id(2),
          id(9),
          record.purchaseId,
          eventId,
          "2026-11-24",
          "Native atomic multi-location regression",
          JSON.stringify(lines),
          proof,
        ],
      );
    const before = await snapshot();
    await assert.rejects(call(), /return_financial_basis_changed/);
    assert.deepEqual(
      await snapshot(),
      before,
      "Original failure rolls back both locations and all credit",
    );
    console.log(
      "RED reproduced: second allocation rejects own first change; complete rollback confirmed",
    );
    await db.query(await readFile(migration, "utf8"));
    await assert.rejects(
      call(randomUUID(), [
        allocations[0].line,
        { ...allocations[1].line, quantity: 99 },
      ]),
      /return_exceeds_remaining/,
    );
    assert.deepEqual(
      await snapshot(),
      before,
      "Invalid second allocation rolls back the first",
    );
    const committed = await call();
    assert.equal(committed.rows[0].r.returns.length, 2);
    assert.deepEqual(
      (await call()).rows,
      committed.rows,
      "Exact replay is one atomic original event",
    );
    const after = await snapshot();
    assert.equal(
      after.stock
        .filter((row) => row.status === "in_stock")
        .reduce((sum, row) => sum + Number(row.quantity), 0),
      8,
    );
    assert.equal(after.state.returns.length, 2);
    assert.deepEqual(
      after.source,
      before.source,
      "Original liability and source identity unchanged",
    );
    await assert.rejects(call(randomUUID()), /return_financial_basis_changed/);
    assert.deepEqual(
      await snapshot(),
      after,
      "Stale reviewed version cannot post additional stock or credit",
    );
    const security = await db.query(
      "select prosecdef,proacl::text from pg_proc where oid='public.purchase_return_batch(uuid,uuid,uuid,uuid,uuid,date,text,jsonb,boolean,jsonb)'::regprocedure",
    );
    assert.equal(security.rows[0].prosecdef, false);
    assert(!/anon=|authenticated=/.test(security.rows[0].proacl));
    console.log(
      "PASS native atomic two-location return: both commits, exact replay, invalid-second rollback, stale revision refusal, original liability and invoker/service-only grants preserved",
    );
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
