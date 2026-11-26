/** Browser-facing HTTP contracts backed by the isolated native API fixture.
 * Purchase seed is fictional setup through its existing atomic command; every
 * SO match/hold/SI/release below is a real Next route, not a mocked RPC. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
const connection = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(connection);
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
const base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    const headers = {
      "content-type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const http = async (path: string, body?: unknown, auth = true) => {
      const response = await fetch(base + path, {
        headers: auth ? headers : { "content-type": "application/json" },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const supplier = randomUUID();
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Fictional lot supplier','supplier')",
      [supplier, id(3)],
    );
    const purchased = (
      await db.query(
        "select commit_purchase_inward($1,$2,$3,$4,$5,$6,2000,0,2000,true,$7) result",
        [
          id(3),
          id(1),
          id(4),
          supplier,
          `FIC-LOT-${supplier}`,
          accountingToday(),
          JSON.stringify([
            {
              product_id: id(7),
              location_id: id(5),
              quantity: 20,
              rate: 100,
              unit: "pcs",
              sku: "API-CK18",
              internal_code: "API-CK18",
              raw_description: "Fictional legacy aggregate",
              line_total: 2000,
              physical_identity: false,
            },
          ]),
        ],
      )
    ).rows[0].result;
    const stock = (
      await db.query(
        "select * from inventory_units where metadata->>'purchaseId'=$1",
        [purchased.purchaseId],
      )
    ).rows[0];
    assert(
      stock &&
        Number(stock.quantity) === 20 &&
        stock.metadata.physicalIdentityVersion !== 1,
    );
    const barcode = stock.barcode || `FIC-LOT-${stock.id}`;
    if (!stock.barcode)
      await db.query("update inventory_units set barcode=$1 where id=$2", [
        barcode,
        stock.id,
      ]);
    await db.query(
      "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','received',$5)",
      [id(2), randomUUID(), id(3), purchased.purchaseId, id(1)],
    );
    const orderId = randomUUID(),
      lineId = randomUUID(),
      order = {
        id: orderId,
        entity: id(4),
        reference: "",
        revision: 0,
        status: "open",
        customer: {
          id: id(6),
          name: "Fictional customer",
          phone: "9999991234",
        },
        neededBy: "",
        lines: [
          {
            id: lineId,
            kind: "custom",
            name: "Fictional Source",
            code: "REF-LOT",
            colour: "",
            quantity: 3,
            unit: "pcs",
            estimatedRate: 1050,
            fulfilment: "Source",
            instructions: "",
            instructionVersion: 1,
            invoiced: 0,
            cancelled: 0,
          },
        ],
      };
    const created = await http("/api/sales/orders", {
      entity: id(4),
      operation: randomUUID(),
      action: "save",
      order,
    });
    assert.equal(created.status, 200, JSON.stringify(created));
    const query = `entity=${id(4)}&order=${orderId}`;
    const state = async () => {
      const value = await http(`/api/sales/fulfilment?${query}`);
      assert.equal(value.status, 200, JSON.stringify(value));
      return value.body;
    };
    const command = async (request: any, operation = randomUUID()) => {
      const current = await state();
      return {
        entity: id(4),
        order: orderId,
        operation,
        request: {
          orderRevision: current.order.revision,
          revision: current.revision,
          ...request,
        },
      };
    };
    const matched = await http(
      "/api/sales/fulfilment",
      await command({
        action: "matchPurchase",
        lineId,
        stockId: stock.id,
        barcode,
        stockRevision: 0,
        acknowledged: true,
      }),
    );
    assert.equal(matched.status, 200, JSON.stringify(matched));
    const before = await state();
    assert.equal(before.reservationBalanceVersion, 2);
    const intent = await command({
      action: "reserve",
      pieces: [
        { stockId: stock.id, lineId, quantity: 3, barcode, revision: 0 },
      ],
    });
    assert.equal(
      (await http("/api/sales/fulfilment", intent, false)).status,
      401,
    );
    const held = await http("/api/sales/fulfilment", intent);
    assert.equal(held.status, 200, JSON.stringify(held));
    const child = held.body.reservations[0].stock_id;
    assert.notEqual(child, stock.id);
    assert.deepEqual(
      await http("/api/sales/fulfilment", intent),
      held,
      "Lost response retries unchanged operation only",
    );
    const changed = structuredClone(intent);
    changed.request.pieces[0].quantity = 2;
    const changedResult = await http("/api/sales/fulfilment", changed);
    assert.notEqual(changedResult.status, 200);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_order_source_lot_splits where parent_stock_id=$1",
          [stock.id],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      Number(
        (
          await db.query("select quantity from inventory_units where id=$1", [
            stock.id,
          ])
        ).rows[0].quantity,
      ),
      17,
    );
    assert.equal(
      (
        await http(
          "/api/sales/fulfilment",
          await command({ action: "preference", preference: "partial" }),
        )
      ).status,
      200,
    );
    const current = await state(),
      visitId = randomUUID(),
      eventId = randomUUID(),
      now = new Date().toISOString();
    const visit: SalesVisit = {
      id: visitId,
      revision: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
      operator: "Local API owner",
      document: {
        id: visitId,
        form: "si",
        h: {
          date: accountingToday(),
          company_entity_id: id(4),
          godown: id(5),
          seller_gstin: "27AAACF1234A1Z3",
          tax_inclusive: true,
          supply_mode: "pickup",
          sale_type: "Retail",
          retail_workflow_version: 1,
          party: id(6),
          customer_name: "Fictional customer",
          mobile: "9999991234",
        },
        lines: [
          {
            id: randomUUID(),
            pid: id(7),
            name: "API cotton kurta",
            code: "API-CK18",
            qty: 1,
            unit: "pcs",
            rate: 1050,
            stockId: child,
            stockBarcode: barcode,
            stockRevision: 0,
            handover: "Collect later",
            handoverExplicit: true,
            sourceSalesOrderId: orderId,
            sourceSalesOrderLineId: lineId,
            sourceSalesOrderRevision: current.order.revision,
            sourceMatchAcknowledged: true,
          },
        ],
        conf: {},
        history: [],
      },
      context: { buyingFor: "", age: "", occasion: "", budget: "" },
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
      payments: [{ id: randomUUID(), mode: "UPI", amount: 1050 }],
      noPurchaseReason: "",
    };
    const invoiceIntent = {
      id: visitId,
      revision: 0,
      eventId,
      action: "confirm",
      document: visit,
      payload: {},
    };
    const issued = await http("/api/sales/visits", invoiceIntent);
    assert.equal(issued.status, 200, JSON.stringify(issued));
    assert.deepEqual(await http("/api/sales/visits", invoiceIntent), issued);
    const remaining = await state();
    assert.equal(remaining.reservations[0].quantity, 2);
    assert.equal(remaining.order.lines[0].invoiced, 1);
    const release = await http(
      "/api/sales/fulfilment",
      await command({ action: "release" }),
    );
    assert.equal(release.status, 200, JSON.stringify(release));
    const actual = (
      await db.query(
        "select quantity,status,metadata from inventory_units where id=$1",
        [child],
      )
    ).rows[0];
    assert.equal(Number(actual.quantity), 2);
    assert.equal(actual.status, "in_stock");
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_receipts where visit_id=$1 and mode='UPI'",
          [visitId],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select sum(quantity) q from inventory_units where id=$1::uuid or metadata->>'lotSourceStockId'=$1::text",
            [stock.id],
          )
        ).rows[0].q,
      ),
      20,
    );
    console.log(
      JSON.stringify({
        ok: true,
        scope: "real HTTP Next→native PostgreSQL; fictional Purchase seed",
        orderId,
        sourceStock: stock.id,
        heldLot: child,
        visitId,
        checks: [
          "Source Purchase match preserved",
          "3/20 hold exact replay",
          "changed operation refused",
          "auth denial",
          "actual source-linked SI once",
          "2-unit release does not release sold custody",
          "20 units conserved",
        ],
      }),
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
