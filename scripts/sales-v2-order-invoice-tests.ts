import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  appendOrderInvoicePage,
  readOrderInvoicePage,
} from "../lib/threadflo/sales-order-invoices";

async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const order = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [
          id(1),
          id(2),
          id(9),
          id(3),
          randomUUID(),
          {
            id: randomUUID(),
            entity: id(3),
            revision: 0,
            customer: { id: id(200) },
            neededBy: "",
            lines: [
              {
                id: randomUUID(),
                kind: "ready",
                productId: id(6),
                name: "Fictional original item",
                code: "CK18",
                colour: "Navy",
                quantity: 42,
                unit: "pcs",
                estimatedRate: 100,
                fulfilment: "Ready",
                instructions: "",
              },
            ],
          },
        ],
      )
    ).rows[0].result.order;
    const read = async (offset = 0, actor = id(9), entity = id(3)) =>
      (
        await db.query<any>(
          "select sales_v2_order_invoice_page($1,$2,$3,$4,$5,$6) result",
          [id(1), id(2), entity, actor, order.id, offset],
        )
      ).rows[0].result;
    const empty = readOrderInvoicePage(await read(), order.id, id(3));
    assert.equal(empty.total, 0);
    assert.equal(empty.next, null);
    assert.deepEqual(empty.invoices, []);
    // Explicit original-source read fixtures only. Actual issuance and money
    // commands are separately exercised in fulfilment/API suites.
    let firstVisit = "";
    for (let n = 0; n < 42; n++) {
      const visit = randomUUID(),
        sale = randomUUID(),
        event = randomUUID(),
        line = randomUUID();
      if (!n) firstVisit = visit;
      await db.query(
        "insert into sale_entries(id,business_group_id,company_entity_id,customer_id,invoice_number,total,status) values($1,$2,$3,$4,$5,150,'confirmed')",
        [sale, id(2), id(3), id(200), `SI-FIC-${n}`],
      );
      await db.query(
        "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,sale_id,total,paid,created_at) values($1,$2,$3,$4,$5,$6,$7,'{}','confirmed',$8,150,50,$9)",
        [
          visit,
          id(1),
          id(2),
          id(3),
          id(5),
          id(200),
          id(9),
          sale,
          new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(),
        ],
      );
      await db.query(
        "insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id) values($1,$2,$3,'confirm','{}',$4)",
        [event, visit, id(1), id(9)],
      );
      await db.query(
        "insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total,handed,returned) values($1,$2,$3,'{}',1,100,$4,$5)",
        [line, visit, id(6), n === 0 ? 1 : 0, n === 0 ? 1 : 0],
      );
      await db.query(
        "insert into sales_order_invoice_allocations(invoice_line_id,event_id,business_id,company_entity_id,order_id,line_id,order_revision,visit_id,quantity,source_snapshot,actual_snapshot) values($1,$2,$3,$4,$5,$6,1,$7,1,$8,'{}')",
        [
          line,
          event,
          id(1),
          id(3),
          order.id,
          order.lines[0].id,
          visit,
          order.lines[0],
        ],
      );
      await db.query(
        "insert into sales_receipts(visit_id,event_id,amount,mode) values($1,$2,40,'UPI'),($1,$2,10,'Return credit')",
        [visit, event],
      );
    }
    await db.query("update sales_orders set document=jsonb_set(document,'{lines,0,invoiced}','42'::jsonb) where id=$1",[order.id]);
    const before = (
      await db.query<any>(
        "select (select count(*) from sales_visit_events)::int events,(select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money",
      )
    ).rows[0];
    const first = readOrderInvoicePage(await read(), order.id, id(3));
    assert.equal(first.total, 4200);
    assert.equal(first.quantity, 42);
    assert.equal(first.handed, 1);
    assert.equal(first.returned, 1);
    assert.equal(first.invoices.length, 40);
    assert.equal(first.next, 40);
    assert.equal(first.containsUnrelatedItems, true);
    assert.equal(first.invoices[0].invoiceTotal, 150);
    assert.equal(first.invoices[0].amount, 100);
    assert.equal(first.invoices[0].invoiceCredit, 10);
    assert.deepEqual(first.invoices[0].methods, [
      { method: "UPI", amount: 40 },
    ]);
    const second = readOrderInvoicePage(await read(40), order.id, id(3), 40),
      joined = appendOrderInvoicePage(first, second);
    assert.equal(second.invoices.length, 2);
    assert.equal(second.total, 4200);
    assert.equal(second.next, null);
    assert.equal(joined.invoices.length, 42);
    assert.equal(new Set(joined.invoices.map((r) => r.id)).size, 42);
    await db.query("update sales_visits set revision=revision+1 where id=$1", [
      firstVisit,
    ]);
    assert.throws(
      () =>
        appendOrderInvoicePage(
          first,
          readOrderInvoicePage(
            { ...second, snapshot: "f".repeat(32) },
            order.id,
            id(3),
            40,
          ),
        ),
      /changed while loading/,
    );
    assert.notEqual(
      (await read()).snapshot,
      first.snapshot,
      "Source revision invalidates a pagination snapshot",
    );
    for (const bad of [
      null,
      {},
      { ...first, handed: 43 },
      { ...first, returned: 2 },
      { ...first, next: 80 },
      { ...first, invoices: [null] },
      { ...first, invoices: [{ ...first.invoices[0], quantity: 0 }] },
      {
        ...first,
        invoices: [
          {
            ...first.invoices[0],
            methods: [{ method: "Advance applied", amount: 1 }],
          },
        ],
      },
      { ...first, invoices: [first.invoices[0], first.invoices[0]] },
    ])
      assert.throws(
        () => readOrderInvoicePage(bad, order.id, id(3)),
        /could not be verified/,
      );
    await assert.rejects(read(-1), /invalid_invoice_offset/);
    await assert.rejects(read(100001), /invalid_invoice_offset/);
    await assert.rejects(read(0, randomUUID()), /denied|scope|permission/);
    await assert.rejects(
      read(0, id(9), randomUUID()),
      /denied|scope|permission/,
    );
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'sales_v2_order_invoice_page(uuid,uuid,uuid,uuid,uuid,integer)','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.equal(
      (
        await db.query<any>(
          "select prosecdef from pg_proc where oid='sales_v2_order_invoice_page(uuid,uuid,uuid,uuid,uuid,integer)'::regprocedure",
        )
      ).rows[0].prosecdef,
      false,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from sales_visit_events)::int events,(select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money",
        )
      ).rows[0],
      before,
    );
    console.log(
      "PASS original invoice-page read: empty/42 sources/40+2 bounded pagination, SO portions vs full extra-item invoices, actual payment/credit separation, returned-after-handover source, concurrent revision snapshot rejection, malformed/default-deny/scope/INVOKER/no-write checks. Seeded history is an explicit read fixture, not an issuance workflow proof.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
