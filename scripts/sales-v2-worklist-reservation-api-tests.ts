/** Actual local HTTP → authorized worklist RPC → real held balances.
 * Adds unique fictional records; no reset, merchant access or hosted writes. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  emptyOrderWorkFilters,
  orderWorkSummary,
} from "../lib/threadflo/sales-order-worklist";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);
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
    async function http(path: string, body?: unknown, authenticated = true) {
      const response = await fetch(base + path, {
        headers: authenticated
          ? headers
          : { "Content-Type": "application/json" },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    }
    const marker = "Fictional reserved caption " + randomUUID(),
      order = {
        id: randomUUID(),
        entity: id(4),
        reference: "",
        revision: 0,
        status: "open",
        customer: { id: id(6), name: "Fictional caption customer" },
        neededBy: "",
        lines: [
          {
            id: randomUUID(),
            kind: "ready",
            productId: id(7),
            name: marker,
            code: "CK18",
            colour: "Navy",
            quantity: 2,
            unit: "pcs",
            estimatedRate: 1050,
            fulfilment: "Ready",
            instructions: "",
            invoiced: 0,
            cancelled: 0,
          },
        ],
      };
    const saved = await http("/api/sales/orders", {
      entity: id(4),
      operation: randomUUID(),
      action: "save",
      order,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    const read = (entity = id(4), authenticated = true) =>
      http(
        "/api/sales/orders?" +
          new URLSearchParams({
            entity,
            worklist: "1",
            q: saved.body.order.reference,
            filters: JSON.stringify(emptyOrderWorkFilters),
          }),
        undefined,
        authenticated,
      );
    let page = await read();
    assert.equal(page.status, 200, JSON.stringify(page));
    assert.equal(page.body.orders.length, 1);
    assert.equal(page.body.orders[0].id, order.id);
    assert.equal(page.body.summaries[order.id].reserved, 0);
    assert.equal(
      orderWorkSummary(page.body.orders[0], page.body.summaries[order.id]),
      "2 ready-made pieces · not reserved",
    );
    const stocks = [randomUUID(), randomUUID()];
    for (const stock of stocks)
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,1050,$6)",
        [
          stock,
          id(7),
          id(4),
          id(5),
          `FIC-RESERVED-${stock}`,
          { unit: "pcs", pieceColour: "Navy" },
        ],
      );
    const reserved = await http("/api/sales/fulfilment", {
      entity: id(4),
      order: order.id,
      operation: randomUUID(),
      request: {
        action: "reserve",
        orderRevision: 1,
        revision: 0,
        pieces: stocks.map((stock) => ({
          stockId: stock,
          lineId: order.lines[0].id,
          quantity: 1,
          barcode: `FIC-RESERVED-${stock}`,
          revision: 0,
        })),
      },
    });
    assert.equal(reserved.status, 200, JSON.stringify(reserved));
    const counts = async () =>
        (
          await db.query(
            "select (select count(*)::int from accounting_transactions)money,(select count(*)::int from inventory_movements)movements,(select count(*)::int from sales_order_reservations)reservations",
          )
        ).rows[0],
      before = await counts();
    page = await read();
    assert.equal(page.status, 200);
    assert.equal(page.body.summaries[order.id].reserved, 2);
    assert.equal(
      orderWorkSummary(page.body.orders[0], page.body.summaries[order.id]),
      "2 ready-made pieces · 2 reserved",
    );
    assert.deepEqual(await counts(), before);
    assert.equal((await read(id(9998))).status, 403);
    assert.equal((await read(id(4), false)).status, 401);
    assert.deepEqual(await counts(), before);
    console.log(
      "PASS actual HTTP worklist projected real reserved0→2 with exact native captions; unauthorized/foreign entity denied, authorized page only, no read-side money/stock/reservation writes.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
