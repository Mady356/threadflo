import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client, Pool } from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { retailPurchaseFixture, id } from "./retail-test-fixture";
import {
  calculate,
  type VoucherDocument,
} from "../lib/threadflo/voucher-config";
import { hashPayload } from "../lib/server/operational/authz";
import { purchaseIntent } from "../lib/threadflo/retail-workflow";

async function main() {
  const input = process.env.THREADFLO_PURCHASE_IDENTITY_TEST_DATABASE_URL;
  assert(input, "Set the explicitly isolated local fixture database URL.");
  const url = new URL(input);
  assert(
    url.hostname === "127.0.0.1" &&
      url.pathname === "/threadflo_purchase_identity_isolated_20261120",
    "Refusing any database except the loopback identity fixture.",
  );
  const db = new Client({ connectionString: input });
  const pool = new Pool({ connectionString: input, max: 4 });
  await db.connect();
  try {
    assert.equal(
      (await db.query("select 1 from pg_tables where schemaname='public'"))
        .rowCount,
      0,
      "Refusing a nonempty database.",
    );
    const adapter = {
      exec: (sql: string) => db.query(sql),
      query: (sql: string, values: unknown[]) => db.query(sql, values),
    } as unknown as PGlite;
    await retailPurchaseFixture(adapter);
    for (const file of [
      "084_purchase_receipt_partitions",
      "100_receipt_size_allocations",
      "20261120194245_purchase_receiving_completion",
      "20261120221005_purchase_supplier_design_grouping",
    ])
      await db.query(await readFile(`supabase/migrations/${file}.sql`, "utf8"));
    const make = (colour: string, quantity: number, category: string) => {
      const doc: VoucherDocument = {
        id: randomUUID(),
        form: "pe",
        h: {
          item_identity_version: 3,
          purchase_receiving_version: 1,
          party: id(4),
          supplier_name: "Kalpana",
          company_entity_id: id(3),
          godown: id(5),
          bill_no: randomUUID(),
          date: "2026-11-20",
          physical_receipt_confirmed: true,
          reverse: false,
        },
        conf: {},
        history: [],
        lines: [
          {
            id: randomUUID(),
            pid: "",
            code: "",
            supplierCode: "RTS-NEW-10",
            name: `${colour} garment`,
            category,
            qty: quantity,
            receivedQty: quantity,
            unit: "pcs",
            rate: 100,
            gst: 0,
            receiptPartitions: JSON.stringify([
              {
                id: randomUUID(),
                colour,
                size: "M",
                quantity,
                location: id(5),
              },
            ]),
          },
        ],
      };
      doc.h.retailRequestHash = hashPayload(purchaseIntent(doc));
      return doc;
    };
    const post = (doc: VoucherDocument) => {
      const totals = calculate(doc, false);
      return pool.query("select share_post_purchase($1,$2,$3,$4,$5,false) r", [
        id(1),
        id(2),
        id(9),
        doc,
        { ...totals, tax: 0 },
      ]);
    };
    const blue = make("Blue", 2, "saree");
    const red = make("Red", 3, "kurta");
    const receipts = await Promise.all([post(blue), post(red)]);
    const product = receipts[0].rows[0].r.document.lines[0].pid;
    assert.equal(receipts[1].rows[0].r.document.lines[0].pid, product);
    assert.equal(
      (
        await db.query(
          "select id from products where metadata->>'supplier_item_code'='RTS-NEW-10'",
        )
      ).rowCount,
      1,
      "Simultaneous different-colour invoices create one item, not two.",
    );
    assert.deepEqual(
      (
        await db.query(
          "select metadata->>'pieceColour' colour, sum(quantity)::int quantity from inventory_units where product_id=$1 group by 1 order by 1",
          [product],
        )
      ).rows,
      [
        { colour: "Blue", quantity: 2 },
        { colour: "Red", quantity: 3 },
      ],
    );
    const replay = await Promise.all([post(blue), post(red), post(blue)]);
    assert.deepEqual(replay[0].rows, receipts[0].rows);
    assert.deepEqual(replay[1].rows, receipts[1].rows);
    assert.equal(
      (await db.query("select id from purchase_entries")).rowCount,
      2,
    );
    assert.equal(
      (await db.query("select id from accounting_transactions")).rowCount,
      2,
    );
    assert.equal(
      (await db.query("select id from inventory_units")).rowCount,
      5,
    );
    console.log(
      "PASS native PostgreSQL: simultaneous colour receipts share one supplier/design item, distinct Blue/Red quantities, immutable invoice rows and replay without duplicate stock or accounting.",
    );
  } finally {
    await pool.end();
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
