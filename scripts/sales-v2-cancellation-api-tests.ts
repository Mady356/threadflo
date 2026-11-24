/** Real HTTP -> actor guard -> local native PG. Fictional stock/plan setup is
 * explicit SQL; order/advance, invoice, reservation and cancellation use APIs. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  databaseUrl = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["localhost", "127.0.0.1"].includes(databaseUrl.hostname) &&
    databaseUrl.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(databaseUrl.pathname),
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
    const request = async (
      path: string,
      body?: unknown,
      authenticated = true,
    ) => {
      const response = await fetch(base + path, {
        headers: authenticated
          ? headers
          : { "Content-Type": "application/json" },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const doc = {
      id: randomUUID(),
      entity: id(4),
      reference: "",
      revision: 0,
      status: "open",
      customer: { id: id(6), name: "Fictional customer", phone: "9999991234" },
      neededBy: "",
      initialAdvance: {
        amount: 3000,
        method: "UPI",
        reference: "",
        received: true,
        date: accountingToday(),
      },
      lines: [
        {
          id: randomUUID(),
          kind: "ready",
          productId: id(7),
          name: "Fictional navy kurta",
          code: "CK18",
          colour: "Navy",
          quantity: 4,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Ready",
          instructions: "",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
        {
          id: randomUUID(),
          kind: "custom",
          name: "Fictional custom kurta",
          code: "REF-FICTIONAL",
          colour: "Navy",
          quantity: 1,
          unit: "pcs",
          estimatedRate: 2000,
          fulfilment: "Make",
          instructions: "Original sleeves",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const created = await request("/api/sales/orders", {
      entity: id(4),
      operation: randomUUID(),
      action: "save",
      order: doc,
    });
    assert.equal(created.status, 200, JSON.stringify(created));
    const plan = (
      await db.query(
        "select plan_production_lines($1,$2,$3,$4,$5,'Fictional cancellation work','Stitching','',$6) result",
        [
          id(2),
          id(3),
          id(4),
          id(1),
          randomUUID(),
          JSON.stringify([
            {
              orderId: doc.id,
              lineId: doc.lines[1].id,
              revision: 1,
              quantity: 1,
            },
          ]),
        ],
      )
    ).rows[0].result.order;
    const originalPlan = (
      await db.query("select document from production_orders where id=$1", [
        plan.id,
      ])
    ).rows[0].document;
    const stocks = [randomUUID(), randomUUID()];
    for (const [index, quantity] of [3, 1].entries())
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata) values($1,$2,$3,$4,$5,'in_stock',$6,1050,$7)",
        [
          stocks[index],
          id(7),
          quantity,
          id(4),
          id(5),
          `FIC-CANCEL-${stocks[index]}`,
          { unit: "pcs", pieceColour: "Navy" },
        ],
      );
    const state = await request(
      `/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}`,
    );
    assert.equal(state.status, 200, JSON.stringify(state));
    const advance = state.body.advances[0];
    const preference = await request("/api/sales/fulfilment", {
      entity: id(4),
      order: doc.id,
      operation: randomUUID(),
      request: {
        action: "preference",
        preference: "partial",
        orderRevision: state.body.order.revision,
        revision: state.body.revision,
      },
    });
    assert.equal(preference.status, 200, JSON.stringify(preference));
    const catalogue = await request(
      `/api/sales/catalogue?entity=${id(4)}&location=${id(5)}&ids=${id(7)}`,
    );
    assert.equal(catalogue.status, 200, JSON.stringify(catalogue));
    const item = catalogue.body.items[0],
      visitId = randomUUID(),
      now = new Date().toISOString();
    const visit: SalesVisit = {
      id: visitId,
      revision: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
      operator: "Fictional cancellation test",
      document: {
        id: visitId,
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
          party: id(6),
          customer_name: "Fictional customer",
        },
        lines: [
          {
            id: randomUUID(),
            pid: id(7),
            name: item.line.name,
            code: item.line.code,
            qty: 3,
            unit: "pcs",
            rate: 1050,
            disc: 0,
            stockId: stocks[0],
            stockBarcode: `FIC-CANCEL-${stocks[0]}`,
            stockRevision: 0,
            pieceColour: "Navy",
            requestedColour: "Navy",
            pieceSerialized: false,
            priceBinding: "catalogue",
            pricingChannel: "Retail",
            priceKnown: true,
            presetRate: 1050,
            tax_profile: item.line.tax_profile,
            handover: "Take now",
            sourceSalesOrderId: doc.id,
            sourceSalesOrderLineId: doc.lines[0].id,
            sourceSalesOrderRevision: 1,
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
      payments: [{ id: randomUUID(), mode: "UPI", amount: 1150 }],
      advanceAllocations: [{ id: advance.id, amount: 2000 }],
      noPurchaseReason: "",
    };
    visit.document.h.mobile = state.body.order.customer.phone;
    visit.document.h.customer_name = state.body.order.customer.name;
    const immediateHandover = await request("/api/sales/visits", {
      id: visitId,
      revision: 0,
      eventId: randomUUID(),
      action: "confirm",
      document: visit,
    });
    assert.equal(immediateHandover.status, 409, JSON.stringify(immediateHandover));
    assert.match(immediateHandover.body.error, /handover_must_be_separate/);
    visit.document.lines[0].handover = "Collect later";
    const invoice = await request("/api/sales/visits", {
      id: visitId,
      revision: 0,
      eventId: randomUUID(),
      action: "confirm",
      document: visit,
    });
    assert.equal(invoice.status, 200, JSON.stringify(invoice));
    const originalInvoice = (
      await db.query("select document from sales_visits where id=$1", [visitId])
    ).rows[0].document;
    let fulfilment = await request(
      `/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}`,
    );
    assert.equal(fulfilment.status, 200, JSON.stringify(fulfilment));
    assert.equal(fulfilment.body.order.lines[0].invoiced, 3);
    assert.equal(fulfilment.body.sourceProjectionVersion, 1);
    assert.equal(fulfilment.body.invoices[0].handed, 0);
    const ledger=await request(`/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}&view=advance`);
    assert.equal(ledger.status,200,JSON.stringify(ledger));assert.equal(ledger.body.received,3000);assert.equal(ledger.body.applied,2000);assert.equal(ledger.body.remaining,1000);assert.equal(ledger.body.events.length,2);assert.equal(ledger.body.events[1].visitId,visitId);assert.equal(ledger.body.events[1].invoiceOrdinal,1);assert.equal(ledger.body.events[1].remainingAfter,1000);
    assert.equal((await request(`/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}&view=advance&offset=-1`)).status,400);
    assert.equal((await request(`/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}&view=advance`,undefined,false)).status,401);
    const issuedSource = await request(`/api/sales/visits?id=${visitId}`);
    assert.equal(issuedSource.status, 200, JSON.stringify(issuedSource));
    const handover = await request("/api/sales/visits", { id: visitId, revision: issuedSource.body.revision, eventId: randomUUID(), action: "handover", payload: { lines: [{ id: visit.document.lines[0].id, quantity: 1 }], handover: { version: 1, method: "counter", recipient: state.body.order.customer.name } } });
    assert.equal(handover.status, 200, JSON.stringify(handover));
    fulfilment = await request(`/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}`);
    assert.equal(fulfilment.body.invoices[0].handed, 1);
    const progress = await request(`/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}&view=progress`);
    assert.equal(progress.status, 200, JSON.stringify(progress));
    assert.equal(progress.body.total, 3150);
    assert.equal(progress.body.quantity, 3);
    assert.equal(progress.body.handed, 1);
    assert.equal(progress.body.next, null);
    assert.equal(progress.body.invoices.length, 1);
    assert.equal(progress.body.invoices[0].advance, 2000);
    assert.deepEqual(progress.body.invoices[0].methods, [{ method: "UPI", amount: 1150 }]);
    assert.equal((await request(`/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}&view=progress&offset=-1`)).status, 400);
    const reserve = await request("/api/sales/fulfilment", {
      entity: id(4),
      order: doc.id,
      operation: randomUUID(),
      request: {
        action: "reserve",
        orderRevision: fulfilment.body.order.revision,
        revision: fulfilment.body.revision,
        pieces: [
          {
            lineId: doc.lines[0].id,
            stockId: stocks[1],
            quantity: 1,
            barcode: `FIC-CANCEL-${stocks[1]}`,
            revision: 0,
          },
        ],
      },
    });
    assert.equal(reserve.status, 200, JSON.stringify(reserve));
    fulfilment = reserve;
    const readPath = `/api/sales/orders?entity=${id(4)}&id=${doc.id}&review=cancellation`;
    const review = await request(readPath);
    assert.equal(review.status, 200, JSON.stringify(review));
    assert.equal(review.body.advanceRemaining, 1000);
    assert.equal(review.body.overview.advanceReceived, 3000);
    assert.equal(review.body.overview.reserved, 1);
    assert.equal((await request(readPath, undefined, false)).status, 401);
    assert.equal((await request(readPath.replace(id(4), id(999)))).status, 403);
    const counts = async () =>
      (
        await db.query(
          "select (select count(*) from inventory_movements)::int movements,(select count(*) from accounting_transactions)::int money,(select count(*) from sales_receipts)::int receipts",
        )
      ).rows[0];
    const before = await counts();
    const stale = await request("/api/sales/orders", {
      entity: id(4),
      operation: randomUUID(),
      action: "cancel",
      order: created.body.order,
    });
    assert.equal(stale.status, 409, JSON.stringify(stale));
    const command = {
      entity: id(4),
      operation: randomUUID(),
      action: "cancel",
      order: review.body.order,
    };
    const cancelled = await request("/api/sales/orders", command);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled));
    assert.equal(cancelled.body.order.status, "cancelled");
    assert.deepEqual(
      cancelled.body.order.lines.map((l: any) => [l.invoiced, l.cancelled]),
      [
        [3, 1],
        [0, 1],
      ],
    );
    assert.deepEqual(await request("/api/sales/orders", command), cancelled);
    assert.deepEqual(
      await counts(),
      before,
      "Cancellation does not reverse stock movements, cash or receipts",
    );
    assert.deepEqual(
      (
        await db.query("select document from sales_visits where id=$1", [
          visitId,
        ])
      ).rows[0].document,
      originalInvoice,
    );
    assert.deepEqual(
      (
        await db.query("select document from production_orders where id=$1", [
          plan.id,
        ])
      ).rows[0].document,
      originalPlan,
    );
    assert.equal(
      (
        await db.query("select status from inventory_units where id=$1", [
          stocks[1],
        ])
      ).rows[0].status,
      "in_stock",
      "Existing exact reservation is released, not sold or physically returned",
    );
    const final = await request(readPath);
    assert.equal(final.body.advanceRemaining, 1000);
    assert.equal(final.body.overview.impacts.length, 1);
    assert.equal(final.body.overview.reserved, 0);
    const changedReplay = await request("/api/sales/orders", {
      ...command,
      order: { ...command.order, neededBy: "2026-11-29" },
    });
    assert.equal(changedReplay.status, 503);
    assert.deepEqual(await counts(), before);
    console.log(
      "PASS actual cancellation HTTP/native-PG: atomic SO+3000 advance, partial SI uses2000 advance+1150 actual receipt, remaining1000 displayed; exact hold released; stale cancellation rolls back; two open pieces cancel once; original SI/PRD/invoiced quantities/actual money/stock history preserved; durable review; exact replay and changed replay denial; unauthenticated and wrong-store denied.",
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
