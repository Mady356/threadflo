import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import type { TaxProfile } from "../lib/tax/classification";
import { quantityUnit, sameQuantityUnit } from "../lib/threadflo/quantity-unit";
import { validateSalesOrderLine } from "../lib/threadflo/sales-order";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const profile: TaxProfile = {
      id: randomUUID(),
      effectiveFrom: "2017-07-01",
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
      reference: "Local fixture",
      evidence: "Fictional only",
    };
    const master = (
      await db.query<any>(
        "select coalesce(item_master_id,id) id from products where id=$1",
        [id(6)],
      )
    ).rows[0].id;
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(2),
      master,
      profile,
    ]);
    const read = async (order: string) =>
      (
        await db.query<any>(
          "select sales_v2_order_fulfilment($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), order],
        )
      ).rows[0].result;
    async function setup(
      quantity: number,
      lotQuantity = quantity,
      extra = {},
      unit = "pcs",
    ) {
      let order = (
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
                  name: "Fictional original lot",
                  code: "CK18",
                  colour: "Navy",
                  quantity,
                  unit,
                  estimatedRate: 1050,
                  fulfilment: "Ready",
                  instructions: "",
                },
              ],
            },
          ],
        )
      ).rows[0].result.order;
      await db.query(
        "update sales_orders set created_at='2026-11-01' where id=$1",
        [order.id],
      );
      const stock = randomUUID(),
        barcode = `FIC-LOT-${stock.slice(0, 8)}`,
        metadata = {
          unit,
          pieceColour: "Navy",
          originalReceipt: "LOCAL-FICTIONAL",
          ...extra,
        };
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,cost_price,metadata) values($1,$2,$3,$4,$5,'in_stock',$6,1050,600,$7)",
        [stock, id(6), lotQuantity, id(3), id(5), barcode, metadata],
      );
      async function command(request: any, operation = randomUUID()) {
        const state = await read(order.id);
        order = state.order;
        return (
          await db.query<any>(
            "select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7) result",
            [
              id(1),
              id(2),
              id(3),
              id(9),
              order.id,
              operation,
              {
                orderRevision: order.revision,
                revision: state.revision,
                ...request,
              },
            ],
          )
        ).rows[0].result;
      }
      return {
        get order() {
          return order;
        },
        stock,
        barcode,
        metadata,
        command,
        choice: {
          stockId: stock,
          lineId: order.lines[0].id,
          quantity,
          barcode,
          revision: 0,
        },
      };
    }
    async function invoice(
      source: Awaited<ReturnType<typeof setup>>,
      stock: string,
      quantity: number,
      event = randomUUID(),
    ) {
      const current = await read(source.order.id),
        document: VoucherDocument = {
          id: randomUUID(),
          form: "si",
          h: {
            date: "2026-11-10",
            seller_gstin: "27AAACF1234A1Z3",
            tax_inclusive: true,
            supply_mode: "pickup",
            company_entity_id: id(3),
            godown: id(5),
            party: id(200),
          },
          conf: {},
          history: [],
          lines: [
            {
              id: randomUUID(),
              pid: id(6),
              name: "Actual original lot",
              code: "CK18",
              qty: quantity,
              unit: "pcs",
              rate: 1050,
              stockId: stock,
              stockBarcode: source.barcode,
              stockRevision: 0,
              pieceColour: "Navy",
              requestedColour: "Navy",
              tax_profile: JSON.stringify(profile),
              handover: "Collect later",
              sourceSalesOrderId: current.order.id,
              sourceSalesOrderLineId: current.order.lines[0].id,
              sourceSalesOrderRevision: current.order.revision,
            },
          ],
        };
      document.taxSnapshot = saleTax(document).snapshot!;
      assert(document.taxSnapshot);
      const totals = voucherTotalsFromTax(document, document.taxSnapshot),
        visit = { id: document.id, status: "active", revision: 0, document },
        payload = {
          requestHash: event,
          payments: [{ id: event, amount: totals.net, mode: "UPI" }],
        },
        financial = {
          ...totals,
          lines: totals.lines.map((l, i) => ({
            ...l,
            settledAmount: l.amount + (i === 0 ? totals.round : 0),
          })),
        };
      const args = [
        id(1),
        id(2),
        id(9),
        visit.id,
        event,
        visit,
        payload,
        financial,
      ];
      const run = async () =>
        (
          await db.query<any>(
            "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true) result",
            args,
          )
        ).rows[0].result;
      return { run, result: await run(), visit };
    }
    const a = await setup(5);
    await a.command({ action: "reserve", pieces: [a.choice] });
    await a.command({ action: "preference", preference: "partial" });
    const first = await invoice(a, a.stock, 2),
      after = await read(a.order.id);
    assert.equal(after.reservations.length, 1);
    assert.equal(Number(after.reservations[0].quantity), 3);
    assert.equal(after.order.lines[0].invoiced, 2);
    assert.equal(after.pieces.filter((p: any) => p.id === a.stock).length, 1);
    assert.equal(
      after.pieces
        .filter((p: any) => p.allocated_line === a.order.lines[0].id)
        .reduce((n: number, p: any) => n + Number(p.quantity), 0),
      3,
      "SI custody copies do not re-enter the order's stock pool",
    );
    const reserved = (
      await db.query<any>(
        "select quantity,invoiced_quantity,status,source_snapshot from sales_order_reservations where order_id=$1",
        [a.order.id],
      )
    ).rows[0];
    assert.equal(Number(reserved.quantity), 5);
    assert.equal(Number(reserved.invoiced_quantity), 2);
    assert.equal(reserved.status, "held");
    assert.equal(reserved.source_snapshot.quantity, 5);
    assert.deepEqual(
      await first.run(),
      first.result,
      "Same invoice event does not consume the remaining reservation twice",
    );
    const sourceStock = (
      await db.query<any>(
        "select quantity,status,metadata from inventory_units where id=$1",
        [a.stock],
      )
    ).rows[0];
    assert.equal(Number(sourceStock.quantity), 3);
    assert.equal(sourceStock.status, "reserved");
    await a.command({
      action: "preference",
      preference: "partial",
      releaseHeld: true,
    });
    const released = (
      await db.query<any>(
        "select quantity,status,metadata from inventory_units where id=$1",
        [a.stock],
      )
    ).rows[0];
    assert.equal(Number(released.quantity), 3);
    assert.equal(released.status, "in_stock");
    assert.deepEqual(released.metadata, a.metadata);
    assert.equal(
      (
        await db.query<any>(
          "select sum(quantity)::float8 q from inventory_units where metadata->>'salesVisit'=$1 and status='reserved'",
          [first.visit.id],
        )
      ).rows[0].q,
      2,
      "Releasing the remainder never releases SI custody stock",
    );

    const b = await setup(3, 20),
      operation = randomUUID(),
      request = {
        action: "reserve",
        pieces: [b.choice],
        orderRevision: b.order.revision,
        revision: 0,
      };
    const split = await b.command(request, operation),
      child = split.reservations[0].stock_id;
    assert.notEqual(child, b.stock);
    assert.equal(Number(split.reservations[0].quantity), 3);
    assert.deepEqual(
      await b.command(request, operation),
      split,
      "Split reservation replay uses the same original request and child identity",
    );
    const parent = (
        await db.query<any>(
          "select quantity,status,metadata,cost_price,selling_price from inventory_units where id=$1",
          [b.stock],
        )
      ).rows[0],
      held = (
        await db.query<any>(
          "select quantity,status,metadata,cost_price,selling_price,barcode from inventory_units where id=$1",
          [child],
        )
      ).rows[0];
    assert.equal(Number(parent.quantity), 17);
    assert.equal(parent.status, "in_stock");
    assert.deepEqual(parent.metadata, b.metadata);
    assert.equal(Number(held.quantity), 3);
    assert.equal(held.status, "reserved");
    assert.equal(held.barcode, b.barcode);
    assert.equal(held.metadata.lotSourceStockId, b.stock);
    assert.equal(held.metadata.physicalIdentityVersion, undefined);
    assert.equal(Number(held.cost_price), 600);
    assert.equal(Number(held.selling_price), 1050);
    await b.command({ action: "preference", preference: "partial" });
    const bFirst = await invoice(b, child, 1),
      bState = await read(b.order.id);
    assert.equal(Number(bState.reservations[0].quantity), 2);
    await assert.rejects(
      invoice(b, b.stock, 1),
      /invoice_would_leave_excess_reservations/,
      "Never leave more held stock than the original demand still due",
    );
    const cancel = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'cancel',$6) result",
        [id(1), id(2), id(9), id(3), randomUUID(), bState.order],
      )
    ).rows[0].result;
    assert.equal(cancel.order.lines[0].cancelled, 2);
    assert.equal(cancel.order.lines[0].invoiced, 1);
    assert.equal(
      (
        await db.query<any>(
          "select quantity::float8 quantity from inventory_units where id=$1",
          [child],
        )
      ).rows[0].quantity,
      2,
    );
    assert.equal(
      (
        await db.query<any>("select status from inventory_units where id=$1", [
          child,
        ])
      ).rows[0].status,
      "in_stock",
    );
    assert.equal(
      (
        await db.query<any>(
          "select sum(quantity)::float8 q from inventory_units where metadata->>'salesVisit'=$1 and status='reserved'",
          [bFirst.visit.id],
        )
      ).rows[0].q,
      1,
    );
    assert.equal(
      (
        await db.query<any>(
          "select sum(quantity)::float8 q from inventory_units where id=$1::uuid or metadata->>'lotSourceStockId'=$1::text or metadata->>'salesVisit'=$2",
          [b.stock, bFirst.visit.id],
        )
      ).rows[0].q,
      20,
      "Aggregate quantity is conserved across parent, held remainder and invoice custody",
    );

    const c = await setup(3);
    await c.command({ action: "reserve", pieces: [c.choice] });
    await c.command({ action: "preference", preference: "partial" });
    await invoice(c, c.stock, 1);
    await invoice(c, c.stock, 2);
    const finished = await read(c.order.id);
    assert.equal(finished.reservations.length, 0);
    assert.equal(finished.order.lines[0].invoiced, 3);
    assert.equal(
      (
        await db.query<any>(
          "select invoiced_quantity::float8 invoiced_quantity from sales_order_reservations where order_id=$1",
          [c.order.id],
        )
      ).rows[0].invoiced_quantity,
      3,
    );

    for (const unit of ["PC", "pieces", "metres", "KGS", "litres", "sets", ""])
      assert.equal(
        (await db.query<any>("select sales_v2_quantity_unit($1) unit", [unit]))
          .rows[0].unit,
        quantityUnit(unit),
      );
    assert.equal(sameQuantityUnit(null, "pcs"), false);
    assert.equal(sameQuantityUnit("sets", "pcs"), false);
    assert.equal(sameQuantityUnit("kg", "g"), false);
    const alias = await setup(1, 1, { unit: "PCS" }, "pieces");
    await alias.command({ action: "reserve", pieces: [alias.choice] });
    await alias.command({ action: "preference", preference: "partial" });
    await invoice(alias, alias.stock, 1);
    const metres = await setup(2.5, 20, { unit: "metres" }, "m");
    const metreHold = await metres.command({
      action: "reserve",
      pieces: [metres.choice],
    });
    assert.equal(metreHold.reservations[0].quantity, 2.5);
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select quantity from inventory_units where id=$1",
            [metres.stock],
          )
        ).rows[0].quantity,
      ),
      17.5,
    );
    for (const unit of ["metres", "meters", "KGS", "litres", " LTR "]) {
      const source = await setup(2.5, 20, { unit }, unit);
      validateSalesOrderLine(source.order.lines[0]);
      const held = await source.command({
        action: "reserve",
        pieces: [source.choice],
      });
      assert.equal(held.reservations[0].quantity, 2.5);
      assert.equal(
        held.order.lines[0].unit,
        unit,
        "Original unit spelling is retained, not converted.",
      );
    }
    for (const unit of ["PCS", "pieces", "sets"])
      await assert.rejects(
        setup(2.5, 20, { unit }, unit),
        /whole_order_pieces_required/,
      );
    for (const unit of ["metres", "KGS", "litres"]) {
      const source = await setup(2.5, 20, { unit }, unit);
      const request = {
        ...source.order,
        lines: source.order.lines.map((line: any) => ({
          ...line,
          kind: "custom",
          fulfilment: "Make",
        })),
      };
      const changed = (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
          [id(1), id(2), id(9), id(3), randomUUID(), request],
        )
      ).rows[0].result.order;
      validateSalesOrderLine(changed.lines[0]);
      const plan = (
        await db.query<any>(
          "select plan_production_lines($1,$2,$3,$4,$5,'Fictional fractional material','Processing','',$6) result",
          [
            id(1),
            id(2),
            id(3),
            id(9),
            randomUUID(),
            JSON.stringify([
              {
                orderId: changed.id,
                lineId: changed.lines[0].id,
                revision: changed.revision,
                quantity: 2.5,
              },
            ]),
          ],
        )
      ).rows[0].result.order;
      const allocated = (
        await db.query<any>(
          "select quantity,source_snapshot from production_plan_allocations where production_order_id=$1",
          [plan.id],
        )
      ).rows[0];
      assert.equal(Number(allocated.quantity), 2.5);
      assert.equal(
        allocated.source_snapshot.unit,
        unit,
        "Planning retains the original fractional-unit spelling",
      );
    }
    const mismatch = await setup(1, 1, { unit: "kg" }, "pcs");
    await assert.rejects(
      mismatch.command({ action: "reserve", pieces: [mismatch.choice] }),
      /wrong_order_unit/,
    );
    assert.equal(
      (await read(mismatch.order.id)).pieces.some(
        (p: any) => p.id === mismatch.stock,
      ),
      false,
      "Known incompatible units are filtered before the bounded page, not counted as ready",
    );
    const productUnit = await setup(1, 1, { unit: undefined }, "pcs");
    const originalProduct = (
      await db.query<any>("select metadata from products where id=$1", [id(6)])
    ).rows[0].metadata;
    await db.query(
      "update products set metadata=coalesce(metadata,'{}'::jsonb)||'{\"unit\":\"metres\"}'::jsonb where id=$1",
      [id(6)],
    );
    const originalStock = (
      await db.query<any>(
        "select quantity,status,metadata from inventory_units where id=$1",
        [productUnit.stock],
      )
    ).rows[0];
    await assert.rejects(
      productUnit.command({ action: "reserve", pieces: [productUnit.choice] }),
      /wrong_order_unit/,
    );
    await assert.rejects(
      invoice(productUnit, productUnit.stock, 1),
      /order_piece_changed|stock_unit_changed|unit/,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select quantity,status,metadata from inventory_units where id=$1",
          [productUnit.stock],
        )
      ).rows[0],
      originalStock,
    );
    assert.equal((await read(productUnit.order.id)).reservations.length, 0);
    await db.query("update products set metadata=$2 where id=$1", [
      id(6),
      originalProduct,
    ]);
    const physical = await setup(1, 1, { physicalIdentityVersion: 1 });
    await assert.rejects(
      physical.command({
        action: "reserve",
        pieces: [{ ...physical.choice, quantity: 0.5 }],
      }),
      /exact_whole_piece_required/,
    );
    const fractional = await setup(3);
    await assert.rejects(
      fractional.command({
        action: "reserve",
        pieces: [{ ...fractional.choice, quantity: 1.5 }],
      }),
      /exact_whole_piece_required/,
    );
    assert.equal(
      (
        await db.query<any>(
          "select quantity::float8 quantity from inventory_units where id=$1",
          [fractional.stock],
        )
      ).rows[0].quantity,
      3,
    );

    // Emulate the old known failure shape. Read and guard it; do not infer or
    // silently repair a merchant's historical reservation or physical balance.
    const old = await setup(3);
    await old.command({ action: "reserve", pieces: [old.choice] });
    await db.query(
      "update sales_order_reservations set status='invoiced' where order_id=$1",
      [old.order.id],
    );
    await db.query("update inventory_units set quantity=2 where id=$1", [
      old.stock,
    ]);
    assert.equal((await read(old.order.id)).reservationReviewRequired, true);
    await assert.rejects(
      old.command({ action: "release" }),
      /reservation_reconciliation_required/,
    );
    const oldState = await read(old.order.id);
    await assert.rejects(
      db.query("select sales_order_command($1,$2,$3,$4,$5,'cancel',$6)", [
        id(1),
        id(2),
        id(9),
        id(3),
        randomUUID(),
        oldState.order,
      ]),
      /reservation_reconciliation_required/,
    );
    await assert.rejects(
      invoice(old, old.stock, 1),
      /reservation_reconciliation_required/,
    );
    assert.equal(
      (
        await db.query<any>(
          "select quantity::float8 quantity from inventory_units where id=$1",
          [old.stock],
        )
      ).rows[0].quantity,
      2,
    );
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'sales_v2_reservation_balance_version()','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    console.log(
      "PASS reservation balances: partial legacy-lot SI consumes only issued quantity; unconsumed source remains held, invoiced custody excluded, final issue settles exactly, atomic release/cancel never release sold custody; 3/20 explicit ready-lot split conserves quantity/barcode/receipt/cost/price without fabricating pieces, replay stable; whole physical/integer rules enforced; historical orphan shape read-only/guarded without backfill; default-deny retained.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
