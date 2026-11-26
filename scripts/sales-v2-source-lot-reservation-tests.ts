import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import {
  suggestFulfilmentSelection,
  validFulfilmentSelection,
} from "../lib/threadflo/sales-fulfilment-selection";

async function main() {
  const db = await salesV2FinancialFixture();
  try {
    await db.exec(
      await readFile(
        "supabase/migrations/20261124214554_sales_v2_source_lot_reservations.sql",
        "utf8",
      ),
    );
    const read = async (order: string) =>
      (
        await db.query<any>(
          "select sales_v2_order_fulfilment($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), order],
        )
      ).rows[0].result;
    async function setup(fulfilment: "Source" | "Make", quantity = 3) {
      const document = {
        id: randomUUID(),
        entity: id(3),
        revision: 0,
        customer: { id: id(200) },
        neededBy: "",
        lines: [
          {
            id: randomUUID(),
            kind: "custom",
            productId: "",
            name: "Fictional custom garment",
            code: "REF-LOT",
            colour: "Navy",
            quantity,
            unit: "pcs",
            estimatedRate: 1050,
            fulfilment,
            instructions: "Fictional only",
          },
        ],
      };
      const order = (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
          [id(1), id(2), id(9), id(3), randomUUID(), document],
        )
      ).rows[0].result.order;
      await db.query(
        "update sales_orders set created_at='2026-11-01' where id=$1",
        [order.id],
      );
      const command = async (
        request: any,
        operation = randomUUID(),
        actor = id(9),
      ) => {
        const current = await read(order.id);
        return (
          await db.query<any>(
            "select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7) result",
            [
              id(1),
              id(2),
              id(3),
              actor,
              order.id,
              operation,
              {
                orderRevision: current.order.revision,
                revision: current.revision,
                ...request,
              },
            ],
          )
        ).rows[0].result;
      };
      return { order, command };
    }
    async function sourceLot(
      source: Awaited<ReturnType<typeof setup>>,
      total = 20,
      physical = false,
    ) {
      const product = randomUUID();
      await db.query(
        "insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id,metadata) values($1::uuid,$2,'Fictional source lot',($1::uuid)::text,($1::uuid)::text,'active',$3,'{\"unit\":\"pcs\"}')",
        [product, id(2), id(3)],
      );
      const purchased = (
        await db.query<any>(
          "select commit_purchase_inward($1,$2,$3,$4,$5,'2026-11-10',100,0,100,true,$6) result",
          [
            id(2),
            id(9),
            id(3),
            id(4),
            `FIC-${product}`,
            JSON.stringify([
              {
                product_id: product,
                location_id: id(5),
                quantity: total,
                rate: 100,
                unit: "pcs",
                sku: product,
                internal_code: product,
                raw_description: "Fictional local source",
                line_total: total * 100,
                physical_identity: physical,
              },
            ]),
          ],
        )
      ).rows[0].result;
      const stock = (
        await db.query<any>(
          "select * from inventory_units where metadata->>'purchaseId'=$1 order by id",
          [purchased.purchaseId],
        )
      ).rows[0];
      // The legacy aggregate had an existing lot barcode; do not claim it is a
      // serialized piece or synthesize constituent piece IDs.
      if (!stock.barcode) {
        stock.barcode = `FIC-LOT-${stock.id}`;
        await db.query("update inventory_units set barcode=$1 where id=$2", [
          stock.barcode,
          stock.id,
        ]);
      }
      await db.query(
        "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','received',$5)",
        [id(1), randomUUID(), id(2), purchased.purchaseId, id(9)],
      );
      await source.command({
        action: "matchPurchase",
        lineId: source.order.lines[0].id,
        stockId: stock.id,
        barcode: stock.barcode,
        stockRevision: 0,
        acknowledged: true,
      });
      return stock;
    }
    const a = await setup("Source"),
      stock = await sourceLot(a);
    const originalMatch = (
      await db.query<any>(
        "select to_jsonb(m) record from sales_order_source_matches m where order_id=$1",
        [a.order.id],
      )
    ).rows[0].record;
    const choice = {
      stockId: stock.id,
      barcode: stock.barcode,
      lineId: a.order.lines[0].id,
      quantity: 3,
      revision: 0,
    };
    const before = await read(a.order.id);
    assert.equal(before.reservationBalanceVersion, 2);
    assert.equal(
      suggestFulfilmentSelection(before, "reserve")[stock.id].quantity,
      3,
    );
    assert(
      validFulfilmentSelection(
        before,
        { [stock.id]: { lineId: choice.lineId, quantity: 3 } },
        "reserve",
      ),
    );
    assert(
      !validFulfilmentSelection(
        { ...before, reservationBalanceVersion: 1 },
        { [stock.id]: { lineId: choice.lineId, quantity: 3 } },
        "reserve",
      ),
    );
    const operation = randomUUID(),
      staleRequest = {
        action: "reserve",
        pieces: [choice],
        orderRevision: before.order.revision,
        revision: before.revision,
      };
    const reserved = await a.command(staleRequest, operation),
      child = reserved.reservations[0].stock_id;
    assert.notEqual(child, stock.id);
    assert.deepEqual(
      await a.command(staleRequest, operation),
      reserved,
      "Lost response replays exact child, not another split",
    );
    await assert.rejects(
      a.command(
        { ...staleRequest, pieces: [{ ...choice, quantity: 2 }] },
        operation,
      ),
      /operation_payload_changed/,
    );
    const lineage = (
      await db.query<any>(
        "select * from sales_order_source_lot_splits where stock_id=$1",
        [child],
      )
    ).rows[0];
    assert.equal(lineage.parent_stock_id, stock.id);
    assert.equal(lineage.match_id, originalMatch.id);
    assert.equal(Number(lineage.quantity), 3);
    assert.equal(lineage.parent_snapshot.barcode, stock.barcode);
    assert.deepEqual(
      (
        await db.query<any>(
          "select to_jsonb(m) record from sales_order_source_matches m where id=$1",
          [originalMatch.id],
        )
      ).rows[0].record,
      originalMatch,
      "Original Purchase match is immutable history",
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select quantity from inventory_units where id=$1",
            [stock.id],
          )
        ).rows[0].quantity,
      ),
      17,
    );
    assert(
      reserved.pieces.some(
        (p: any) => p.id === child && p.allocated_line === choice.lineId,
      ),
    );
    const page = (
      await db.query<any>(
        "select sales_v2_order_pieces_page($1,$2,$3,$4,$5,$6,null,null,$7) result",
        [id(1), id(2), id(3), id(9), a.order.id, choice.lineId, stock.barcode],
      )
    ).rows[0].result;
    assert(page.pieces.some((p: any) => p.id === child));
    await assert.rejects(
      db.query(
        "update sales_order_source_lot_splits set quantity=2 where stock_id=$1",
        [child],
      ),
      /source_lot_history_immutable/,
    );
    const b = await setup("Source"),
      ready = {
        ...b.order,
        lines: [
          {
            ...b.order.lines[0],
            kind: "ready",
            fulfilment: "Ready",
            productId: stock.product_id,
            code: "FIC-READY",
            colour: "",
          },
        ],
      };
    await db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)", [
      id(1),
      id(2),
      id(9),
      id(3),
      randomUUID(),
      ready,
    ]);
    await assert.rejects(
      b.command({
        action: "reserve",
        pieces: [{ ...choice, quantity: 1, lineId: ready.lines[0].id }],
      }),
      /source_piece_matched_elsewhere/,
    );
    // A real source-linked SI consumes only the selected held portion; its
    // custody copy must not re-enter the SO pool or release with the remainder.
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
      reference: "Local test",
      evidence: "Fictional only",
    };
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(2),
      stock.product_id,
      profile,
    ]);
    await a.command({ action: "preference", preference: "partial" });
    const current = await read(a.order.id),
      event = randomUUID();
    const document: VoucherDocument = {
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
          pid: stock.product_id,
          name: "Actual source garment",
          code: stock.product_id,
          qty: 1,
          unit: "pcs",
          rate: 1050,
          stockId: child,
          stockBarcode: stock.barcode,
          stockRevision: 0,
          tax_profile: JSON.stringify(profile),
          handover: "Collect later",
          sourceSalesOrderId: a.order.id,
          sourceSalesOrderLineId: choice.lineId,
          sourceSalesOrderRevision: current.order.revision,
          sourceMatchAcknowledged: true,
        },
      ],
    };
    document.taxSnapshot = saleTax(document).snapshot!;
    const totals = voucherTotalsFromTax(document, document.taxSnapshot),
      visit = { id: document.id, status: "active", revision: 0, document },
      financial = {
        ...totals,
        lines: totals.lines.map((line, index) => ({
          ...line,
          settledAmount: line.amount + (index === 0 ? totals.round : 0),
        })),
      };
    const confirm = async () =>
      (
        await db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true) result",
          [
            id(1),
            id(2),
            id(9),
            document.id,
            event,
            visit,
            {
              requestHash: event,
              payments: [{ id: event, amount: totals.net, mode: "UPI" }],
            },
            financial,
          ],
        )
      ).rows[0].result;
    const issued = await confirm();
    assert.deepEqual(await confirm(), issued);
    const after = await read(a.order.id);
    assert.equal(after.order.lines[0].invoiced, 1);
    assert.equal(after.reservations[0].quantity, 2);
    assert.equal(after.pieces.filter((p: any) => p.id === child).length, 1);
    await a.command({ action: "release" });
    assert.equal(
      (
        await db.query<any>("select status from inventory_units where id=$1", [
          child,
        ])
      ).rows[0].status,
      "in_stock",
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select sum(quantity) quantity from inventory_units where id=$1 or metadata->>'lotSourceStockId'=$1::text",
            [stock.id],
          )
        ).rows[0].quantity,
      ),
      20,
    );
    await assert.rejects(
      b.command({
        action: "reserve",
        pieces: [
          { ...choice, stockId: child, quantity: 1, lineId: ready.lines[0].id },
        ],
      }),
      /source_piece_matched_elsewhere/,
    );
    const deniedDocument = structuredClone(document);
    deniedDocument.id = randomUUID();
    deniedDocument.lines[0] = {
      ...deniedDocument.lines[0],
      id: randomUUID(),
      stockId: stock.id,
    };
    delete deniedDocument.lines[0].sourceSalesOrderId;
    delete deniedDocument.lines[0].sourceSalesOrderLineId;
    delete deniedDocument.lines[0].sourceSalesOrderRevision;
    delete deniedDocument.lines[0].sourceMatchAcknowledged;
    deniedDocument.taxSnapshot = saleTax(deniedDocument).snapshot!;
    const deniedTotals = voucherTotalsFromTax(
      deniedDocument,
      deniedDocument.taxSnapshot,
    );
    const deniedEvent = randomUUID();
    const beforeDenial = (
      await db.query<any>(
        "select (select count(*) from sales_visits) visits,(select count(*) from sales_receipts) receipts,(select sum(quantity) from inventory_units) stock",
      )
    ).rows[0];
    await assert.rejects(
      db.query(
        "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true)",
        [
          id(1),
          id(2),
          id(9),
          deniedDocument.id,
          deniedEvent,
          {
            id: deniedDocument.id,
            status: "active",
            revision: 0,
            document: deniedDocument,
          },
          {
            requestHash: deniedEvent,
            payments: [
              { id: deniedEvent, amount: deniedTotals.net, mode: "UPI" },
            ],
          },
          {
            ...deniedTotals,
            lines: deniedTotals.lines.map((line, index) => ({
              ...line,
              settledAmount:
                line.amount + (index === 0 ? deniedTotals.round : 0),
            })),
          },
        ],
      ),
      /source_piece_matched_elsewhere/,
      "Unlinked retail SI cannot detach an active Source lot",
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from sales_visits) visits,(select count(*) from sales_receipts) receipts,(select sum(quantity) from inventory_units) stock",
        )
      ).rows[0],
      beforeDenial,
      "Late exact-stock refusal rolls back all SI, actual receipts and stock effects",
    );
    // An actual JR/plan allocation is still mandatory for Make aggregate lots.
    const make = await setup("Make", 20),
      plan = (
        await db.query<any>(
          "select plan_production_lines($1,$2,$3,$4,$5,'Fictional make','Stitching','',$6) result",
          [
            id(1),
            id(2),
            id(3),
            id(9),
            randomUUID(),
            JSON.stringify([
              {
                orderId: make.order.id,
                lineId: make.order.lines[0].id,
                revision: make.order.revision,
                quantity: 20,
              },
            ]),
          ],
        )
      ).rows[0].result.order;
    const job = randomUUID(),
      receipt = randomUUID(),
      output = randomUUID(),
      makeStock = randomUUID(),
      makeBarcode = `FIC-MAKE-${makeStock}`;
    await db.query(
      "insert into production_jobs(id,status,company_entity_id,workspace) values($1,'active',$2,$3)",
      [job, id(3), { orderGroups: [{ orderId: plan.id, snapshot: plan }] }],
    );
    await db.query(
      "insert into job_receive_records(id,job_id,workspace_lines) values($1,$2,$3)",
      [
        receipt,
        job,
        JSON.stringify([
          {
            id: output,
            productId: id(6),
            orderItemId: plan.items[0].id,
            quantity: 20,
          },
        ]),
      ],
    );
    const makeMetadata = {
      unit: "pcs",
      salesOrder: make.order.id,
      salesOrderLine: make.order.lines[0].id,
      receiptId: receipt,
      productionOrder: plan.id,
      productionOrderItem: plan.items[0].id,
      productionJob: job,
      outputId: output,
    };
    await db.query(
      "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,metadata) values($1,$2,20,$3,$4,'in_stock',$5,$6)",
      [makeStock, id(6), id(3), id(5), makeBarcode, makeMetadata],
    );
    const heldMake = await make.command({
      action: "reserve",
      pieces: [
        {
          stockId: makeStock,
          barcode: makeBarcode,
          lineId: make.order.lines[0].id,
          quantity: 3,
          revision: 0,
        },
      ],
    });
    assert.equal(heldMake.reservations[0].quantity, 3);
    const copied = (
      await db.query<any>("select metadata from inventory_units where id=$1", [
        heldMake.reservations[0].stock_id,
      ])
    ).rows[0].metadata;
    for (const key of [
      "receiptId",
      "productionOrder",
      "productionOrderItem",
      "productionJob",
      "outputId",
    ] as const)
      assert.equal(copied[key], makeMetadata[key]);
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from sales_order_source_lot_splits where stock_id=$1",
          [heldMake.reservations[0].stock_id],
        )
      ).rows[0].n,
      0,
    );
    const corrupt = await setup("Make"),
      falseStock = randomUUID();
    await db.query(
      "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,metadata) values($1,$2,20,$3,$4,'in_stock','FIC-UNRECEIVED',$5)",
      [
        falseStock,
        id(6),
        id(3),
        id(5),
        {
          ...makeMetadata,
          salesOrder: corrupt.order.id,
          salesOrderLine: corrupt.order.lines[0].id,
        },
      ],
    );
    await assert.rejects(
      corrupt.command({
        action: "reserve",
        pieces: [
          {
            stockId: falseStock,
            barcode: "FIC-UNRECEIVED",
            lineId: corrupt.order.lines[0].id,
            quantity: 3,
            revision: 0,
          },
        ],
      }),
      /production_receipt_lineage_required/,
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select quantity from inventory_units where id=$1",
            [falseStock],
          )
        ).rows[0].quantity,
      ),
      20,
    );
    const serialized = await setup("Source"),
      physical = await sourceLot(serialized, 3, true);
    await assert.rejects(
      serialized.command({
        action: "reserve",
        pieces: [
          {
            stockId: physical.id,
            barcode: physical.barcode,
            lineId: serialized.order.lines[0].id,
            quantity: 0.5,
            revision: 0,
          },
        ],
      }),
      /exact_whole_piece_required/,
    );
    if (db.native) {
      const raceSource = await setup("Source"),
        raceStock = await sourceLot(raceSource),
        state = await read(raceSource.order.id),
        request = {
          action: "reserve",
          orderRevision: state.order.revision,
          revision: state.revision,
          pieces: [
            {
              stockId: raceStock.id,
              barcode: raceStock.barcode,
              lineId: raceSource.order.lines[0].id,
              quantity: 3,
              revision: 0,
            },
          ],
        };
      const race = await Promise.allSettled([
        raceSource.command(request),
        raceSource.command(request),
      ]);
      assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(
        (
          await db.query<any>(
            "select count(*) n from sales_order_reservations where order_id=$1 and status='held'",
            [raceSource.order.id],
          )
        ).rows[0].n,
        1,
      );
      assert.equal(
        Number(
          (
            await db.query<any>(
              "select quantity from inventory_units where id=$1",
              [raceStock.id],
            )
          ).rows[0].quantity,
        ),
        17,
      );
    }
    for (const role of ["anon", "authenticated"]) {
      assert.equal(
        (
          await db.query<any>(
            "select has_table_privilege($1,'public.sales_order_source_lot_splits','INSERT') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'sales_v2_source_match_owns(uuid,uuid)','EXECUTE') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    }
    console.log(
      `PASS ${db.native ? "native PostgreSQL" : "PGlite"} source lots: 3/20 Source split retains immutable Purchase match and lot barcode; exact held-SI/replay/2-unit release conserves20; cross-order parent/child rejected; Make requires actual JR/plan lineage; serialized pieces stay whole; default deny; ${db.native ? "competing reservations commit exactly once" : "native concurrency separately required"}.`,
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
