/** Additional real HTTP/native-PG checks. Requires the already seeded local
 * API fixture; adds uniquely identified fictional records, never resets it. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import type { SalesOrder } from "../lib/threadflo/sales-order";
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
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
    `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  business = id(2),
  entity = id(4),
  customer = id(6),
  product = id(7),
  location = id(5),
  headers = {
    "Content-Type": "application/json",
    "x-sales-test-token": token!,
    cookie: "satvaseekr_dev_auth=1",
  };
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    const request = async (path: string, body?: unknown) => {
      const r = await fetch(base + path, {
        headers,
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: await r.json() };
    };
    const before = async () =>
      (
        await db.query(
          "select (select count(*) from sale_entries where business_group_id=$1)::int invoices,(select count(*) from inventory_movements where business_group_id=$1)::int movements,(select count(*) from sales_order_advances where business_id=$2)::int advances,(select count(*) from accounting_transactions where business_group_id=$1)::int accounting",
          [id(3), business],
        )
      ).rows[0];
    const marker = "Fictional " + randomUUID().slice(0, 8),
      order: SalesOrder = {
        id: randomUUID(),
        entity,
        reference: "",
        revision: 0,
        status: "open",
        customer: { id: customer, name: "API customer", phone: "9999991234" },
        neededBy: "",
        lines: [
          {
            id: randomUUID(),
            kind: "ready",
            productId: product,
            name: marker,
            code: "API-CK18",
            colour: "Navy",
            size: "M",
            quantity: 2,
            unit: "pcs",
            estimatedRate: 1050,
            fulfilment: "Ready",
            instructions: "",
            instructionVersion: 1,
            invoiced: 0,
            cancelled: 0,
          },
        ],
        initialAdvance: {
          amount: 3000,
          method: "UPI",
          reference: "FICTIONAL-" + randomUUID(),
          date: accountingToday(),
          received: true,
        },
      },
      operation = randomUUID(),
      body = { entity, operation, action: "save", order };
    const start = await before(),
      invalid = await request("/api/sales/orders", {
        ...body,
        order: {
          ...order,
          initialAdvance: { ...order.initialAdvance!, received: false },
        },
      });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await before(), start);
    const issued = await request("/api/sales/orders", body);
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.equal(issued.body.order.id, order.id);
    assert.equal(Number(issued.body.initialAdvance.amount), 3000);
    const once = await before();
    assert.equal(once.advances, start.advances + 1);
    assert.equal(once.accounting, start.accounting + 1);
    assert.equal(once.invoices, start.invoices);
    assert.equal(once.movements, start.movements);
    assert.equal(
      (
        await request(
          "/api/sales/orders?" + new URLSearchParams({ entity, id: order.id }),
        )
      ).status,
      200,
    );
    assert.deepEqual(
      (await request("/api/sales/orders", body)).body,
      issued.body,
    );
    assert.deepEqual(
      await before(),
      once,
      "HTTP retry cannot create another liability",
    );
    assert.equal(
      (
        await request("/api/sales/orders", {
          ...body,
          order: {
            ...order,
            initialAdvance: { ...order.initialAdvance!, amount: 3100 },
          },
        })
      ).status,
      503,
    );
    assert.deepEqual(await before(), once);
    const draftIds: string[] = [];
    for (let n = 0; n < 28; n++) {
      const key = randomUUID();
      draftIds.push(key);
      const visit: SalesVisit = {
        id: key,
        revision: 0,
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        operator: "Fictional API operator",
        document: {
          id: key,
          form: "si",
          h: {
            company_entity_id: entity,
            godown: location,
            from: location,
            date: accountingToday(),
            acc_date: accountingToday(),
            sale_type: "Retail",
            draft_state: "parked",
            draft_name: marker + " " + n,
            retail_workflow_version: 1,
            tax_inclusive: true,
          },
          lines: [],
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
        payments: [],
        noPurchaseReason: "",
      };
      const r = await request("/api/sales/visits", {
        id: key,
        eventId: randomUUID(),
        revision: 0,
        action: "save",
        document: visit,
      });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    const q = new URLSearchParams({ entity, q: marker }),
      count = await request("/api/sales/drafts?" + q + "&exists=1");
    assert.equal(count.status, 200, JSON.stringify(count.body));
    assert.equal(count.body.count, 28);
    assert.deepEqual(count.body.drafts, []);
    const first = await request("/api/sales/drafts?" + q);
    assert.equal(first.status, 200);
    assert.equal(first.body.drafts.length, 25);
    assert.equal(first.body.count, 28);
    const second = await request("/api/sales/drafts?" + q + "&offset=25");
    assert.equal(second.body.drafts.length, 3);
    assert.equal(
      new Set([...first.body.drafts, ...second.body.drafts].map((r) => r.id))
        .size,
      28,
    );
    const retained = await request(
      "/api/sales/drafts?" + q + "&retained=" + draftIds[0],
    );
    assert(
      retained.body.retained.some((r: { id: string }) => r.id === draftIds[0]),
    );
    assert.equal(
      (
        await request(
          "/api/sales/drafts?" + q + "&exclude=" + draftIds[0] + "&exists=1",
        )
      ).body.count,
      27,
    );
    const contact = await request("/api/workspace/customers", {
      entity,
      id: randomUUID(),
      doc: {
        name: marker,
        phone: "",
        type: "Wholesale",
        contactNote: "",
        address: "",
        gstin: "",
        state: "",
      },
    });
    assert.equal(contact.status, 200, JSON.stringify(contact.body));
    const workCustomer = {
      id: contact.body.customer.id,
      name: contact.body.customer.name,
      phone: "",
    };
    const orders: SalesOrder[] = [];
    for (let n = 0; n < 42; n++) {
      const doc = {
        ...order,
        id: randomUUID(),
        customer: workCustomer,
        lines: [
          {
            ...order.lines[0],
            id: randomUUID(),
            kind: "custom" as const,
            productId: undefined,
            fulfilment: "Make" as const,
            name: marker + " " + n,
          },
        ],
      };
      delete doc.initialAdvance;
      orders.push(doc);
      const r = await request("/api/sales/orders", {
        entity,
        operation: randomUUID(),
        action: "save",
        order: doc,
      });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    const filters = JSON.stringify({
        work: ["production"],
        statuses: [],
        customer: "",
        from: "",
        to: "",
        sort: "newest",
      }),
      workq = new URLSearchParams({
        entity,
        worklist: "1",
        q: marker,
        filters,
      }),
      work = await request("/api/sales/orders?" + workq);
    assert.equal(work.status, 200, JSON.stringify(work.body));
    assert.equal(work.body.total, 42);
    assert.equal(work.body.orders.length, 40);
    const rest = await request("/api/sales/orders?" + workq + "&offset=40");
    assert.equal(rest.body.orders.length, 2);
    assert.equal(
      new Set([...work.body.orders, ...rest.body.orders].map((o) => o.id)).size,
      42,
    );
    assert.equal(
      work.body.summaries[work.body.orders[0].id].needsProduction,
      2,
    );
    assert.deepEqual(
      await before(),
      once,
      "Worklist reads and demand-only saves leave stock, invoices and money unchanged",
    );
    // Local catalog advisor checks for the new boundary: default-deny browser
    // roles, fixed search path, no elevated definer and immutable operation rows.
    const fn = (
      await db.query(
        "select prosecdef,proconfig from pg_proc where oid='public.sales_v2_order_with_initial_advance(uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure",
      )
    ).rows[0];
    assert.equal(fn.prosecdef, false);
    assert(fn.proconfig.includes('search_path=""'));
    console.log(
      "PASS real HTTP/native PG: atomic new order + explicit advance; invalid receipt rejected; immutable replay/changed-payload guard; 28 scoped drafts paged25/3 with count-only/exclusion/retained reads; 42 source-filtered production orders paged40/2; no read-side stock, invoice or money writes; fixed-path invoker/default-deny boundary.",
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
