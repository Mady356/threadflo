/** Fictional loopback records only. Real HTTP commands/reads and native SQL;
 * no hosted Supabase, inference, export or browser HTTP fixtures. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import { readStoreCreditHistory } from "../lib/threadflo/sales-store-credit";
import type { SalesVisit } from "../lib/threadflo/sales-visit";

const connection = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  database = new URL(connection),
  token = process.env.THREADFLO_SALES_TEST_TOKEN,
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201";
assert(
  ["127.0.0.1", "localhost"].includes(database.hostname) &&
    database.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(database.pathname),
);
assert(token && ["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    const customer = randomUUID();
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Fictional SC API customer','')",
      [customer, id(3)],
    );
    const profile = (
      await db.query(
        "select profile from item_tax_profiles where item_master_id=$1 and business_group_id=$2 order by created_at desc limit 1",
        [id(7), id(3)],
      )
    ).rows[0].profile;
    const headers = {
      "content-type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    async function http(path: string, body?: unknown) {
      const response = await fetch(base + path, {
        headers,
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    }
    async function draft(
      quantity: number,
      price: number,
      received: number,
      credits: NonNullable<SalesVisit["credits"]> = [],
    ) {
      const stock = randomUUID(),
        visit = randomUUID(),
        line = randomUUID(),
        now = new Date().toISOString();
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,selling_price,metadata) values($1,$2,$3,$4,$5,'in_stock',$6,'{}')",
        [stock, id(7), quantity, id(4), id(5), price],
      );
      return {
        id: visit,
        revision: 0,
        status: "active",
        createdAt: now,
        updatedAt: now,
        operator: id(1),
        document: {
          id: visit,
          form: "si",
          h: {
            date: accountingToday(),
            acc_date: accountingToday(),
            company_entity_id: id(4),
            godown: id(5),
            seller_gstin: "27AAACF1234A1Z3",
            tax_inclusive: true,
            supply_mode: "pickup",
            sale_type: "Retail",
            party: customer,
            customer_name: "Fictional SC API customer",
            customer_context: "staff",
            retail_workflow_version: 1,
            gst_reviewed: true,
          },
          lines: [
            {
              id: line,
              pid: id(7),
              name: "Actual SC API kurta",
              code: "SC-API-CODE",
              qty: quantity,
              unit: "pcs",
              rate: price,
              stockId: stock,
              priceKnown: true,
              tax_profile: JSON.stringify(profile),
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
        payments: received
          ? [{ id: randomUUID(), mode: "UPI", amount: received }]
          : [],
        credits,
        noPurchaseReason: "",
      } as SalesVisit;
    }
    async function confirm(visit: SalesVisit, event = randomUUID()) {
      const request = {
        id: visit.id,
        revision: 0,
        eventId: event,
        action: "confirm",
        document: visit,
        payload: {},
      };
      const result = await http("/api/sales/visits", request);
      assert.equal(result.status, 200, JSON.stringify(result));
      return { request, record: result.body };
    }
    const original = await draft(2, 1050, 2100),
      issued = await confirm(original),
      operation = randomUUID();
    const before = (
      await db.query(
        "select document,total,sale_id from sales_visits where id=$1",
        [original.id],
      )
    ).rows[0];
    const request = {
      id: original.id,
      revision: issued.record.revision,
      eventId: operation,
      action: "return",
      payload: {
        outcome: "Store credit",
        location: id(5),
        accountingDate: accountingToday(),
        lines: [
          {
            id: original.document.lines[0].id,
            quantity: 1,
            condition: "Damaged",
            disposition: "Hold for check",
            checked: false,
          },
        ],
      },
    };
    const returned = await http("/api/sales/visits", request);
    assert.equal(returned.status, 200, JSON.stringify(returned));
    assert.equal((await http("/api/sales/visits", request)).status, 200);
    const sourcePath = `/api/sales/credit-history?entity=${id(4)}&customer=${customer}`;
    const first = await http(sourcePath);
    assert.equal(first.status, 200, JSON.stringify(first));
    const history = readStoreCreditHistory(first.body, {
      entity: id(4),
      customer,
    });
    assert.equal(history.documents.length, 1);
    assert.equal(history.available, 1050);
    const sc = history.documents[0];
    assert.match(sc.reference, /^SC\/\d{4}\/\d{6}$/);
    assert.match(sc.snapshot.returnReference!, /^SR\/\d{4}\/\d{6}$/);
    assert.equal(sc.remaining, 1050);
    assert.equal(sc.event_id, operation);
    assert.equal(sc.snapshot.lines[0].name, "Actual SC API kurta");
    const creditPage = await http(
      `/api/sales/credits?entity=${id(4)}&customer=${customer}`,
    );
    assert.equal(creditPage.status, 200, JSON.stringify(creditPage));
    assert.equal(creditPage.body.credits.length, 1);
    const grant = creditPage.body.credits[0];
    assert.equal(grant.documentReference, sc.reference);
    assert.equal(grant.returnReference, sc.snapshot.returnReference);
    const next = await draft(1, 1950, 900, [
      { id: grant.id, kind: "return", amount: 1050 },
    ]);
    const paid = await confirm(next);
    assert.equal(paid.record.collections.length, 1);
    assert.equal(paid.record.collections[0].snapshot.origin, "invoice_issue");
    assert.equal(
      paid.record.collections[0].amount,
      900,
      "Original credit allocation is not new money on the checkout receipt",
    );
    assert.equal(paid.record.collections[0].due_before, 900);
    assert.equal(paid.record.collections[0].due_after, 0);
    assert.deepEqual(paid.record.collections[0].snapshot.methods, [
      { mode: "UPI", amount: 900, reference: "" },
    ]);
    assert.equal((await http("/api/sales/visits", paid.request)).status, 200);
    const spent = await http(sourcePath);
    assert.equal(spent.status, 200, JSON.stringify(spent));
    const account = readStoreCreditHistory(spent.body, {
      entity: id(4),
      customer,
    });
    assert.equal(account.available, 0);
    assert.equal(account.documents[0].remaining, 0);
    assert.equal(account.allocations.length, 1);
    assert.equal(account.allocations[0].amount, 1050);
    assert.equal(account.allocations[0].grant_id, grant.id);
    assert.equal(account.allocations[0].reference, sc.reference);
    assert.equal(account.allocations[0].target_visit_id, next.id);
    assert.equal(
      account.allocations[0].target_invoice,
      paid.record.invoice_number,
    );
    assert.equal(account.allocations[0].items[0].name, "Actual SC API kurta");
    assert.deepEqual(
      (
        await db.query(
          "select document,total,sale_id from sales_visits where id=$1",
          [original.id],
        )
      ).rows[0],
      before,
    );
    const money = (
      await db.query(
        "select mode,sum(amount)::numeric amount from sales_receipts where visit_id=$1 group by mode",
        [next.id],
      )
    ).rows;
    assert.equal(Number(money.find((r) => r.mode === "UPI").amount), 900);
    assert.equal(
      Number(money.find((r) => r.mode === "Return credit").amount),
      1050,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select count(*) n from sales_store_credit_documents where event_id=$1",
            [operation],
          )
        ).rows[0].n,
      ),
      1,
    );
    const counters = async () =>
      (
        await db.query(
          "select (select count(*) from inventory_movements) stock,(select count(*) from sales_receipts) money,(select count(*) from sales_visit_events) events",
        )
      ).rows[0];
    const prior = await counters();
    assert.equal((await http(sourcePath + "&offset=-1")).status, 400);
    assert.equal(
      (await http(sourcePath.replace(id(4), randomUUID()))).status,
      403,
    );
    assert.equal(
      (await http(sourcePath + "&visit=" + randomUUID())).status,
      404,
    );
    assert.equal((await http(sourcePath + "&offset=30")).status, 200);
    const target = await http(sourcePath + "&visit=" + next.id);
    assert.equal(target.status, 200, JSON.stringify(target));
    assert.equal(target.body.documents.length, 0);
    assert.equal(target.body.allocations.length, 1);
    assert.deepEqual(
      await counters(),
      prior,
      "All history reads change no inventory, cash or documents",
    );
    const competing = await draft(1, 1950, 900, [
      { id: grant.id, kind: "return", amount: 1050 },
    ]);
    const conflict = await http("/api/sales/visits", {
      id: competing.id,
      revision: 0,
      eventId: randomUUID(),
      action: "confirm",
      document: competing,
      payload: {},
    });
    assert.equal(conflict.status, 409, JSON.stringify(conflict));
    assert.deepEqual(
      await counters(),
      prior,
      "Spent-credit rejection issues no invoice, stock movement or receipt",
    );
    const split = await draft(1, 3200, 0);
    split.payments = [
      { id: randomUUID(), amount: 1200, mode: "Cash" },
      {
        id: randomUUID(),
        amount: 2000,
        mode: "Bank transfer",
        reference: "Actual split reference",
      },
    ];
    const splitIssued = await confirm(split);
    const rc = splitIssued.record.collections[0];
    assert.equal(splitIssued.record.collections.length, 1);
    assert.equal(rc.amount, 3200);
    assert.equal(rc.snapshot.origin, "invoice_issue");
    assert.deepEqual(rc.snapshot.methods, [
      {
        mode: "Bank transfer",
        amount: 2000,
        reference: "Actual split reference",
      },
      { mode: "Cash", amount: 1200, reference: "" },
    ]);
    assert.equal(
      (await http("/api/sales/visits", splitIssued.request)).status,
      200,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select count(*) n from sales_collection_documents where event_id=$1",
            [splitIssued.request.eventId],
          )
        ).rows[0].n,
      ),
      1,
    );
    console.log(
      "PASS actual HTTP SC history: source return/QC hold -> one real SC -> actual1050 credit+900UPI on targetSI -> zero available; exact replay/real SR+SC+SI links, strict source DTO, spent-credit conflict, scopes and read-only history.",
    );
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
