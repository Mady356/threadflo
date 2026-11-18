import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  retailPurchaseFixture,
  addRetailSalesFixture,
  id,
} from "./retail-test-fixture";
import {
  validateSalesOrder,
  orderQuantities,
  type SalesOrder,
} from "../lib/threadflo/sales-order";
async function main() {
  const db = await retailPurchaseFixture();
  try {
    await addRetailSalesFixture(db);
    await db.exec(
      await readFile("supabase/migrations/092_sales_order_demand.sql", "utf8"),
    );
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,$3,$4)",
      [id(80), id(2), "Customer snapshot", ""],
    );
    const draft: SalesOrder = {
      id: randomUUID(),
      entity: id(3),
      reference: "FORGED",
      revision: 0,
      status: "open",
      customer: { id: id(80), name: "Forged customer", phone: "Wrong" },
      neededBy: "2026-11-28",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Requested lehenga",
          code: "REF-LH12",
          colour: "Maroon",
          quantity: 2,
          unit: "pcs",
          estimatedRate: 8000,
          fulfilment: "Source",
          instructions: "Use the reference border",
          instructionVersion: 900,
          invoiced: 99,
          cancelled: 50,
        },
      ],
    };
    validateSalesOrder(draft);
    const command = async (
      order = draft,
      operation = randomUUID(),
      action = "save",
      actor = id(9),
    ) =>
      (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,$6,$7) r",
          [id(1), id(2), actor, order.entity, operation, action, order],
        )
      ).rows[0].r;
    const operation = randomUUID(),
      saved = await command(draft, operation);
    assert.equal(saved.order.revision, 1);
    assert.equal(saved.order.customer.name, "Customer snapshot");
    assert.equal(saved.order.customer.phone, "");
    assert.notEqual(saved.order.reference, "FORGED");
    assert.deepEqual(orderQuantities(saved.order), {
      ordered: 2,
      invoiced: 0,
      remaining: 2,
    });
    assert.equal(saved.order.lines[0].instructionVersion, 1);
    assert.deepEqual(await command(draft, operation), saved);
    await assert.rejects(
      command({ ...draft, neededBy: "2026-12-01" }, operation),
      /order_operation_changed/,
    );
    await assert.rejects(command(draft), /order_revision_changed/);
    const revised = structuredClone(saved.order);
    revised.lines[0].instructions = "Use the revised border";
    const second = await command(revised);
    assert.equal(second.order.lines[0].instructionVersion, 2);
    assert.deepEqual(
      await command(draft, operation),
      saved,
      "An earlier committed save replay must not rewrite the newer order",
    );
    await assert.rejects(
      command({ ...second.order, lines: [] }),
      /invalid_order_lines/,
    );
    const badProduct = structuredClone(second.order);
    badProduct.lines[0].productId = id(999);
    await assert.rejects(command(badProduct), /order_product_outside_business/);
    const fractional = structuredClone(second.order);
    fractional.lines[0].quantity = 1.5;
    assert.throws(() => validateSalesOrder(fractional), /whole/);
    await assert.rejects(command(fractional), /whole_order_pieces_required/);
    await db.query(`insert into user_profiles values($1,$2,'sales')`, [
      id(11),
      id(1),
    ]);
    await assert.rejects(
      command(second.order, randomUUID(), "save", id(11)),
      /order_scope_denied/,
    );
    await db.query(
      `insert into entity_access values($1,$2,'{"view":true,"sales_entry":true}')`,
      [id(11), id(3)],
    );
    const staffSaved = await command(
      second.order,
      randomUUID(),
      "save",
      id(11),
    );
    assert.equal(staffSaved.order.revision, 3);
    const cancelOperation = randomUUID(),
      cancelled = await command(staffSaved.order, cancelOperation, "cancel");
    assert.equal(cancelled.order.status, "cancelled");
    assert.equal(orderQuantities(cancelled.order).remaining, 0);
    assert.deepEqual(
      await command(staffSaved.order, cancelOperation, "cancel"),
      cancelled,
    );
    await assert.rejects(command(cancelled.order), /order_not_open/);
    const revisions = (
      await db.query<any>(
        "select document from sales_order_revisions order by revision",
      )
    ).rows;
    assert.equal(revisions.length, 4);
    assert.equal(
      revisions[0].document.lines[0].instructions,
      "Use the reference border",
    );
    assert.equal(
      revisions[1].document.lines[0].instructions,
      "Use the revised border",
    );
    for (const table of [
      "inventory_units",
      "inventory_movements",
      "sale_entries",
      "sales_receipts",
      "accounting_transactions",
    ])
      assert.equal(
        (await db.query(`select * from ${table}`)).rows.length,
        0,
        `Demand cannot write ${table}`,
      );
    console.log(
      "PASS real Sales Order SQL: authoritative customer snapshots, no phone requirement, exact replay, immutable historical revisions, instruction versioning, stale edit and role/entity fences, explicit cancellation, no stock/reservations/invoices/receipts/accounting side effects.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
