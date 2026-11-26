import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import {
  matchesOrderPiece,
  readyOrderQuantities,
} from "../lib/threadflo/sales-fulfilment";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const profile: TaxProfile = {
      id: id(801),
      effectiveFrom: "2017-07-01",
      status: "approved",
      hsn: "620442",
      description: "Reviewed woven cotton garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Fictional review",
      evidence: "Fixture only",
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
    const doc = {
      id: id(810),
      entity: id(3),
      revision: 0,
      status: "open",
      customer: { id: id(200) },
      neededBy: "",
      lines: [
        {
          id: id(811),
          kind: "ready",
          productId: id(6),
          name: "Cotton kurta",
          code: "CK18",
          colour: "Navy",
          quantity: 3,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Ready",
          instructions: "",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
        {
          id: id(812),
          kind: "custom",
          productId: "",
          name: "Custom kurta",
          code: "REF-LH12",
          colour: "Navy",
          quantity: 2,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Make",
          instructions: "Long sleeves",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const readyLine = doc
      .lines[0] as import("../lib/threadflo/sales-order").SalesOrderLine;
    const pool = [
      {
        id: id(999),
        product_id: id(6),
        quantity: 1,
        colour: "Navy",
        allocated_line: null,
      },
    ];
    assert.equal(
      Object.values(
        readyOrderQuantities([readyLine, { ...readyLine, id: id(998) }], pool),
      ).reduce((n, q) => n + q, 0),
      1,
      "One piece cannot be counted against two SO lines",
    );
    assert.equal(
      matchesOrderPiece({ ...readyLine, colour: "Rust" }, pool[0]),
      false,
    );
    assert.equal(
      matchesOrderPiece({ ...readyLine, size: "M" }, { ...pool[0], size: "L" }),
      false,
    );
    let order = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [id(1), id(2), id(9), id(3), randomUUID(), doc],
      )
    ).rows[0].result.order;
    await db.query(
      "update sales_orders set created_at='2026-11-01' where id=$1",
      [order.id],
    );
    assert.equal(
      (await db.query<any>("select count(*) n from inventory_movements"))
        .rows[0].n,
      0,
      "Saving demand never reserves/moves stock",
    );
    async function stock(
      n: number,
      metadata: Record<string, unknown> = {},
      status = "in_stock",
    ) {
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata,barcode) values($1,$2,1,$3,$4,$5,$6,$7)",
        [
          id(n),
          id(6),
          id(3),
          id(5),
          status,
          { pieceColour: "Navy", ...metadata },
          `FICTIONAL-${n}`,
        ],
      );
      return {
        stockId: id(n),
        quantity: 1,
        barcode: `FICTIONAL-${n}`,
        revision: 0,
        lineId: id(811),
      };
    }
    const pieces = [await stock(820), await stock(821), await stock(822)];
    async function fulfil(
      request: Record<string, unknown>,
      operation: string = randomUUID(),
      actor = id(9),
    ) {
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
            { orderRevision: order.revision, revision: 0, ...request },
          ],
        )
      ).rows[0].result;
    }
    let advanceId = "";
    async function invoice(
      chosen: ((typeof pieces)[number] & {
        productId?: string;
        code?: string;
      })[],
      revision = order.revision,
      event = randomUUID(),
      extra = false,
      advanceAmount = 0,
      actor = id(9),
    ) {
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
        lines: chosen.map((p) => ({
          id: randomUUID(),
          pid: p.productId || id(6),
          name: "Actual cotton kurta",
          code: p.code || "CK18",
          qty: 1,
          unit: "pcs",
          rate: 1050,
          stockId: p.stockId,
          stockBarcode: p.barcode,
          stockRevision: p.revision,
          pieceColour: "Navy",
          tax_profile: JSON.stringify(
            p.productId === id(895) ? { ...profile, id: id(896) } : profile,
          ),
          handover: "Collect later",
          sourceSalesOrderId: order.id,
          sourceSalesOrderLineId: p.lineId,
          sourceSalesOrderRevision: revision,
          sourceMatchAcknowledged: true,
        })),
      };
      if (extra) {
        const p = await stock(829);
        document.lines.push({
          id: randomUUID(),
          pid: id(6),
          name: "Unrelated ready item",
          code: "CK18",
          qty: 1,
          unit: "pcs",
          rate: 1050,
          stockId: p.stockId,
          stockBarcode: p.barcode,
          tax_profile: JSON.stringify(profile),
          handover: "Take now",
        });
      }
      document.taxSnapshot = saleTax(document).snapshot!;
      assert(document.taxSnapshot);
      const t = voucherTotalsFromTax(document, document.taxSnapshot),
        visit = {
          id: document.id,
          status: "active",
          revision: 0,
          document,
          ...(advanceAmount
            ? { advanceAllocations: [{ id: advanceId, amount: advanceAmount }] }
            : {}),
        };
      const result = (
        await db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true) result",
          [
            id(1),
            id(2),
            actor,
            visit.id,
            event,
            visit,
            {
              requestHash: event,
              payments: [
                { id: event, amount: t.net - advanceAmount, mode: "UPI" },
              ],
            },
            {
              ...t,
              lines: t.lines.map((l, i) => ({
                ...l,
                settledAmount: l.amount + (i === 0 ? t.round : 0),
              })),
            },
          ],
        )
      ).rows[0].result;
      return { visit, result };
    }
    await assert.rejects(
      invoice(pieces),
      /order_delivery_or_quantity_changed/,
      "Together never silently invoices just 3/5",
    );
    assert.equal(
      (await db.query<any>("select count(*) n from sale_entries")).rows[0].n,
      0,
    );
    const operation = randomUUID(),
      wrongColour = await stock(824, { pieceColour: "Rust" });
    await assert.rejects(
      fulfil({ action: "reserve", pieces: [wrongColour] }),
      /wrong_order_variant/,
    );
    assert.equal(
      (await db.query<any>("select count(*) n from sales_order_reservations"))
        .rows[0].n,
      0,
    );
    const held = await fulfil({ action: "reserve", pieces }, operation);
    assert.equal(held.reservations.length, 3);
    assert.deepEqual(
      await fulfil({ action: "reserve", pieces }, operation),
      held,
      "Reservation exact replay",
    );
    await assert.rejects(
      fulfil({ action: "reserve", pieces: pieces.slice(0, 1) }, operation),
      /operation_payload_changed/,
    );
    await assert.rejects(
      fulfil({ action: "preference", preference: "partial" }),
      /order_revision_changed/,
      "Stale preference cannot overwrite a newer hold",
    );
    await fulfil({ action: "preference", preference: "partial", revision: 1 });
    advanceId = randomUUID();
    const advanceRequest = {
      action: "advance",
      revision: 2,
      amount: 3000,
      method: "Cash",
      reference: "",
      date: "2026-11-03",
      received: true,
    };
    const received = await fulfil(advanceRequest, advanceId);
    assert.equal(received.advances[0].remaining, 3000);
    assert.deepEqual(await fulfil(advanceRequest, advanceId), received);
    const first = await invoice(
      pieces,
      order.revision,
      randomUUID(),
      true,
      2000,
    );
    const updated = (
      await db.query<any>("select document from sales_orders where id=$1", [
        order.id,
      ])
    ).rows[0].document;
    assert.equal(updated.lines[0].invoiced, 3);
    assert.equal(updated.lines[1].invoiced, 0);
    assert.equal(updated.revision, 2);
    const allocations = (
      await db.query<any>(
        "select * from sales_order_invoice_allocations where visit_id=$1",
        [first.visit.id],
      )
    ).rows;
    assert.equal(
      allocations.length,
      3,
      "Unrelated extra item never changes SO demand",
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from sales_handovers where visit_id=$1",
          [first.visit.id],
        )
      ).rows[0].n,
      1,
      "Only unrelated Take now item handed over. Linked order pieces remain separate",
    );
    await assert.rejects(
      invoice(pieces, 1),
      /order_revision_changed/,
      "Two invoices cannot reuse stale SO allocation",
    );
    order = updated;
    const plan = (
      await db.query<any>(
        "select plan_production_lines($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          randomUUID(),
          "Fictional custom run",
          "Stitching",
          "",
          JSON.stringify([
            {
              orderId: order.id,
              lineId: id(812),
              revision: order.revision,
              quantity: 2,
            },
          ]),
        ],
      )
    ).rows[0].result.order;
    await db.query(
      "insert into production_jobs(id,status,company_entity_id,workspace) values($1,'active',$2,$3)",
      [id(846), id(3), { orderGroups: [{ orderId: plan.id, snapshot: plan }] }],
    );
    await db.query(
      "insert into job_receive_records(id,job_id,workspace_lines) values($1,$2,$3)",
      [
        id(840),
        id(846),
        JSON.stringify([
          {
            id: id(845),
            productId: id(6),
            orderItemId: plan.items[0].id,
            quantity: 2,
          },
        ]),
      ],
    );
    const secondPieces = [
      await stock(
        830,
        {
          salesOrder: order.id,
          salesOrderLine: id(812),
          receiptId: id(840),
          productionOrder: plan.id,
          productionOrderItem: plan.items[0].id,
          productionJob: id(846),
          outputId: id(845),
        },
        "reserved",
      ),
      await stock(
        831,
        {
          salesOrder: order.id,
          salesOrderLine: id(812),
          receiptId: id(840),
          productionOrder: plan.id,
          productionOrderItem: plan.items[0].id,
          productionJob: id(846),
          outputId: id(845),
        },
        "reserved",
      ),
    ].map((p) => ({ ...p, lineId: id(812) }));
    await assert.rejects(
      invoice(secondPieces, order.revision, randomUUID(), false, 1001),
      /advance_already_applied/,
    );
    const second = await invoice(
      secondPieces,
      order.revision,
      randomUUID(),
      false,
      1000,
    );
    assert.equal(
      (
        await db.query<any>("select document from sales_orders where id=$1", [
          order.id,
        ])
      ).rows[0].document.lines[1].invoiced,
      2,
    );
    assert.notEqual(
      first.result.sale_id,
      second.result.sale_id,
      "Partial invoices are distinct immutable documents",
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from sales_handovers where visit_id=$1",
          [second.visit.id],
        )
      ).rows[0].n,
      0,
      "Physical receipt and invoice do not imply handover",
    );
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select sum(amount) n from sales_order_advance_allocations where advance_id=$1",
            [advanceId],
          )
        ).rows[0].n,
      ),
      3000,
      "3000 source advance allocated only once as 2000 + 1000",
    );
    const progress = (
      await db.query<any>(
        "select sales_v2_order_invoice_page($1,$2,$3,$4,$5,0) result",
        [id(1), id(2), id(3), id(9), order.id],
      )
    ).rows[0].result;
    assert.equal(
      progress.total,
      5250,
      "Only original SO portions, not the unrelated extra item",
    );
    assert.equal(progress.quantity, 5);
    assert.equal(
      progress.handed,
      0,
      "Unrelated take-now item is not order handover",
    );
    assert.equal(progress.containsUnrelatedItems, true);
    assert.equal(progress.next, null);
    assert.match(progress.snapshot, /^[a-f0-9]{32}$/);
    assert.equal(progress.invoices.length, 2);
    const firstProgress = progress.invoices.find(
      (v: any) => v.id === first.visit.id,
    );
    assert.equal(firstProgress.amount, 3150);
    assert.equal(firstProgress.invoiceTotal, 4200);
    assert.equal(firstProgress.advance, 2000);
    assert.equal(firstProgress.invoiceAdvance, 2000);
    assert.equal(firstProgress.invoiceCredit, 0);
    assert.deepEqual(firstProgress.methods, [{ method: "UPI", amount: 2200 }]);
    assert.equal(
      progress.invoices.find((v: any) => v.id === second.visit.id).advance,
      1000,
    );
    const handoverRevision = (
      await db.query<any>("select revision from sales_visits where id=$1", [
        first.visit.id,
      ])
    ).rows[0].revision;
    const handoverEvent = randomUUID(),
      handoverPayload = {
        requestHash: randomUUID(),
        lines: allocations.map((a: any) => ({
          id: a.invoice_line_id,
          quantity: 1,
        })),
        handover: {
          version: 1,
          method: "Collected at counter",
          recipient: "Fictional customer",
          orderId: order.id,
        },
      };
    const handover = (payload: any, event = randomUUID()) =>
      db.query<any>(
        "select sales_visit_command($1,$2,$3,$4,$5,$6,'handover','{}',$7,'{}',true) result",
        [id(1), id(2), id(9), first.visit.id, handoverRevision, event, payload],
      );
    await assert.rejects(
      handover({
        ...handoverPayload,
        handover: { ...handoverPayload.handover, recipient: "" },
      }),
      /verify_physical_handover_details/,
    );
    await assert.rejects(
      handover({
        ...handoverPayload,
        lines: [handoverPayload.lines[0], handoverPayload.lines[0]],
      }),
      /verify_physical_handover_details/,
    );
    await assert.rejects(
      handover({
        ...handoverPayload,
        handover: { ...handoverPayload.handover, orderId: randomUUID() },
      }),
      /handover_original_order_items_required/,
    );
    const custodyBefore = (
      await db.query<any>(
        "select (select count(*) from sale_entries)::int invoices,(select count(*) from sales_receipts)::int receipts,(select count(*) from accounting_transactions)::int money,(select count(*) from inventory_movements)::int movements",
      )
    ).rows[0];
    const handed = (await handover(handoverPayload, handoverEvent)).rows[0]
      .result;
    assert.deepEqual(
      (await handover(handoverPayload, handoverEvent)).rows[0].result,
      handed,
      "Exact handover replay precedes stale revision guard",
    );
    await assert.rejects(
      handover(
        {
          ...handoverPayload,
          requestHash: randomUUID(),
          handover: {
            ...handoverPayload.handover,
            recipient: "Different person",
          },
        },
        handoverEvent,
      ),
      /operation_payload_changed/,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from sale_entries)::int invoices,(select count(*) from sales_receipts)::int receipts,(select count(*) from accounting_transactions)::int money,(select count(*) from inventory_movements)::int movements",
        )
      ).rows[0],
      custodyBefore,
      "Handover creates no second invoice, receipt, financial posting or stock movement",
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select payload->'handover' confirmation from sales_visit_events where id=$1",
          [handoverEvent],
        )
      ).rows[0].confirmation,
      handoverPayload.handover,
    );
    assert.equal(
      (
        await db.query<any>(
          "select sales_v2_order_invoice_page($1,$2,$3,$4,$5,0) result",
          [id(1), id(2), id(3), id(9), order.id],
        )
      ).rows[0].result.handed,
      3,
    );
    const account = (
      await db.query<any>(
        "select party_account_read($1,$2,$3,$4,$5,'customer',0) result",
        [id(1), id(2), id(3), id(9), id(200)],
      )
    ).rows[0].result;
    assert.equal(account.summary.unappliedAdvance, 0);
    assert.equal(
      account.summary.actualCollected,
      6300,
      "Advance receipt + later cash = total, never duplicate advance allocations",
    );
    // Deterministic fixture recorded-at times. The production read never
    // rewrites dates or derives past balances from later advances.
    await db.query(
      "update sales_order_advances set created_at='2026-11-03T10:00:00Z' where id=$1",
      [advanceId],
    );
    await db.query(
      "update sales_order_advance_allocations set created_at=case when visit_id=$1 then '2026-11-10T10:00:00Z'::timestamptz else '2026-11-11T10:00:00Z'::timestamptz end where advance_id=$2",
      [first.visit.id, advanceId],
    );
    const ledger = async () =>
      (
        await db.query<any>(
          "select sales_v2_order_advance_page($1,$2,$3,$4,$5,0) result",
          [id(1), id(2), id(3), id(9), order.id],
        )
      ).rows[0].result;
    const originalLedger = await ledger();
    assert.equal(originalLedger.received, 3000);
    assert.equal(originalLedger.applied, 3000);
    assert.equal(originalLedger.remaining, 0);
    assert.deepEqual(
      originalLedger.events.map((e: any) => [
        e.kind,
        e.amount,
        e.remainingAfter,
      ]),
      [
        ["received", 3000, 3000],
        ["applied", 2000, 1000],
        ["applied", 1000, 0],
      ],
    );
    assert.equal(originalLedger.events[1].ready, 3);
    assert.equal(originalLedger.events[1].custom, 0);
    assert.equal(originalLedger.events[2].custom, 2);
    order = (
      await db.query<any>("select document from sales_orders where id=$1", [
        order.id,
      ])
    ).rows[0].document;
    const laterAdvance = randomUUID(),
      beforeLate = (
        await db.query<any>(
          "select sales_v2_order_fulfilment($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), order.id],
        )
      ).rows[0].result;
    await fulfil(
      {
        ...advanceRequest,
        revision: beforeLate.revision,
        amount: 500,
        date: "2026-11-12",
      },
      laterAdvance,
    );
    const laterLedger = await ledger();
    assert.equal(laterLedger.remaining, 500);
    assert.deepEqual(
      laterLedger.events.slice(0, 3),
      originalLedger.events,
      "A later receipt cannot inflate an earlier invoice's remaining advance",
    );
    assert.notEqual(laterLedger.snapshot, originalLedger.snapshot);
    const grants = (
      await db.query<any>(
        "select has_table_privilege('authenticated','sales_order_invoice_allocations','select') readable,has_function_privilege('service_role','sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)','execute') bypass",
      )
    ).rows[0];
    assert.equal(grants.readable, false);
    assert.equal(grants.bypass, false);
    // Source finished goods: actual durable Purchase receipt, no duplicate
    // Production receipt and no implied stock hold on reference matching.
    order = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [
          id(1),
          id(2),
          id(9),
          id(3),
          randomUUID(),
          {
            ...doc,
            id: id(890),
            lines: [
              {
                ...doc.lines[1],
                id: id(891),
                quantity: 1,
                fulfilment: "Source",
              },
            ],
          },
        ],
      )
    ).rows[0].result.order;
    await db.query(
      "insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id) values($1,$2,'Actual sourced garment','EX-LH48','EX-LH48','active',$3)",
      [id(895), id(2), id(3)],
    );
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(2),
      id(895),
      { ...profile, id: id(896) },
    ]);
    const purchased = (
      await db.query<any>(
        "select commit_purchase_inward($1,$2,$3,$4,'FICTIONAL-SOURCE','2026-11-10',100,0,100,true,$5) result",
        [
          id(2),
          id(9),
          id(3),
          id(4),
          JSON.stringify([
            {
              product_id: id(895),
              location_id: id(5),
              quantity: 1,
              rate: 100,
              unit: "pcs",
              sku: "EX-LH48",
              internal_code: "EX-LH48",
              raw_description: "Actual received garment",
              line_total: 100,
              physical_identity: true,
            },
          ]),
        ],
      )
    ).rows[0].result;
    const physical = (
      await db.query<any>(
        "select * from inventory_units where metadata->>'purchaseId'=$1",
        [purchased.purchaseId],
      )
    ).rows[0];
    await db.query(
      "insert into item_design_colours(business_id,product_id,name,created_by) values($1,$2,'Navy',$3)",
      [id(1), id(895), id(9)],
    );
    await assert.rejects(
      fulfil({
        action: "matchPurchase",
        lineId: id(891),
        stockId: physical.id,
        barcode: physical.barcode,
        stockRevision: 0,
        acknowledged: true,
      }),
      /physical_purchase_receipt_required/,
      "An unreceipted ledger purchase cannot fulfil an SO",
    );
    await db.query(
      "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','received',$5)",
      [id(1), id(892), id(2), purchased.purchaseId, id(9)],
    );
    const sourceOp = randomUUID(),
      sourceRequest = {
        action: "matchPurchase",
        lineId: id(891),
        stockId: physical.id,
        barcode: physical.barcode,
        stockRevision: 0,
        acknowledged: true,
      };
    const matched = await fulfil(sourceRequest, sourceOp);
    assert.deepEqual(await fulfil(sourceRequest, sourceOp), matched);
    assert.equal(
      (
        await db.query<any>("select status from inventory_units where id=$1", [
          physical.id,
        ])
      ).rows[0].status,
      "in_stock",
      "Matching is not implicit reservation",
    );
    assert.equal(
      (
        await db.query<any>(
          "select source_snapshot,actual_snapshot from sales_order_source_matches where id=$1",
          [sourceOp],
        )
      ).rows[0].source_snapshot.code,
      "REF-LH12",
    );
    await invoice([
      {
        stockId: physical.id,
        barcode: physical.barcode,
        revision: 0,
        quantity: 1,
        lineId: id(891),
        productId: id(895),
        code: "EX-LH48",
      },
    ]);
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from sales_order_invoice_allocations where order_id=$1",
          [order.id],
        )
      ).rows[0].n,
      1,
      "A Source line uses Purchase-origin stock without a Production job",
    );
    if (db.native) {
      await db.query("insert into user_profiles values($1,$2,'owner')", [
        id(851),
        id(1),
      ]);
      const demand = {
        ...doc,
        id: id(880),
        lines: [{ ...doc.lines[0], id: id(881), quantity: 1 }],
      };
      order = (
        await db.query<any>(
          "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
          [id(1), id(2), id(9), id(3), randomUUID(), demand],
        )
      ).rows[0].result.order;
      const piece = { ...(await stock(884)), lineId: id(881) };
      const race = await Promise.allSettled([
        invoice([piece], order.revision, randomUUID(), false, 0, id(9)),
        invoice([piece], order.revision, randomUUID(), false, 0, id(851)),
      ]);
      assert.equal(
        race.filter((r) => r.status === "fulfilled").length,
        1,
        "Two real actors cannot consume the same barcode / SO demand",
      );
      assert.equal(
        (
          await db.query<any>(
            "select count(*) n from sales_order_invoice_allocations where order_id=$1",
            [order.id],
          )
        ).rows[0].n,
        1,
      );
    }
    console.log(
      "PASS Sales V2 fulfilment: demand-only save, exact explicit holds/replay/stale guards, together 3/5 blocked, partial 3 then received 2 with PRD/JR lineage, unrelated extra line, separate handovers, 3000 advance as 2000+1000 without duplicate cash, immutable invoices and revoked legacy bypass." +
        (db.native ? " Native two-actor barcode / SO conflict passed." : ""),
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
