/** Actual HTTP -> actor guard -> stock-price binding -> native transaction.
 * Adds fictional receipt cohorts to the explicitly isolated local API fixture. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3200",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(["127.0.0.1", "localhost"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const request = async (path: string, body?: unknown) => {
      const r = await fetch(base + path, {
        headers,
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: await r.json() };
    };
    const stocks = [randomUUID(), randomUUID(), randomUUID()];
    for (const [i, price] of [null, 1100, 1000].entries())
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,cost_price,metadata,created_at) values($1,$2,1,$3,$4,'in_stock',$5,$6,912345,$7,$8)",
        [
          stocks[i],
          id(7),
          id(4),
          id(5),
          `FIC-HTTP-${stocks[i]}`,
          price,
          { unit: "pcs", pieceColour: "Navy", pieceSize: "M" },
          `2026-01-0${i + 1}T00:00:00Z`,
        ],
      );
    const pieces = await request(
      "/api/sales/pieces?" +
        new URLSearchParams({ entity: id(4), location: id(5), product: id(7) }),
    );
    assert.equal(pieces.status, 200, JSON.stringify(pieces.body));
    const cohorts = pieces.body.pieces.filter((r: any) =>
      stocks.includes(r.id),
    );
    assert.deepEqual(
      cohorts.map((r: any) => r.id),
      stocks,
    );
    assert.deepEqual(
      cohorts.map((r: any) => r.retailPreset),
      [1050, 1100, 1000],
      "an unpriced receipt inherits the fixture catalogue rate; explicit receipt prices win",
    );
    assert(!/cost_price|912345/.test(JSON.stringify(pieces.body)));
    const catalogue = await request(
      "/api/sales/catalogue?" +
        new URLSearchParams({ entity: id(4), location: id(5), ids: id(7) }),
    );
    assert.equal(catalogue.status, 200, JSON.stringify(catalogue.body));
    const item = catalogue.body.items[0];
    assert(item);
    assert(item.variants.some((v: any) => v.price === 1100));
    assert(item.variants.some((v: any) => v.price === 1050));
    const key = randomUUID(),
      now = new Date().toISOString(),
      lineId = randomUUID();
    const visit: SalesVisit = {
      id: key,
      revision: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
      operator: "Fictional HTTP operator",
      document: {
        id: key,
        form: "si",
        h: {
          company_entity_id: id(4),
          godown: id(5),
          from: id(5),
          date: accountingToday(),
          acc_date: accountingToday(),
          retail_workflow_version: 1,
          sale_type: "Retail",
          tax_inclusive: true,
          supply_mode: "pickup",
          gst_reviewed: true,
          seller_gstin: "27AAACF1234A1Z3",
          party: "",
          customer_name: "Walk-in",
          mobile: "",
        },
        lines: [
          {
            id: lineId,
            pid: id(7),
            name: item.line.name,
            code: item.line.code,
            qty: 1,
            unit: "pcs",
            rate: 1000,
            disc: 0,
            stockId: stocks[1],
            stockBarcode: `FIC-HTTP-${stocks[1]}`,
            stockRevision: 0,
            pieceColour: "Navy",
            pieceSize: "M",
            requestedColour: "Navy",
            requestedSize: "M",
            pieceSerialized: false,
            priceBinding: "catalogue",
            pricingChannel: "Retail",
            priceKnown: true,
            presetRate: 1100,
            tax_profile: item.line.tax_profile,
            handover: "Take now",
          },
        ],
        conf: {},
        history: [],
      },
      context: { buyingFor: "", age: "", occasion: "", budget: "", note: "" },
      reactions: {},
      requests: [],
      filters: {
        query: "",
        category: "",
        occasion: "",
        liked: false,
        maxPrice: "",
      },
      view: "items",
      scroll: 0,
      payments: [{ id: randomUUID(), mode: "UPI", amount: 1000 }],
      noPurchaseReason: "",
    };
    const counts = async () =>
      (
        await db.query(
          "select (select count(*) from sale_entries)::int invoices,(select count(*) from sales_receipts)::int receipts,(select count(*) from inventory_movements)::int movements,(select quantity from inventory_units where id=$1) quantity",
          [stocks[1]],
        )
      ).rows[0];
    const before = await counts(),
      stale = await request("/api/sales/visits", {
        id: key,
        eventId: randomUUID(),
        revision: 0,
        action: "confirm",
        document: visit,
      });
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.match(stale.body.error, /preset price changed/);
    assert.deepEqual(await counts(), before);
    visit.document.lines[0].rate = 1100;
    visit.payments[0].amount = 1100;
    const command = {
      id: key,
      eventId: randomUUID(),
      revision: 0,
      action: "confirm",
      document: visit,
    };
    const issued = await request("/api/sales/visits", command);
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.equal(Number(issued.body.total), 1100);
    assert.equal(Number(issued.body.paid), 1100);
    const once = await counts();
    assert.equal(once.invoices, before.invoices + 1);
    assert.equal(once.receipts, before.receipts + 1);
    assert.equal(Number(once.quantity), 0);
    await db.query(
      "update inventory_units set selling_price=1200 where id=$1",
      [stocks[1]],
    );
    const replay = await request("/api/sales/visits", command);
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(replay.body.id, issued.body.id);
    assert.equal(replay.body.invoice_number, issued.body.invoice_number);
    assert.deepEqual(await counts(), once);
    assert.equal(
      Number(
        (await db.query("select price from products where id=$1", [id(7)]))
          .rows[0].price,
      ),
      1050,
      "Exact receipt price cannot overwrite the product master",
    );
    console.log(
      "PASS actual HTTP/native-PG receipt prices: oldest unpriced/1100/1000 stay distinct; no cost leak; stale cheapest preview rolls back; exact 1100 receipt issues once; retry after a preset change retains original SI and receipt; product master unchanged.",
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
