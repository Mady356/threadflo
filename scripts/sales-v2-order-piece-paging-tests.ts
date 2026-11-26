import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  readOrderPiecePage,
  appendOrderPiecePage,
  type OrderPieceFilters,
} from "../lib/threadflo/sales-order-pieces";
import { loadSalePieces } from "../lib/threadflo/sales-piece-source";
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
                name: "Fictional paged Navy",
                code: "PAGE",
                colour: "Paging Navy",
                size: "P",
                quantity: 300,
                unit: "pcs",
                estimatedRate: 900,
                fulfilment: "Ready",
                instructions: "",
              },
              {
                id: randomUUID(),
                kind: "custom",
                name: "Actual JR source",
                code: "REF-JR",
                colour: "",
                quantity: 1,
                unit: "pcs",
                estimatedRate: 1200,
                fulfilment: "Make",
                instructions: "Approved source",
              },
            ],
          },
        ],
      )
    ).rows[0].result.order;
    const line = order.lines[0].id;
    const put = async (
      stock: string,
      metadata: Record<string, unknown>,
      status = "in_stock",
      entity = id(3),
      location = id(5),
    ) =>
      db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,cost_price,metadata) values($1,$2,1,$3,$4,$5,$6,1234,912345,$7)",
        [
          stock,
          id(6),
          entity,
          location,
          status,
          `FIC-PAGE-${stock}`,
          {
            unit: "PCS",
            pieceColour: "Paging Navy",
            pieceSize: "P",
            privateWorkerCost: "PRIVATE-PAGE-COST",
            ...metadata,
          },
        ],
      );
    const expected = Array.from({ length: 205 }, (_, n) => id(10000 + n));
    for (const stock of expected) await put(stock, {});
    await db.query("update products set metadata=metadata||'{\"unit\":\"pcs\"}'::jsonb where id=$1",[id(6)]);
    await db.query("update inventory_units set metadata=metadata||'{\"unit\":\"   \"}'::jsonb where id=$1",[expected[0]]);
    for (const [n, metadata] of [
      { pieceColour: "Wrong" },
      { pieceSize: "Wrong" },
      { unit: "kg" },
      { salesVisit: randomUUID(), salesLine: randomUUID() },
      { ownership: "customer" },
      { inventoryStage: "wip" },
      { condition: "Damaged" },
      { salesOrder: randomUUID() },
      {
        salesOrder: order.id,
        salesOrderLine: order.lines[1].id,
        receiptId: randomUUID(),
      },
    ].entries())
      await put(id(9000 + n), metadata);
    const read = async (
      filters: OrderPieceFilters = {},
      actor = id(9),
      entity = id(3),
    ) =>
      (
        await db.query<any>(
          "select sales_v2_order_pieces_page($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) result",
          [
            id(1),
            id(2),
            entity,
            actor,
            order.id,
            filters.line ?? null,
            filters.location ?? null,
            filters.product ?? null,
            filters.barcode ?? null,
            filters.after ?? null,
            filters.orderRevision ?? null,
            filters.fulfilmentRevision ?? null,
            filters.snapshot ?? null,
          ],
        )
      ).rows[0].result;
    const before = (
      await db.query<any>(
        "select (select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money,(select count(*) from sales_order_revisions)::int revisions,(select count(*) from sales_order_fulfilment_operations)::int operations",
      )
    ).rows[0];
    const filters = {
      line,
      location: id(5),
      product: id(6),
      orderRevision: order.revision,
    };
    const first = readOrderPiecePage(
      await read(filters),
      order.id,
      id(3),
      filters,
    );
    assert.equal(first.pieces.length, 100);
    assert.equal(first.pieces[0].unit,"pcs","Whitespace-only receipt unit uses the known product basis without fabricating pcs");
    assert.equal((await db.query<any>("select metadata->>'unit' unit from inventory_units where id=$1",[expected[0]])).rows[0].unit,"   ","Read projection never rewrites source units");
    assert.equal(first.next, expected[99]);
    const f2 = {
      ...filters,
      after: first.next!,
      snapshot: first.snapshot,
      fulfilmentRevision: first.fulfilmentRevision,
    };
    const second = readOrderPiecePage(await read(f2), order.id, id(3), f2);
    const f3 = { ...f2, after: second.next! };
    const third = readOrderPiecePage(await read(f3), order.id, id(3), f3);
    assert.equal(second.pieces.length, 100);
    assert.equal(third.pieces.length, 5);
    assert.equal(third.next, null);
    const merged = appendOrderPiecePage(
      appendOrderPiecePage(first, second),
      third,
    );
    assert.deepEqual(
      merged.pieces.map((p) => p.id),
      expected,
    );
    const barcode = `FIC-PAGE-${expected[204]}`,
      scanned = readOrderPiecePage(
        await read({ ...filters, barcode }),
        order.id,
        id(3),
        { ...filters, barcode },
      );
    assert.deepEqual(
      scanned.pieces.map((p) => p.id),
      [expected[204]],
      "Barcode filter runs before the bounded page",
    );
    assert(
      !/912345|PRIVATE-PAGE-COST|cost_price|privateWorkerCost/.test(
        JSON.stringify(merged),
      ),
    );
    const main = (
      await db.query<any>(
        "select sales_v2_order_fulfilment($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), order.id],
      )
    ).rows[0].result;
    assert.equal(main.piecePagingVersion, 1);
    assert.deepEqual(
      main.pieces.map((p: any) => p.id),
      expected.slice(0, 201),
      "Existing and paged eligibility agree",
    );
    const fetcher = (async (url: any) => {
      const q = new URL(String(url), "http://localhost").searchParams;
      assert.equal(q.get("pieces"), "1");
      assert.equal(q.get("line"), line);
      assert.equal(q.get("location"), id(5));
      const result = await read({
        line: q.get("line")!,
        location: q.get("location")!,
        product: q.get("product")!,
        orderRevision: Number(q.get("orderRevision")),
        ...(q.has("barcode") ? { barcode: q.get("barcode")! } : {}),
      });
      return new Response(JSON.stringify(result), { status: 200 });
    }) as typeof fetch;
    const selected = await loadSalePieces(
      {
        pid: id(6),
        sourceSalesOrderId: order.id,
        sourceSalesOrderLineId: line,
        sourceSalesOrderRevision: order.revision,
      },
      id(3),
      id(5),
      { barcode, fetcher },
    );
    assert.deepEqual(
      selected.pieces.map((p) => p.id),
      [expected[204]],
    );
    assert.equal(selected.pieces[0].retailPreset, 1234);
    await assert.rejects(
      read({ ...filters, after: first.next! }),
      /snapshot_required/,
    );
    await assert.rejects(
      read({ ...filters, orderRevision: 999 }),
      /revision_changed/,
    );
    await assert.rejects(
      read({ ...filters, line: randomUUID() }),
      /wrong_order_line/,
    );
    await assert.rejects(
      read({ ...filters, location: randomUUID() }),
      /location_denied/,
    );
    await assert.rejects(read(filters, id(999)), /scope|authorised|denied/);
    await assert.rejects(read(filters, id(9), id(999)), /scope|entity|denied/);
    await db.query("update inventory_units set quantity=2 where id=$1", [
      expected[204],
    ]);
    await assert.rejects(read(f2), /snapshot_changed/);
    await db.query("update inventory_units set quantity=1 where id=$1", [
      expected[204],
    ]);
    for (const bad of [
      null,
      {},
      { ...first, orderId: randomUUID() },
      { ...first, pieces: [first.pieces[0], first.pieces[0]] },
      { ...first, next: null },
      { ...first, pieces: [{ ...first.pieces[0], quantity: -1 }] },
    ])
      assert.throws(
        () => readOrderPiecePage(bad, order.id, id(3), filters),
        /could not be verified/,
      );
    assert.throws(
      () =>
        appendOrderPiecePage(first, { ...second, snapshot: "f".repeat(32) }),
      /changed between pages/,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money,(select count(*) from sales_order_revisions)::int revisions,(select count(*) from sales_order_fulfilment_operations)::int operations",
        )
      ).rows[0],
      before,
      "Paging never writes source/stock/accounting/operation records",
    );
    // A real JR reference must match its exact plan allocation, job and output;
    // the forged receipt tags seeded above must not appear in this line's pool.
    const plan = (
      await db.query<any>(
        "select plan_production_lines($1,$2,$3,$4,$5,'Fictional page JR','Stitching','',$6) result",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          randomUUID(),
          JSON.stringify([
            {
              orderId: order.id,
              lineId: order.lines[1].id,
              revision: order.revision,
              quantity: 1,
            },
          ]),
        ],
      )
    ).rows[0].result.order;
    const job = randomUUID(),
      receive = randomUUID(),
      output = randomUUID(),
      actual = randomUUID();
    await db.query(
      "insert into production_jobs(id,status,company_entity_id,business_group_id,workspace) values($1,'active',$2,$3,'{}')",
      [job, id(3), id(2)],
    );
    await db.query(
      "insert into job_receive_records(id,job_id,workspace_lines) values($1,$2,$3)",
      [
        receive,
        job,
        JSON.stringify([
          { id: output, productId: id(6), orderItemId: plan.items[0].id },
        ]),
      ],
    );
    await put(actual, {
      salesOrder: order.id,
      salesOrderLine: order.lines[1].id,
      productionOrder: plan.id,
      productionOrderItem: plan.items[0].id,
      productionJob: job,
      receiptId: receive,
      outputId: output,
    });
    const made = await read({ line: order.lines[1].id });
    assert.deepEqual(
      made.pieces.map((p: any) => p.id),
      [actual],
    );
    const sourceOrder = (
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
                kind: "custom",
                name: "Actual Purchase source",
                code: "REF-SOURCE",
                colour: "",
                quantity: 1,
                unit: "pcs",
                estimatedRate: 1000,
                fulfilment: "Source",
                instructions: "",
              },
            ],
          },
        ],
      )
    ).rows[0].result.order;
    const purchased = (
      await db.query<any>(
        "select commit_purchase_inward($1,$2,$3,$4,'FIC-PIECE-PAGE-SOURCE','2026-11-10',100,0,100,true,$5) result",
        [
          id(2),
          id(9),
          id(3),
          id(4),
          JSON.stringify([
            {
              product_id: id(6),
              location_id: id(5),
              quantity: 1,
              rate: 100,
              unit: "pcs",
              sku: "PAGE-SOURCE",
              internal_code: "PAGE-SOURCE",
              raw_description: "Fictional actual Purchase",
              line_total: 100,
              physical_identity: true,
            },
          ]),
        ],
      )
    ).rows[0].result;
    const purchasedStock = (
      await db.query<any>(
        "select * from inventory_units where metadata->>'purchaseId'=$1",
        [purchased.purchaseId],
      )
    ).rows[0];
    const sourceRead = async () =>
      (
        await db.query<any>(
          "select sales_v2_order_pieces_page($1,$2,$3,$4,$5,$6) result",
          [id(1), id(2), id(3), id(9), sourceOrder.id, sourceOrder.lines[0].id],
        )
      ).rows[0].result;
    assert.deepEqual(
      (await sourceRead()).pieces,
      [],
      "Unmatched or unreceived Purchase is not Source stock",
    );
    await db.query(
      "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','received',$5)",
      [id(1), randomUUID(), id(2), purchased.purchaseId, id(9)],
    );
    await db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [
      id(1),
      id(2),
      id(3),
      id(9),
      sourceOrder.id,
      randomUUID(),
      {
        action: "matchPurchase",
        orderRevision: sourceOrder.revision,
        revision: 0,
        lineId: sourceOrder.lines[0].id,
        stockId: purchasedStock.id,
        barcode: purchasedStock.barcode,
        stockRevision: Number(purchasedStock.metadata.pieceRevision || 0),
        acknowledged: true,
      },
    ]);
    assert.deepEqual(
      (await sourceRead()).pieces.map((p: any) => p.id),
      [purchasedStock.id],
    );
    const signature =
      "sales_v2_order_pieces_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,integer,text)";
    assert.equal(
      (
        await db.query<any>(
          "select prosecdef from pg_proc where oid=$1::regprocedure",
          [signature],
        )
      ).rows[0].prosecdef,
      false,
    );
    for (const role of ["anon", "authenticated"]) {
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,$2,'execute') allowed",
            [role, signature],
          )
        ).rows[0].allowed,
        false,
      );
      await db.exec(`begin;set local role ${role};`);
      await assert.rejects(read(filters), /permission denied/);
      await db.exec("rollback;");
    }
    console.log(
      `PASS ${db.native ? "native Postgres" : "PGlite"} order-piece paging:205 actual eligible stock=100/100/5, beyond200 barcode, strict cursors/snapshot/revisions/scope, original and paged ready eligibility identical, actual JR lineage not forged receipt tags, no cost leaks/read-side business writes, service-only INVOKER/default-deny; scoped loader uses server barcode/location/line filters.`,
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
