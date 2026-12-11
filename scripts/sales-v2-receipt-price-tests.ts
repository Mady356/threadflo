import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  knownSellingPrice,
  receiptSellingPrice,
  stockReceiptOrder,
} from "../lib/threadflo/sales-pricing";
import { stagePiece } from "../lib/threadflo/retail-workflow";
import { groupCartLines } from "../lib/threadflo/sales-cart";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type {
  VoucherDocument,
  VoucherLine,
} from "../lib/threadflo/voucher-config";
async function main() {
  for (const value of [null, undefined, "", " ", false, true, {}, [], NaN, -1, 1.001])
    assert.equal(knownSellingPrice(value), null);
  assert.equal(knownSellingPrice(0), 0);
  // Approved pilot rule: a receipt without its own preset falls back to the
  // configured catalogue price (Item Master, then the record, then its design).
  assert.equal(
    receiptSellingPrice(
      { selling_price: null },
      { price: 1500 },
      { gst_inclusive_retail_rate: 1800 },
    ),
    1800,
  );
  const design = { metadata: { gst_inclusive_retail_rate: 599 } };
  assert.equal(receiptSellingPrice({ selling_price: null }, { metadata: { gst_inclusive_retail_rate: 649 } }, undefined, design), 649, "a colourway price wins over the design default");
  assert.equal(receiptSellingPrice({ selling_price: null }, { metadata: {} }, undefined, design), 599, "a colourway without a price uses its design price");
  assert.equal(receiptSellingPrice({ selling_price: 0 }, { metadata: {} }, undefined, design), 0, "a zero receipt preset is a known price");
  assert.equal(receiptSellingPrice({ selling_price: null }, { metadata: {} }), null, "no configured price stays pending");
  assert.equal(
    receiptSellingPrice(
      { selling_price: 1100 },
      { price: 1500 },
      { gst_inclusive_retail_rate: 1800 },
    ),
    1100,
  );
  const line: VoucherLine = {
    id: randomUUID(),
    pid: id(6),
    name: "Fictional cohort kurta",
    code: "FIC-PRICE",
    qty: 1,
    unit: "pcs",
    rate: 1000,
    priceBinding: "catalogue",
    pricingChannel: "Retail",
    priceKnown: true,
    requestedColour: "Navy",
    requestedSize: "M",
    handover: "Take now",
  };
  const piece = {
    id: id(9802),
    barcode: "FIC-COHORT-2",
    quantity: 5,
    colour: "Navy",
    size: "M",
    unit: "pcs",
    serialized: false,
    revision: 0,
    retailPreset: 1100,
  };
  const bound = stagePiece(line, piece, []);
  assert.equal(bound.rate, 1100);
  assert.equal(bound.presetRate, 1100);
  assert.equal(
    stagePiece({ ...line, priceBinding: undefined, rate: 1025 }, piece, [])
      .rate,
    1025,
    "Do not silently replace a retained legacy agreement",
  );
  assert.equal(
    stagePiece({ ...line, priceOverridden: true, rate: 1040 }, piece, []).rate,
    1040,
  );
  assert.equal(
    stagePiece({ ...line, sourceSalesOrderId: id(9810), rate: 1030 }, piece, [])
      .rate,
    1030,
    "SO quote stays an explicit checkout proposal",
  );
  const unknown = stagePiece(line, { ...piece, retailPreset: null }, []);
  assert.equal(unknown.priceKnown, false);
  assert.equal(unknown.rate, 0);
  assert.equal(
    groupCartLines(
      [bound, { ...bound, id: randomUUID(), stockId: id(9803), rate: 1000 }],
      false,
    ).length,
    1,
    "One cart variant counter across receipt prices",
  );
  assert.equal(
    groupCartLines([
      bound,
      { ...bound, id: randomUUID(), stockId: id(9803), rate: 1000 },
    ]).length,
    2,
    "Checkout preserves the receipt-rate breakdown",
  );
  assert.deepEqual(
    [
      { id: "b", created_at: "2026-11-02" },
      { id: "a", created_at: "2026-11-01" },
    ]
      .sort(stockReceiptOrder)
      .map((r) => r.id),
    ["a", "b"],
  );
  const db = await salesV2FinancialFixture();
  try {
    const profile: TaxProfile = {
      id: id(9801),
      effectiveFrom: "2017-07-01",
      status: "approved",
      hsn: "620442",
      description: "Reviewed fictional garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Fictional review",
      evidence: "Isolated fixture",
    };
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(2),
      id(6),
      profile,
    ]);
    for (const [stock, price, date] of [
      [id(9800), null, "2026-11-01"],
      [id(9802), 1100, "2026-11-02"],
      [id(9803), 1000, "2026-11-03"],
    ])
      await db.query(
        "insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,selling_price,cost_price,metadata,created_at,barcode) values($1,$2,$3,$4,'in_stock',5,$5,123456,$6,$7,$8)",
        [
          stock,
          id(6),
          id(3),
          id(5),
          price,
          { pieceColour: "Navy", pieceSize: "M", unit: "pcs" },
          date,
          `FIC-${stock}`,
        ],
      );
    const rows = (
      await db.query<any>(
        "select retail_stock_rows_v2($1,$2,$3,$4,null) result",
        [id(2), id(3), id(5), id(6)],
      )
    ).rows[0].result.rows;
    assert.deepEqual(
      rows.map((r: any) => r.id),
      [id(9800), id(9802), id(9803)],
    );
    assert.equal(
      rows[0].selling_price,
      null,
      "Oldest unpriced receipt is not skipped for a newer priced one",
    );
    assert(!JSON.stringify(rows).includes("123456"));
    await db.query("insert into user_profiles values($1,$2,'sales')", [
      id(9804),
      id(1),
    ]);
    await db.query(
      'insert into entity_access values($1,$2,\'{"view":true,"sales_entry":true}\')',
      [id(9804), id(3)],
    );
    const counts = async () =>
      (
        await db.query<any>(
          "select (select count(*) from sale_entries)::int invoices,(select count(*) from sales_receipts)::int receipts,(select count(*) from inventory_movements)::int movements,(select count(*) from sales_visits)::int visits,(select sum(quantity) from inventory_units where status='in_stock') quantity",
        )
      ).rows[0];
    const command = (
      selected: VoucherLine,
      actor = id(9),
      channel = "Retail",
    ) => {
      const doc: VoucherDocument = {
        id: randomUUID(),
        form: "si",
        h: {
          date: "2026-11-10",
          seller_gstin: "27AAACF1234A1Z3",
          tax_inclusive: true,
          supply_mode: "pickup",
          company_entity_id: id(3),
          godown: id(5),
          party: id(200),
          sale_type: channel,
        },
        conf: {},
        history: [],
        lines: [{ ...selected, tax_profile: JSON.stringify(profile) }],
      };
      doc.taxSnapshot = saleTax(doc).snapshot!;
      assert(doc.taxSnapshot);
      const totals = voucherTotalsFromTax(doc, doc.taxSnapshot),
        event = randomUUID();
      return () =>
        db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true) result",
          [
            id(1),
            id(2),
            actor,
            doc.id,
            event,
            { id: doc.id, status: "active", revision: 0, document: doc },
            {
              requestHash: event,
              payments: [{ id: event, mode: "UPI", amount: totals.net }],
            },
            {
              ...totals,
              lines: totals.lines.map((l, i) => ({
                ...l,
                settledAmount: l.amount + (i === 0 ? totals.round : 0),
              })),
            },
          ],
        );
    };
    const start = await counts();
    await assert.rejects(
      command({ ...unknown, stockId: id(9800) })(),
      /selected_receipt_price_pending/,
    );
    assert.deepEqual(await counts(), start);
    await assert.rejects(
      command({ ...bound, rate: 1000 })(),
      /selected_receipt_price_changed/,
    );
    assert.deepEqual(
      await counts(),
      start,
      "Price race rolls back every invoice/receipt/stock source",
    );
    await assert.rejects(
      command({ ...bound, priceOverridden: true, rate: 1050 }, id(9804))(),
      /invoice_price_override_permission_required/,
    );
    assert.deepEqual(await counts(), start);
    const invoke = command({ ...bound, priceOverridden: true, rate: 1050 }),
      first = (await invoke()).rows[0].result;
    assert.equal((await counts()).invoices, start.invoices + 1);
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select selling_price from inventory_units where id=$1",
            [piece.id],
          )
        ).rows[0].selling_price,
      ),
      1100,
      "A negotiated invoice rate cannot update the receipt preset",
    );
    await db.query("update inventory_units set selling_price=900 where id=$1", [
      piece.id,
    ]);
    assert.deepEqual(
      (await invoke()).rows[0].result,
      first,
      "Committed replay never reprices from today's receipt",
    );
    assert.equal((await counts()).invoices, start.invoices + 1);
    if (db.native) {
      const pool = new Pool({
          connectionString:
            process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL,
          max: 2,
        }),
        client = await pool.connect();
      let pending: Promise<{ error?: Error }> | undefined;
      const unchanged = await counts();
      try {
        await client.query("begin");
        await client.query(
          "update inventory_units set selling_price=1200 where id=$1",
          [id(9803)],
        );
        pending = command({
          ...bound,
          id: randomUUID(),
          stockId: id(9803),
          stockBarcode: undefined,
          rate: 1000,
          presetRate: 1000,
        })().then(
          () => ({}),
          (error) => ({ error }),
        );
        let waiting = false;
        for (let n = 0; n < 40; n++) {
          waiting = Boolean(
            (
              await client.query(
                "select exists(select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query ilike '%select sales_visit_command%') waiting",
              )
            ).rows[0].waiting,
          );
          if (waiting) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert(
          waiting,
          "Observe checkout waiting behind the concurrently edited receipt row",
        );
        await client.query("commit");
        const outcome = await pending;
        assert.match(
          outcome.error?.message || "",
          /selected_receipt_price_changed/,
        );
        assert.deepEqual(
          await counts(),
          unchanged,
          "Concurrent preset change rolls back the stale sale, receipt and stock allocation",
        );
      } finally {
        await client.query("rollback");
        client.release();
        await pending;
        await pool.end();
      }
    }
    await db.exec(
      "alter table products add column if not exists wholesale_rate numeric",
    );
    await db.query("update products set wholesale_rate=1000 where id=$1", [
      id(6),
    ]);
    const beforeWholesale = await counts();
    await assert.rejects(
      command({ ...bound, id: randomUUID(), rate: 1100 }, id(9), "Wholesale")(),
      /selected_receipt_price_changed/,
    );
    assert.deepEqual(await counts(), beforeWholesale);
    await assert.rejects(
      command(
        { ...bound, id: randomUUID(), rate: 1050, priceOverridden: true },
        id(9804),
        "Wholesale",
      )(),
      /invoice_price_override_permission_required/,
    );
    const wholesale = (
      await command(
        { ...bound, id: randomUUID(), rate: 1000 },
        id(9804),
        "Wholesale",
      )()
    ).rows[0].result;
    assert(wholesale);
    assert.equal(
      (await counts()).invoices,
      beforeWholesale.invoices + 1,
      "Staff can use the actual configured wholesale preset, never a stale retail preview",
    );
    for (const role of ["anon", "authenticated"]) {
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'public.retail_stock_rows_v2(uuid,uuid,uuid,uuid,text)','EXECUTE') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    }
    assert.equal(
      (
        await db.query<any>(
          "select prosecdef from pg_proc where oid='public.sales_v2_check_receipt_price()'::regprocedure",
        )
      ).rows[0].prosecdef,
      false,
    );
    console.log(
      "PASS receipt-specific prices, no master/cheapest substitution, oldest unpriced cohort retained, cart variant counter + checkout rate breakdown, exact piece and SO/agreed-rate preservation, price-race/permission atomic rollback, manager transaction-only rate and immutable retry. " +
        (db.native ? "Native PostgreSQL." : "PGlite."),
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
