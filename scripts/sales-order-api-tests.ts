/** Real HTTP → route validation → PostgreSQL RPC → response; no mocked APIs. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { SalesOrder } from "../lib/threadflo/sales-order";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
const base = "http://localhost:3193",
  dbUrl = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "";
const parsed = new URL(dbUrl);
if (
  !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
  parsed.port !== "55491" ||
  parsed.pathname !== "/threadflo_sales_20261001"
)
  throw Error("Disposable Sales cluster required.");
const db = new Pool({ connectionString: dbUrl, max: 2 }),
  id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function call(path: string, body?: unknown, authenticated = true) {
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Cookie: "satvaseekr_dev_auth=1",
      ...(authenticated
        ? { "x-sales-test-token": process.env.THREADFLO_SALES_TEST_TOKEN || "" }
        : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}
async function main() {
  try {
    const denied = await call(
      `/api/sales/orders?entity=${id(4)}`,
      undefined,
      false,
    );
    assert.equal(denied.status, 401);
    const outside = await call(`/api/sales/orders?entity=${randomUUID()}`);
    assert.equal(outside.status, 403);
    const stockId = randomUUID();
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,metadata,selling_price) values($1,$2,$3,$4,3,'in_stock','{\"unit\":\"pcs\"}',100)",
      [stockId, id(7), id(4), id(5)],
    );
    // A matched lot beyond the ordinary product picker page must be reloadable.
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,metadata,selling_price) select gen_random_uuid(),$1,$2,$3,1,'in_stock','{\"unit\":\"pcs\"}',100 from generate_series(1,110)",
      [id(7), id(4), id(5)],
    );
    const lastStock = `ffffffff-ffff-4fff-8fff-${randomUUID().slice(-12)}`;
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,metadata,selling_price) values($1,$2,$3,$4,1,'in_stock','{\"unit\":\"pcs\"}',100)",
      [lastStock, id(7), id(4), id(5)],
    );
    const piecePath = `/api/sales/pieces?entity=${id(4)}&location=${id(5)}&product=${id(7)}&stock=${lastStock}`;
    const exact = await call(piecePath);
    assert.equal(exact.status, 200, JSON.stringify(exact.body));
    assert.deepEqual(
      exact.body.pieces.map((p: { id: string }) => p.id),
      [lastStock],
    );
    assert.equal(
      (await call(piecePath.replace(lastStock, "invalid"))).status,
      400,
    );
    assert.equal(
      (await call(piecePath.replace(id(4), randomUUID()))).status,
      403,
    );
    const draft: SalesOrder = {
      id: randomUUID(),
      entity: id(4),
      reference: "FORGED",
      revision: 0,
      status: "open",
      customer: { id: id(6), name: "Forged", phone: "" },
      neededBy: "2026-11-28",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Requested design",
          code: "REF-API",
          colour: "",
          quantity: 3,
          unit: "pcs",
          estimatedRate: 100,
          fulfilment: "Source",
          instructions: "Reference instructions",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const saved = await call("/api/sales/orders", {
      entity: id(4),
      order: draft,
      operation: randomUUID(),
      action: "save",
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    let order = saved.body.order;
    const matchBody = {
      entity: id(4),
      order: order.id,
      revision: order.revision,
      operation: randomUUID(),
      request: {
        action: "match",
        lineId: order.lines[0].id,
        stockId,
        quantity: 3,
      },
    };
    const matched = await call("/api/sales/orders/matches", matchBody);
    assert.equal(matched.status, 200, JSON.stringify(matched.body));
    order = matched.body.order;
    assert.deepEqual(
      await call("/api/sales/orders/matches", matchBody),
      matched,
    );
    assert.equal(
      Number(
        (
          await db.query("select quantity from inventory_units where id=$1", [
            stockId,
          ])
        ).rows[0].quantity,
      ),
      3,
    );
    const state = await call(
      `/api/sales/orders/matches?entity=${id(4)}&order=${order.id}`,
    );
    assert.equal(state.status, 200, JSON.stringify(state.body));
    assert.equal(state.body.matches[0].available, 3);
    assert.equal(state.body.matches[0].snapshot.reference.code, "REF-API");
    assert.equal(state.body.matches[0].snapshot.actual.code, "ACTUAL-API");
    const visitId = randomUUID(),
      now = new Date().toISOString(),
      date = now.slice(0, 10);
    const visit: SalesVisit = {
      id: visitId,
      revision: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
      operator: "Fixture",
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
      view: "bill",
      scroll: 0,
      payments: [{ id: randomUUID(), mode: "Cash", amount: 100 }],
      noPurchaseReason: "",
      document: {
        id: visitId,
        form: "si",
        h: {
          company_entity_id: id(4),
          godown: id(5),
          party: id(6),
          customer_name: "API fixture customer",
          mobile: "",
          date,
          acc_date: date,
          supply_mode: "pickup",
          tax_inclusive: true,
          retail_workflow_version: 1,
          sourceOrderId: order.id,
          sourceOrderRevision: order.revision,
        },
        lines: [
          {
            id: randomUUID(),
            pid: id(7),
            code: "ACTUAL-API",
            name: "Actual supplied article",
            qty: 1,
            unit: "pcs",
            rate: 100,
            disc: 0,
            stockId,
            handover: "Take now",
            sourceOrderLineId: order.lines[0].id,
            orderMatchId: matchBody.operation,
          },
        ],
        conf: {},
        history: [],
      },
    };
    const saveBody = {
      id: visitId,
      revision: 0,
      eventId: randomUUID(),
      action: "save",
      document: visit,
    };
    const proposal = await call("/api/sales/visits", saveBody);
    assert.equal(proposal.status, 200, JSON.stringify(proposal.body));
    assert.equal(proposal.body.status, "active");
    const detached = structuredClone(visit);
    delete detached.document.h.sourceOrderId;
    for (const line of detached.document.lines) {
      delete line.orderMatchId;
      delete line.sourceOrderLineId;
    }
    const blockedDetach = await call("/api/sales/visits", {
      ...saveBody,
      revision: proposal.body.revision,
      eventId: randomUUID(),
      document: detached,
    });
    assert.equal(blockedDetach.status, 409, JSON.stringify(blockedDetach.body));
    assert.match(blockedDetach.body.error, /Sales Order link cannot/);
    assert.equal(
      (
        await db.query("select * from sale_entries where sales_visit_id=$1", [
          visitId,
        ])
      ).rows.length,
      0,
      "Preview/draft cannot create invoice.",
    );
    const confirmBody = {
      ...saveBody,
      revision: proposal.body.revision,
      eventId: randomUUID(),
      action: "confirm",
      document: { ...visit, revision: proposal.body.revision },
    };
    const issued = await call("/api/sales/visits", confirmBody);
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.equal(issued.body.status, "confirmed");
    assert(
      issued.body.invoice_number?.startsWith("TF/"),
      "Installed GST invoice numbering is preserved.",
    );
    const replay = await call("/api/sales/visits", confirmBody);
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(replay.body.sale_id, issued.body.sale_id);
    const updated = await call(
      `/api/sales/orders?entity=${id(4)}&id=${order.id}`,
    );
    assert.equal(updated.body.order.lines[0].invoiced, 1);
    assert.equal(updated.body.order.lines[0].code, "REF-API");
    assert.equal(
      Number(
        (
          await db.query("select quantity from inventory_units where id=$1", [
            stockId,
          ])
        ).rows[0].quantity,
      ),
      2,
    );
    assert.equal(
      (
        await db.query("select * from sale_entries where sales_visit_id=$1", [
          visitId,
        ])
      ).rows.length,
      1,
    );
    assert.equal(
      (
        await db.query(
          "select * from sales_order_invoice_links where order_id=$1",
          [order.id],
        )
      ).rows.length,
      1,
    );
    const stale = await call("/api/sales/orders/matches", {
      ...matchBody,
      operation: randomUUID(),
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.outcome, "not_applied");
    const candidates = [0, 1].map(() => {
      const v = structuredClone(visit);
      v.id = v.document.id = randomUUID();
      v.document.h.sourceOrderRevision = updated.body.order.revision;
      v.document.lines[0].id = randomUUID();
      v.document.lines[0].qty = 2;
      v.payments[0].amount = 200;
      return {
        id: v.id,
        revision: 0,
        eventId: randomUUID(),
        action: "confirm",
        document: v,
      };
    });
    const competing = await Promise.all(
      candidates.map((body) => call("/api/sales/visits", body)),
    );
    assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409]);
    const done = await call(`/api/sales/orders?entity=${id(4)}&id=${order.id}`);
    assert.equal(done.body.order.status, "completed");
    assert.equal(done.body.order.lines[0].invoiced, 3);
    assert.equal(
      (
        await db.query(
          "select * from sales_order_invoice_links where order_id=$1",
          [order.id],
        )
      ).rows.length,
      2,
    );
    const after = await call(
      `/api/sales/orders/matches?entity=${id(4)}&order=${order.id}`,
    );
    assert.equal(after.body.matches[0].available, 0);
    console.log(
      "PASS real localhost API → native PostgreSQL: 401/403 scopes, authoritative demand, no-effect matching/replay, draft without invoice, reviewed GST + atomic partial issue, exact replay, stale 409, competing final invoices commit once (200/409) and completed demand has zero invoice availability.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
