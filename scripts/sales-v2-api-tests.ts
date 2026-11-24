/** Real Next route -> actor guard -> server recomputation -> native PostgreSQL.
 * Requires a NEW local copy of a completed financial fixture; never hosted. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import type { TaxProfile } from "../lib/tax/classification";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
const configured = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(configured);
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === (process.env.THREADFLO_SALES_TEST_PORT || "55498") &&
    (url.pathname === "/threadflo_sales_20261001" ||
      /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname)),
  "Only the explicitly configured loopback Sales V2 API fixture is allowed",
);
const base = process.env.SALES_API_TEST_BASE || "http://localhost:3199";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = id(1),
  business = id(2),
  group = id(3),
  entity = id(4),
  location = id(5),
  customer = id(6),
  product = id(7),
  stock = id(8);
async function main() {
  const db = new Pool({ connectionString: configured });
  try {
    assert(
      (await db.query("select to_regclass($1) t", ["sales_customer_custody"]))
        .rows[0].t,
      "All reviewed local migrations must already be installed",
    );
    assert.equal(
      (
        await db.query("select count(*)::int n from businesses where id=$1", [
          business,
        ])
      ).rows[0].n,
      0,
      "API fixtures must be seeded only once; no existing test records are changed",
    );
    await db.query(
      "alter table company_entities add column if not exists legal_name text,add column if not exists gstin text,add column if not exists address text;alter table inventory_locations add column if not exists name text,add column if not exists business_group_id uuid;alter table products add column if not exists price numeric,add column if not exists wholesale_rate numeric,add column if not exists piece_serial boolean;",
    );
    await db.query("insert into businesses values($1)", [business]);
    await db.query("insert into business_groups values($1,$2)", [
      group,
      business,
    ]);
    await db.query(
      "insert into company_entities(id,business_group_id,name,legal_name,gstin,address,gst_registration_review) values($1,$2,'API fixture shop','Fictional API shop','27AAACF1234A1Z3','1 Fictional Road',$3)",
      [
        entity,
        group,
        {
          gstin: "27AAACF1234A1Z3",
          kind: "regular",
          reviewedOn: "2026-09-01",
          turnoverByYear: {},
        },
      ],
    );
    await db.query("insert into user_profiles values($1,$2,'owner')", [
      actor,
      business,
    ]);
    await db.query(
      "insert into inventory_locations(id,company_entity_id,location_type,name,business_group_id) values($1,$2,'store','API Godown',$3)",
      [location, entity, group],
    );
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Aditi API fixture','9999991234')",
      [customer, group],
    );
    await db.query(
      "insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id,price,metadata) values($1,$2,'API cotton kurta','API-CK18','API-CK18','active',$3,1050,'{\"unit\":\"pcs\"}')",
      [product, group, entity],
    );
    const profile: TaxProfile = {
      id: id(9),
      effectiveFrom: "2025-09-22",
      status: "approved",
      hsn: "620442",
      description: "Fictional reviewed garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Fictional test review",
      evidence: "Isolated fixture only",
    };
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      group,
      product,
      profile,
    ]);
    await db.query(
      'insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata) values($1,$2,1,$3,$4,\'in_stock\',\'API-PIECE-1\',1050,\'{"unit":"pcs","physicalIdentityVersion":1,"pieceColour":"Navy","pieceRevision":0}\')',
      [stock, product, entity, location],
    );
    const headers = {
        "Content-Type": "application/json",
        "x-sales-test-token": token!,
        cookie: "satvaseekr_dev_auth=1",
      },
      now = new Date().toISOString(),
      visitId = randomUUID();
    const visit: SalesVisit = {
      id: visitId,
      revision: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
      operator: "API owner",
      document: {
        id: visitId,
        form: "si",
        h: {
          date: accountingToday(),
          company_entity_id: entity,
          godown: location,
          seller_gstin: "27AAACF1234A1Z3",
          tax_inclusive: true,
          supply_mode: "pickup",
          sale_type: "Retail",
          retail_workflow_version: 1,
          party: customer,
          customer_name: "Aditi API fixture",
          mobile: "9999991234",
        },
        lines: [
          {
            id: randomUUID(),
            pid: product,
            name: "API cotton kurta",
            code: "API-CK18",
            qty: 1,
            rate: 1050,
            unit: "pcs",
            stockId: stock,
            stockBarcode: "API-PIECE-1",
            stockRevision: 0,
            pieceColour: "Navy",
            handover: "Take now",
            handoverExplicit: true,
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
    async function get(path: string, auth = true) {
      const r = await fetch(base + path, {
        headers: auth ? headers : { cookie: headers.cookie },
      });
      return { status: r.status, body: await r.json() };
    }
    async function post(path: string, body: unknown, origin?: string) {
      const r = await fetch(base + path, {
        method: "POST",
        headers: { ...headers, ...(origin ? { origin } : {}) },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    }
    assert.equal(
      (
        await get(
          `/api/sales/credits?entity=${entity}&customer=${customer}`,
          false,
        )
      ).status,
      401,
      "No fixture auth token is denied",
    );
    const command = {
      id: visitId,
      revision: 0,
      eventId: randomUUID(),
      action: "confirm",
      document: visit,
      payload: {},
    };
    assert.equal(
      (
        await post(
          "/api/sales/visits",
          command,
          "https://untrusted.example.invalid",
        )
      ).status,
      403,
    );
    const confirmed = await post("/api/sales/visits", command);
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.status, "confirmed");
    assert.equal(Number(confirmed.body.total), 1050);
    // Pretend the committed response was lost; do not invent another operation.
    const recovered = await get(`/api/sales/visits?id=${visitId}`);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.sale_id, confirmed.body.sale_id);
    const replay = await post("/api/sales/visits", command);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.sale_id, confirmed.body.sale_id);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sale_entries where sales_visit_id=$1",
          [visitId],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_receipts where visit_id=$1 and mode='UPI'",
          [visitId],
        )
      ).rows[0].n,
      1,
    );
    const changed = structuredClone(command);
    changed.document.payments[0].amount = 1049;
    assert.equal(
      (await post("/api/sales/visits", changed)).status,
      409,
      "Changed payload cannot reuse an uncertain issue ID",
    );
    assert.equal(
      (
        await get(
          `/api/sales/credits?entity=10000000-0000-4000-8000-000000000003&customer=${customer}`,
        )
      ).status,
      403,
      "Cross-business entity is denied",
    );
    const demand = {
      id: randomUUID(),
      entity,
      reference: "",
      revision: 0,
      status: "open",
      customer: {
        id: customer,
        name: "Aditi API fixture",
        phone: "9999991234",
      },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Reference garment",
          code: "REF-LH12",
          colour: "Maroon",
          quantity: 1,
          unit: "pcs",
          estimatedRate: 8000,
          fulfilment: "Source",
          instructions: "Floor length",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const order = await post("/api/sales/orders", {
      entity,
      operation: randomUUID(),
      action: "save",
      order: demand,
    });
    assert.equal(order.status, 200, JSON.stringify(order.body));
    assert.equal(
      (await get(`/api/sales/fulfilment?entity=${entity}&order=${demand.id}`))
        .status,
      200,
    );
    const candidatesPath = `/api/sales/fulfilment?entity=${entity}&order=${demand.id}&candidates=${demand.lines[0].id}`;
    const candidates = await get(candidatesPath + "&query=older%20receipt");
    assert.equal(candidates.status, 200, JSON.stringify(candidates.body));
    assert.deepEqual(
      candidates.body,
      { version: 1, pieces: [], hasMore: false, nextCursor: null },
      "Candidate search is real scoped SQL, with no fake received stock",
    );
    assert.equal((await get(candidatesPath + "&after=not-a-uuid")).status, 400);
    assert.equal(
      (await get(candidatesPath + "&query=" + "x".repeat(121))).status,
      400,
    );
    assert.equal((await get(candidatesPath, false)).status, 401);
    const noCustomer = structuredClone(demand);
    noCustomer.id = randomUUID();
    noCustomer.customer.id = "";
    assert.equal(
      (
        await post("/api/sales/orders", {
          entity,
          operation: randomUUID(),
          action: "save",
          order: noCustomer,
        })
      ).status,
      400,
    );
    const intake = {
      entity,
      id: randomUUID(),
      operation: randomUUID(),
      request: {
        action: "intake",
        revision: 0,
        customer,
        location,
        garment: "Customer blouse",
        instructions: "Shorten sleeves",
        quote: 1200,
        received: true,
      },
    };
    const received = await post("/api/sales/custody", intake);
    assert.equal(received.status, 200, JSON.stringify(received.body));
    assert.equal(received.body.custody.stage, "received");
    const intakeReplay = await post("/api/sales/custody", intake);
    assert.deepEqual(intakeReplay, received);
    console.log(
      JSON.stringify({
        ok: true,
        scope:
          "Real HTTP routes and server authorization/tax recomputation backed by isolated native PostgreSQL",
        visit: visitId,
        invoice: confirmed.body.invoice_number,
        checks: [
          "anonymous token denied",
          "cross-origin denied",
          "reviewed exact-piece SI",
          "lost response recovered as same SI",
          "replay no duplicate invoice or UPI",
          "changed payload denied",
          "cross-entity denied",
          "SO demand save/customer guard",
          "scoped received-item server search, cursor validation and unauthorized read denial",
          "custody intake exact replay",
        ],
      }),
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
