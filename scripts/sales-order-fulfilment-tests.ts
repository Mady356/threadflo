import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  retailPurchaseFixture,
  addRetailSalesFixture,
  id,
} from "./retail-test-fixture";
import {
  visitTotals,
  paymentAllocation,
  type SalesVisit,
} from "../lib/threadflo/sales-visit";
import type { SalesOrder } from "../lib/threadflo/sales-order";
import { hashPayload } from "../lib/server/operational/authz";
import {
  orderInvoiceLines,
  orderQuantityLabel,
  orderUnitFamily,
  retainedOrderRequestMatches,
} from "../lib/threadflo/sales-order-fulfilment";
async function main() {
  const db = await retailPurchaseFixture();
  try {
    await addRetailSalesFixture(db);
    await db.exec(
      await readFile("supabase/migrations/092_sales_order_demand.sql", "utf8"),
    );
    await db.exec(
      await readFile(
        "supabase/migrations/20261119083811_sales_order_actual_items.sql",
        "utf8",
      ),
    );
    await db.query("insert into customers values($1,$2,'Order customer','')", [
      id(80),
      id(2),
    ]);
    const stock = randomUUID();
    await db.query(
      'insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,metadata) values($1,$2,$3,$4,3,\'in_stock\',\'{"unit":"pcs","purchaseId":"retained-receipt-reference"}\')',
      [stock, id(6), id(3), id(5)],
    );
    const draft: SalesOrder = {
      id: randomUUID(),
      entity: id(3),
      reference: "",
      revision: 0,
      status: "open",
      customer: { id: id(80), name: "ignored", phone: "" },
      neededBy: "2026-11-28",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Requested lehenga",
          code: "REF-LH12",
          colour: "Maroon",
          quantity: 3,
          unit: "pcs",
          estimatedRate: 100,
          fulfilment: "Source",
          instructions: "Altered neckline",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const save = async (d: SalesOrder, op = randomUUID(), action = "save") =>
      (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,$6,$7) r",
          [id(1), id(2), id(9), id(3), op, action, d],
        )
      ).rows[0].r.order;
    let order: SalesOrder = await save(draft);
    const match = async (
      request: Record<string, unknown>,
      revision = order.revision,
      operation = randomUUID(),
      actor = id(9),
    ) =>
      (
        await db.query<any>(
          "select sales_order_match_command($1,$2,$3,$4,$5,$6,$7,$8) r",
          [id(1), id(2), actor, id(3), operation, order.id, revision, request],
        )
      ).rows[0].r;
    const state = async () =>
      (
        await db.query<any>(
          "select sales_order_fulfilment_state($1,$2,$3,$4,$5) r",
          [id(1), id(2), id(9), id(3), order.id],
        )
      ).rows[0].r;
    const before = (await db.query("select * from inventory_units")).rows;
    const operation = randomUUID(),
      request = {
        action: "match",
        lineId: order.lines[0].id,
        stockId: stock,
        quantity: 3,
      };
    const matched = await match(request, order.revision, operation);
    assert.deepEqual(
      await match(request, order.revision, operation),
      matched,
      "Matching retry is the original result.",
    );
    order = matched.order;
    assert.equal(order.lines[0].code, "REF-LH12");
    assert.deepEqual(
      (await db.query("select * from inventory_units")).rows,
      before,
      "Matching cannot reserve, receive or move stock.",
    );
    let status = await state();
    assert.equal(status.matches[0].snapshot.reference.code, "REF-LH12");
    assert.equal(status.matches[0].snapshot.actual.code, "OLD-CODE");
    assert.equal(status.matches[0].available, 3);
    assert.equal(orderUnitFamily("mtr"), orderUnitFamily("m"));
    assert.notEqual(orderUnitFamily("m"), orderUnitFamily("pcs"));
    assert.equal(
      orderQuantityLabel([
        { quantity: 2, unit: "pcs" },
        { quantity: 3, unit: "pc" },
      ]),
      "5 pieces",
    );
    assert.equal(
      orderQuantityLabel([
        { quantity: 2, unit: "pcs" },
        { quantity: 1.25, unit: "mtr" },
      ]),
      "2 pieces + 1.25 m",
    );
    assert.equal(
      retainedOrderRequestMatches(
        {
          path: "/api/sales/orders/matches",
          body: {
            entity: order.entity,
            order: order.id,
            revision: order.revision,
            operation,
            request,
          },
        },
        order.entity,
        order.id,
      ),
      true,
    );
    assert.equal(
      retainedOrderRequestMatches(
        {
          path: "/api/sales/orders/matches",
          body: {
            entity: id(999),
            order: order.id,
            revision: order.revision,
            operation,
            request,
          },
        },
        order.entity,
        order.id,
      ),
      false,
    );
    await assert.rejects(match({ ...request, quantity: 1 }), /exceeds_demand/);
    await assert.rejects(match(request, 1), /revision_changed/);
    await assert.rejects(
      match(request, order.revision, randomUUID(), id(999)),
      /scope_denied/,
    );
    const make = (qty: number): SalesVisit => {
      const vid = randomUUID();
      return {
        id: vid,
        revision: 0,
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        operator: "Test",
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
        payments: [{ id: randomUUID(), mode: "Cash", amount: 100 * qty }],
        noPurchaseReason: "",
        document: {
          id: vid,
          form: "si",
          h: {
            company_entity_id: id(3),
            godown: id(5),
            party: id(80),
            date: "2026-11-19",
            tax_inclusive: true,
            retail_workflow_version: 1,
            sourceOrderId: order.id,
            sourceOrderRevision: order.revision,
          },
          lines: [
            {
              id: randomUUID(),
              pid: id(6),
              name: "Actual supplied article",
              code: "OLD-CODE",
              qty,
              unit: "pcs",
              rate: 100,
              gst: 0,
              stockId: stock,
              handover: "Take now",
              orderMatchId: operation,
              sourceOrderLineId: order.lines[0].id,
            },
          ],
          conf: {},
          history: [],
        },
      };
    };
    const command = async (v: SalesVisit, event = randomUUID()) => {
      const totals = visitTotals(v);
      return (
        await db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) r",
          [
            id(1),
            id(2),
            id(9),
            v.id,
            0,
            event,
            "confirm",
            v,
            {
              requestHash: hashPayload(v),
              payments: paymentAllocation(v.payments, totals.net).allocations,
              allowCredit: false,
            },
            {
              ...totals,
              lines: totals.lines.map((l) => ({
                ...l,
                settledAmount: l.amount,
              })),
            },
          ],
        )
      ).rows[0].r;
    };
    await assert.rejects(command(make(0.5)), /whole_order_pieces_required/);
    await assert.rejects(
      command(make(0.0001)),
      /invalid_order_invoice_quantity/,
    );
    const first = make(1),
      event = randomUUID(),
      issued = await command(first, event);
    assert.equal(issued.status, "confirmed");
    await assert.rejects(
      db.query(
        "update sales_visits set document=document #- '{document,h,sourceOrderId}' where id=$1",
        [first.id],
      ),
      /order_invoice_source_changed/,
    );
    assert.deepEqual(await command(first, event), issued);
    order = (
      await db.query<any>("select document from sales_orders where id=$1", [
        order.id,
      ])
    ).rows[0].document;
    assert.equal(order.lines[0].invoiced, 1);
    assert.equal(order.status, "open");
    assert.equal(order.lines[0].code, "REF-LH12");
    const rewritten = structuredClone(order);
    rewritten.lines[0].code = "OVERWRITTEN";
    await assert.rejects(save(rewritten), /invoiced_order_reference_locked/);
    status = await state();
    assert.equal(status.invoices.length, 1);
    assert.equal(status.invoices[0].items[0].code, "OLD-CODE");
    assert.equal(status.invoices[0].items[0].name, "Requested lehenga");
    assert.equal(status.invoices[0].items[0].quantity, 1);
    assert.equal(status.matches[0].available, 2);
    await assert.rejects(
      match({ action: "remove", matchId: operation }),
      /invoiced_order_match_locked/,
    );
    const forged = make(1);
    forged.document.lines[0].pid = id(999);
    await assert.rejects(command(forged), /match_changed/);
    const tooMany = make(3);
    await assert.rejects(command(tooMany), /exceeds_match/);
    const stale = make(1);
    stale.document.h.sourceOrderRevision = 1;
    await assert.rejects(command(stale), /revision_changed/);
    await db.query("update inventory_units set status='damaged' where id=$1", [
      stock,
    ]);
    assert.equal((await state()).matches[0].available, 0);
    const countsBefore = (await db.query("select count(*) n from sale_entries"))
      .rows;
    await assert.rejects(command(make(1)), /selected_piece_unavailable/);
    assert.deepEqual(
      (await db.query("select count(*) n from sale_entries")).rows,
      countsBefore,
      "Failed stock validation rolls invoice and order back.",
    );
    assert.equal(
      (
        await db.query<any>("select document from sales_orders where id=$1", [
          order.id,
        ])
      ).rows[0].document.lines[0].invoiced,
      1,
    );
    await db.query("update inventory_units set status='in_stock' where id=$1", [
      stock,
    ]);
    const final = make(2),
      finalEvent = randomUUID();
    await command(final, finalEvent);
    order = (
      await db.query<any>("select document from sales_orders where id=$1", [
        order.id,
      ])
    ).rows[0].document;
    assert.equal(order.status, "completed");
    assert.equal(order.lines[0].invoiced, 3);
    assert.equal(
      (await db.query("select * from sales_order_invoice_links")).rows.length,
      2,
    );
    assert.equal(
      (await db.query("select * from sales_order_invoice_lines")).rows.length,
      2,
    );
    assert.deepEqual(
      await command(first, event),
      issued,
      "An earlier original replay still succeeds after final fulfilment.",
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select quantity from inventory_units where id=$1",
            [stock],
          )
        ).rows[0].quantity,
      ),
      0,
    );
    await assert.rejects(command(make(1)), /not_open/);
    await assert.rejects(save({ ...order, status: "open" }), /not_open/);
    assert.throws(
      () => orderInvoiceLines(order, status, [], new Map()),
      /Select available/,
    );
    const grants = (
      await db.query<any>(
        "select has_function_privilege('anon','public.sales_order_match_command(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb)','execute') allowed",
      )
    ).rows[0];
    assert.equal(grants.allowed, false);
    console.log(
      "PASS actual SQL Sales Order fulfilment: reference vs actual code preserved, explicit matching has no stock effects, exact retry, original-unit/scope/CAS guards, partial/final invoice atomicity, failed stock rollback, immutable source snapshots and replay after completion.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
