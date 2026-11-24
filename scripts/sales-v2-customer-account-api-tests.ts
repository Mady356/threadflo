/** Fictional SQL sources + actual authenticated HTTP reads. No hosted data,
 * invoice mutations or mock API responses are used. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  readCustomerAccount,
  appendCustomerAccount,
  customerAccountActivity,
} from "../lib/threadflo/sales-customer-account";
const connection = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(connection),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(token && ["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    const customer = randomUUID(),
      visit = randomUUID(),
      foreignCustomer = randomUUID(),
      foreignVisit = randomUUID(),
      splitEvent = randomUUID(),
      originalLine = randomUUID();
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$3,'Fictional linked account','987657788'),($2,$3,'Unrelated customer','')",
      [customer, foreignCustomer, id(3)],
    );
    for (const [v, c, reference] of [
      [visit, customer, "SI-ACCOUNT-HTTP"],
      [foreignVisit, foreignCustomer, "SI-PRIVATE-ACCOUNT"],
    ])
      await db.query(
        "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,total,paid,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',32000,12029,'2026-11-20T09:00:00Z')",
        [
          v,
          id(2),
          id(3),
          id(4),
          id(5),
          c,
          id(1),
          JSON.stringify({
            document: {
              h: {
                issued_invoice_number: reference,
                date: "2026-11-20",
                sale_type: "Wholesale",
              },
              lines: [
                {
                  id: originalLine,
                  name: "Original immutable kurta",
                  qty: 40,
                  unit: "pcs",
                },
              ],
            },
          }),
        ],
      );
    const snapshot = (
      invoice: string,
      methods: { mode: string; amount: number; reference: string }[],
    ) => ({
      invoice,
      customer: "Fictional linked account",
      locationId: id(5),
      location: "Main Godown",
      verification: "staff_recorded",
      origin: "invoice_issue",
      methods,
    });
    await db.query(
      "insert into sales_visit_events(id,visit_id,business_id,actor_id,kind,payload,created_at) values($1,$2,$3,$4,'payment','{\"accountingDate\":\"2026-11-21\"}','2026-11-21T09:00:00Z')",
      [splitEvent, visit, id(2), id(1)],
    );
    for (const [mode, amount, second] of [
      ["UPI", 10000, 1],
      ["Bank transfer", 2000, 2],
    ] as const) {
      await db.query(
        "insert into sales_receipts(id,visit_id,event_id,amount,mode,status,created_at) values($1,$2,$3,$4,$5,'staff_recorded',$6)",
        [
          randomUUID(),
          visit,
          splitEvent,
          amount,
          mode,
          `2026-11-21T09:00:0${second}Z`,
        ],
      );
    }
    await db.query(
      "insert into sales_collection_documents(event_id,visit_id,business_id,company_entity_id,reference,accounting_date,amount,due_before,due_after,actual_received_total,snapshot,created_at,business_group_id,created_by) values($1,$2,$3,$4,$5,'2026-11-21',12000,32000,20000,12000,$6,'2026-11-21T09:00:00Z',$7,$8)",
      [
        splitEvent,
        visit,
        id(2),
        id(4),
        `RC-${splitEvent}`,
        JSON.stringify(
          snapshot("SI-ACCOUNT-HTTP", [
            { mode: "UPI", amount: 10000, reference: "" },
            { mode: "Bank transfer", amount: 2000, reference: "UTR" },
          ]),
        ),
        id(3),
        id(1),
      ],
    );
    for (let n = 0; n < 29; n++) {
      const event = randomUUID();
      await db.query(
        "insert into sales_visit_events(id,visit_id,business_id,actor_id,kind,payload,created_at) values($1,$2,$4,$5,'payment','{\"accountingDate\":\"2026-11-22\"}',$3)",
        [
          event,
          visit,
          new Date(Date.UTC(2026, 10, 22, 10, n)).toISOString(),
          id(2),
          id(1),
        ],
      );
      await db.query(
        "insert into sales_receipts(id,visit_id,event_id,amount,mode,status,created_at) values($1,$2,$3,1,'Cash','staff_recorded',$4)",
        [
          randomUUID(),
          visit,
          event,
          new Date(Date.UTC(2026, 10, 22, 10, n)).toISOString(),
        ],
      );
    }
    const headers = {
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const read = async (offset = 0, source = visit, actor = true) => {
      const response = await fetch(
        `${base}/api/workspace/party-account?${new URLSearchParams({ entity: id(4), party: customer, kind: "customer", offset: String(offset), source })}`,
        { headers: actor ? headers : {} },
      );
      return { status: response.status, body: await response.json() };
    };
    const before = (
      await db.query(
        "select (select md5(document::text) from sales_visits where id=$1) original,(select count(*) from sales_receipts where visit_id=$1)::int receipts,(select count(*) from inventory_movements)::int movements",
        [visit],
      )
    ).rows[0];
    const first = await read();
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const a = readCustomerAccount(first.body, customer, 0);
    assert.equal(a.summary.balanceDue, 19971);
    assert.equal(a.summary.originalInvoiced, 32000);
    assert.equal(a.summary.actualCollected, 12029);
    assert.equal(a.entries.length, 30);
    assert.equal(a.next, 30);
    assert.equal(a.focusInvoice?.id, visit);
    const peekResponse = await fetch(
      `${base}/api/workspace/party-account?${new URLSearchParams({ entity: id(4), party: customer, kind: "customer", summary: "1" })}`,
      { headers },
    );
    assert.equal(peekResponse.status, 200);
    const peek = readCustomerAccount(await peekResponse.json(), customer, 0);
    assert.equal(peek.summary.balanceDue, 19971);
    assert.deepEqual(peek.entries, []);
    assert.equal(peek.next, null);
    const bResponse = await read(30),
      b = readCustomerAccount(bResponse.body, customer, 30);
    assert.equal(bResponse.status, 200);
    assert.equal(b.next, null);
    assert.equal(b.entries.length, 2);
    const combined = appendCustomerAccount(a, b),
      split = combined.entries.filter((e) => e.event_id === splitEvent);
    assert.equal(split.length, 2);
    assert.equal(split[0].collectionDocument?.amount, 12000);
    assert.equal(split[0].collectionDocument?.snapshot.methods.length, 2);
    assert.equal(
      customerAccountActivity(combined).filter(
        (e) => e.collectionDocument?.event_id === splitEvent,
      ).length,
      1,
    );
    assert.deepEqual(
      combined.entries.find((e) => e.kind === "invoice")?.invoiceSource,
      { quantity: 40, units: ["pcs"], saleType: "Wholesale" },
    );
    assert.equal(
      (await read(0, foreignVisit)).body.focusInvoice,
      null,
      "An explicit foreign source never leaks or becomes the account action",
    );
    assert.equal((await read(0, visit, false)).status, 401);
    assert.equal((await read(-1)).status, 400);
    assert.equal((await read(100001)).status, 400);
    const after = (
      await db.query(
        "select (select md5(document::text) from sales_visits where id=$1) original,(select count(*) from sales_receipts where visit_id=$1)::int receipts,(select count(*) from inventory_movements)::int movements",
        [visit],
      )
    ).rows[0];
    assert.deepEqual(after, before);
    const adjustment = randomUUID(),
      foreignAdjustment = randomUUID();
    for (const [adj, v, c, reference, quantity] of [
      [adjustment, visit, customer, "ADJ-ACCOUNT-" + adjustment, 20],
      [
        foreignAdjustment,
        foreignVisit,
        foreignCustomer,
        "ADJ-FOREIGN-" + foreignAdjustment,
        40,
      ],
    ] as const) {
      await db.query(
        "insert into sales_visit_events(id,visit_id,business_id,actor_id,kind,payload) values($1,$2,$3,$4,'amount_correction','{}')",
        [adj, v, id(2), id(1)],
      );
      await db.query(
        "insert into sales_amount_adjustments(id,business_id,business_group_id,company_entity_id,visit_id,source_revision,customer_id,amount,balance_reduction,reference,accounting_date,reason,settlement,snapshot,created_by) values($1,$2,$3,$4,$5,1,$6,100,100,$7,'2026-11-20','Fictional correction source','Balance adjustment',$8,$9)",
        [
          adj,
          id(2),
          id(3),
          id(4),
          v,
          c,
          reference,
          JSON.stringify({
            lines: [
              { lineId: originalLine, quantity, oldPrice: 800, newPrice: 795 },
            ],
          }),
          id(1),
        ],
      );
    }
    const corrected = await read(),
      accountWithCorrection = readCustomerAccount(corrected.body, customer, 0);
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    assert.equal(accountWithCorrection.amountCorrections?.length, 1);
    assert.deepEqual(
      accountWithCorrection.amountCorrections?.[0].correctionSource,
      {
        lines: [
          {
            lineId: originalLine,
            quantity: 20,
            unit: "pcs",
            name: "Original immutable kurta",
          },
        ],
      },
    );
    assert(
      !JSON.stringify(corrected.body).includes(foreignAdjustment),
      "Foreign correction source never enters authorized account",
    );
    const malformed = randomUUID();
    await db.query(
      "insert into sales_visit_events(id,visit_id,business_id,actor_id,kind,payload) values($1,$2,$3,$4,'amount_correction','{}')",
      [malformed, visit, id(2), id(1)],
    );
    await db.query(
      "insert into sales_amount_adjustments(id,business_id,business_group_id,company_entity_id,visit_id,source_revision,customer_id,amount,balance_reduction,reference,accounting_date,reason,settlement,snapshot,created_by) values($1,$2,$3,$4,$5,2,$6,1,1,$7,'2026-11-21','Fictional sparse old snapshot','Balance adjustment',$8,$9)",
      [
        malformed,
        id(2),
        id(3),
        id(4),
        visit,
        customer,
        "ADJ-SPARSE-" + malformed,
        JSON.stringify({ lines: [{ lineId: originalLine, quantity: 999999 }] }),
        id(1),
      ],
    );
    const sparse = await read(),
      sparseAccount = readCustomerAccount(sparse.body, customer, 0);
    assert.equal(sparse.status, 200, JSON.stringify(sparse.body));
    assert.equal(
      sparseAccount.amountCorrections?.find(
        (row) => row.source_id === malformed,
      )?.correctionSource,
      undefined,
      "Sparse/invalid retained quantity is never guessed",
    );
    const originalAfterRead = (
      await db.query(
        "select md5(document::text) original from sales_visits where id=$1",
        [visit],
      )
    ).rows[0];
    assert.equal(originalAfterRead.original, before.original);
    assert.equal(
      (await db.query("select count(*)::int count from inventory_movements"))
        .rows[0].count,
      before.movements,
    );
    console.log(
      "PASS actual HTTP/native-PG account: authorized32rawrows page30/2; full actual split RC on both pages renders once; immutable quantity/type; summary original32000/actual12029/due19971; unique outstanding identity; cross-customer focus denied, unauthenticated/cursor guards; no source/receipt/inventory writes from reads.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
