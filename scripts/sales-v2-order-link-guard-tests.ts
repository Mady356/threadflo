/** Sales-only adapted port of PR35 5344381b8c976ce0765ae44dc52c4ae00e10fc2b.
 * Current spelling aliases and partial-lot semantics are retained; no Vision or
 * production-security code is installed. Same assertions run in PGlite/native.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
/** Superseded Sales A (#16) guarantees, encoded against the authoritative
 * Sales V2 model. #16's own tables/commands are never installed here. */
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    await db.exec(
      "create table order_invoice_unit_probe(source_snapshot jsonb,quantity numeric);create trigger order_invoice_unit_probe before insert on order_invoice_unit_probe for each row execute function public.sales_v2_order_invoice_quantity_guard();create table source_unit_probe(source_snapshot jsonb,purchase_line_id uuid);create trigger source_unit_probe before insert on source_unit_probe for each row execute function public.sales_v2_source_match_quantity_unit_guard();",
    );
    const unitLine = (
      await db.query<{ id: string }>(
        "insert into purchase_line_items(unit) values('pcs') returning id",
      )
    ).rows[0].id;
    for (const unit of ["PC", "pieces", "sets"])
      await assert.rejects(
        db.query("insert into order_invoice_unit_probe values($1,0.5)", [
          { unit },
        ]),
        /whole_order_pieces_required/,
      );
    for (const unit of ["metres", "meters", "KGS", "litres", " LTR "])
      await db.query("insert into order_invoice_unit_probe values($1,0.5)", [
        { unit },
      ]);
    for (const unit of [null, "", "   "]) {
      await assert.rejects(
        db.query("insert into order_invoice_unit_probe values($1,1)", [
          { unit },
        ]),
        /order_unit_unclassified/,
      );
      await db.query("update purchase_line_items set unit='pcs' where id=$1", [
        unitLine,
      ]);
      await assert.rejects(
        db.query("insert into source_unit_probe values($1,$2)", [
          { unit },
          unitLine,
        ]),
        /order_unit_unclassified/,
      );
      await db.query("update purchase_line_items set unit=$1 where id=$2", [
        unit,
        unitLine,
      ]);
      await assert.rejects(
        db.query("insert into source_unit_probe values($1,$2)", [
          { unit: "pcs" },
          unitLine,
        ]),
        /order_unit_unclassified/,
      );
    }
    for (const [requested, actual] of [
      ["pieces", "PCS"],
      ["m", "metres"],
      ["kg", "KGS"],
      ["l", "litres"],
      ["set", "sets"],
    ]) {
      await db.query("update purchase_line_items set unit=$1 where id=$2", [
        actual,
        unitLine,
      ]);
      await db.query("insert into source_unit_probe values($1,$2)", [
        { unit: requested },
        unitLine,
      ]);
    }
    for (const [requested, actual] of [
      ["pcs", "m"],
      ["kg", "g"],
      ["set", "pcs"],
    ]) {
      await db.query("update purchase_line_items set unit=$1 where id=$2", [
        actual,
        unitLine,
      ]);
      await assert.rejects(
        db.query("insert into source_unit_probe values($1,$2)", [
          { unit: requested },
          unitLine,
        ]),
        /order_match_unit_changed/,
      );
    }
    const guards = (
      await db.query<{
        name: string;
        definer: boolean;
        anon: boolean;
        authenticated: boolean;
      }>(
        "select p.proname name,p.prosecdef definer,has_function_privilege('anon',p.oid,'EXECUTE') anon,has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated from pg_proc p where p.proname=any($1) order by p.proname",
        [
          [
            "sales_v2_order_invoice_quantity_guard",
            "sales_v2_source_match_quantity_unit_guard",
            "sales_v2_order_link_immutable_guard",
          ],
        ],
      )
    ).rows;
    assert.equal(guards.length, 3);
    assert(
      guards.every((row) => !row.definer && !row.anon && !row.authenticated),
      "Internal guards remain INVOKER without client execution grants",
    );
    const snapshot = () =>
      Promise.all(
        [
          "sales_visits",
          "sales_visit_events",
          "sales_receipts",
          "sale_entries",
          "sale_line_items",
          "inventory_units",
          "inventory_movements",
          "accounting_transactions",
          "sales_order_invoice_allocations",
        ].map(async (table) => ({
          table,
          rows: (
            await db.query<{ rows: unknown }>(
              `select coalesce(jsonb_agg(row order by row::text),'[]') rows from(select to_jsonb(t) row from public.${table} t) records`,
            )
          ).rows[0].rows,
        })),
      );
    const profile: TaxProfile = {
      id: id(1801),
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
    const line = (n: number, extra: Record<string, unknown>) => ({
      id: id(n),
      kind: "ready",
      productId: id(6),
      name: "Cotton kurta",
      code: "CK18",
      colour: "Navy",
      quantity: 2,
      unit: "pcs",
      estimatedRate: 1050,
      fulfilment: "Ready",
      instructions: "",
      instructionVersion: 1,
      invoiced: 0,
      cancelled: 0,
      ...extra,
    });
    let order: any;
    async function saveOrder(n: number, lines: unknown[]) {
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
              id: id(n),
              entity: id(3),
              revision: 0,
              status: "open",
              customer: { id: id(200) },
              neededBy: "",
              lines,
            },
          ],
        )
      ).rows[0].result.order;
      await db.query(
        "update sales_orders set created_at='2026-11-01' where id=$1",
        [order.id],
      );
      return order;
    }
    async function fulfil(request: Record<string, unknown>, revision = 0) {
      return (
        await db.query<any>(
          "select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7) result",
          [
            id(1),
            id(2),
            id(3),
            id(9),
            order.id,
            randomUUID(),
            { orderRevision: order.revision, revision, ...request },
          ],
        )
      ).rows[0].result;
    }
    async function stock(n: number, quantity = 1, product = id(6)) {
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata,barcode) values($1,$2,$3,$4,$5,'in_stock',$6,$7)",
        [
          id(n),
          product,
          quantity,
          id(3),
          id(5),
          { pieceColour: "Navy" },
          `FICTIONAL-${n}`,
        ],
      );
      return { stockId: id(n), barcode: `FICTIONAL-${n}` };
    }
    type Pick = {
      stockId: string;
      barcode: string;
      lineId: string;
      qty?: number;
      unit?: string;
      productId?: string;
    };
    function visitFor(chosen: Pick[], revision = order.revision) {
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
          code: "CK18",
          qty: p.qty ?? 1,
          unit: p.unit || "pcs",
          rate: 1050,
          stockId: p.stockId,
          stockBarcode: p.barcode,
          stockRevision: 0,
          pieceColour: "Navy",
          tax_profile: JSON.stringify(
            p.productId === id(1895) ? { ...profile, id: id(1897) } : profile,
          ),
          handover: "Collect later",
          sourceSalesOrderId: order.id,
          sourceSalesOrderLineId: p.lineId,
          sourceSalesOrderRevision: revision,
          sourceMatchAcknowledged: true,
        })),
      };
      // Tax review is computed on whole pieces; crafted unit/quantity input then
      // reaches the database boundary unchanged.
      document.taxSnapshot = saleTax({
        ...document,
        lines: document.lines.map((l) => ({
          ...l,
          qty: Math.ceil(Number(l.qty)),
          unit: "pcs",
        })),
      }).snapshot!;
      assert(document.taxSnapshot, "tax review failed");
      return { id: document.id, status: "active", revision: 0, document };
    }
    async function confirm(visit: ReturnType<typeof visitFor>, actor = id(9)) {
      const event = randomUUID(),
        t = voucherTotalsFromTax(visit.document, visit.document.taxSnapshot!);
      return (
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
              payments: [{ id: event, amount: t.net, mode: "UPI" }],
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
    }
    const allocated = async () =>
      (
        await db.query<any>(
          "select count(*)::int n from sales_order_invoice_allocations where order_id=$1",
          [order.id],
        )
      ).rows[0].n;

    // Partial ready line (2 pcs) + Source line (1 pc).
    await saveOrder(1810, [
      line(1811, {}),
      line(1812, {
        kind: "custom",
        productId: "",
        name: "Custom kurta",
        code: "REF-LH12",
        quantity: 1,
        fulfilment: "Source",
      }),
    ]);
    await fulfil({ action: "preference", preference: "partial" });
    const ready = await stock(1820, 3),
      single = await stock(1821);
    const beforeRejectedInvoices = await snapshot();

    // 3. Unit family and whole pieces.
    await assert.rejects(
      confirm(visitFor([{ ...ready, lineId: id(1811), unit: "m" }])),
      /wrong_order_line/,
      "Invoice unit must match the order line unit",
    );
    await assert.rejects(
      confirm(visitFor([{ ...ready, lineId: id(1811), qty: 0.5 }])),
      /whole_order_pieces_required/,
      "Piece-unit order lines invoice whole pieces only",
    );
    // 2. Invoice never exceeds remaining demand or the exact actual lot.
    await assert.rejects(
      confirm(visitFor([{ ...ready, lineId: id(1811), qty: 3 }])),
      /order_delivery_or_quantity_changed/,
      "Invoice cannot exceed remaining demand",
    );
    await assert.rejects(
      confirm(
        visitFor([
          { ...single, lineId: id(1811) },
          { ...single, lineId: id(1811) },
        ]),
      ),
      /insufficient_stock/,
      "One 1-piece lot cannot be invoiced twice in one invoice",
    );
    assert.equal(await allocated(), 0);
    assert.deepEqual(
      await snapshot(),
      beforeRejectedInvoices,
      "Rejected unit/fraction/excess/duplicate-lot invoice leaves financial, stock, source and event rows unchanged",
    );

    // 1. An order-linked checkout cannot be silently detached.
    const draft = visitFor([{ ...ready, lineId: id(1811) }]);
    await db.query(
      "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,revision) values($1,$2,$3,$4,$5,$6,$7,$8,'active',0)",
      [draft.id, id(1), id(2), id(3), id(5), id(200), id(9), draft],
    );
    const originalDraft = structuredClone(draft);
    const detached = structuredClone(draft) as any;
    delete detached.document.lines[0].sourceSalesOrderId;
    delete detached.document.lines[0].sourceSalesOrderLineId;
    await assert.rejects(
      db.query("update sales_visits set document=$1 where id=$2", [
        detached,
        draft.id,
      ]),
      /order_invoice_source_changed/,
      "A linked line cannot silently become an unrelated sale",
    );
    const moved = structuredClone(draft) as any;
    moved.document.lines[0].sourceSalesOrderLineId = id(1812);
    await assert.rejects(
      db.query("update sales_visits set document=$1 where id=$2", [
        moved,
        draft.id,
      ]),
      /order_invoice_source_changed/,
      "A linked line cannot move to another order line",
    );
    for (const mutation of [
      (value: any) => {
        delete value.document.lines[0].sourceSalesOrderLineId;
      },
      (value: any) => {
        value.document.lines[0].sourceSalesOrderId = id(1899);
      },
    ]) {
      const changed = structuredClone(draft);
      mutation(changed);
      await assert.rejects(
        db.query("update sales_visits set document=$1 where id=$2", [
          changed,
          draft.id,
        ]),
        /order_invoice_source_changed/,
      );
      assert.deepEqual(
        (
          await db.query<{ document: unknown }>(
            "select document from sales_visits where id=$1",
            [draft.id],
          )
        ).rows[0].document,
        originalDraft,
      );
    }
    const half = structuredClone(draft) as any;
    delete half.document.lines[0].sourceSalesOrderId;
    half.id = half.document.id = randomUUID();
    await assert.rejects(
      db.query(
        "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,revision) values($1,$2,$3,$4,$5,$6,$7,$8,'active',0)",
        [half.id, id(1), id(2), id(3), id(5), id(200), id(9), half],
      ),
      /order_invoice_source_missing/,
      "An order line id without its order is never accepted",
    );
    const removed = structuredClone(draft) as any;
    removed.document.lines = [];
    await db.query("update sales_visits set document=$1 where id=$2", [
      removed,
      draft.id,
    ]);
    // Explicitly removing a linked line from the cart remains allowed.
    await db.query("delete from sales_visits where id=$1", [draft.id]);

    // 3. Source match must keep the order line unit family.
    await db.query(
      "insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id) values($1,$2,'Actual sourced garment','EX-LH48','EX-LH48','active',$3)",
      [id(1895), id(2), id(3)],
    );
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(2),
      id(1895),
      { ...profile, id: id(1897) },
    ]);
    await db.query(
      "insert into item_design_colours(business_id,product_id,name,created_by) values($1,$2,'Navy',$3)",
      [id(1), id(1895), id(9)],
    );
    async function purchase(unit: string, reference: string) {
      const result = (
        await db.query<any>(
          "select commit_purchase_inward($1,$2,$3,$4,$5,'2026-11-10',100,0,100,true,$6) result",
          [
            id(2),
            id(9),
            id(3),
            id(4),
            reference,
            JSON.stringify([
              {
                product_id: id(1895),
                location_id: id(5),
                quantity: 1,
                rate: 100,
                unit,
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
      await db.query(
        "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','received',$5)",
        [id(1), randomUUID(), id(2), result.purchaseId, id(9)],
      );
      return (
        await db.query<any>(
          "select * from inventory_units where metadata->>'purchaseId'=$1",
          [result.purchaseId],
        )
      ).rows[0];
    }
    const metres = await purchase("m", "FICTIONAL-METRES");
    const match = (piece: any) =>
      fulfil(
        {
          action: "matchPurchase",
          lineId: id(1812),
          stockId: piece.id,
          barcode: piece.barcode,
          stockRevision: 0,
          acknowledged: true,
        },
        1,
      );
    await assert.rejects(
      match(metres),
      /order_match_unit_changed/,
      "A metre lot cannot fulfil a piece order line",
    );
    const piece = await purchase("Pcs", "FICTIONAL-PIECE");
    await match(piece);
    order = (
      await db.query<any>("select document from sales_orders where id=$1", [
        order.id,
      ])
    ).rows[0].document;

    // 4. Competing final invoices for one order commit exactly once.
    const second = await stock(1822, 2);
    const firstVisit = visitFor([{ ...ready, lineId: id(1811), qty: 2 }]),
      competing = visitFor([{ ...second, lineId: id(1811), qty: 2 }]);
    await confirm(firstVisit);
    await assert.rejects(
      confirm(competing),
      /order_revision_changed/,
      "Competing invoice prepared on the same order revision is rejected",
    );
    order = (
      await db.query<any>("select document from sales_orders where id=$1", [
        order.id,
      ])
    ).rows[0].document;
    await assert.rejects(
      confirm(visitFor([{ ...second, lineId: id(1811), qty: 2 }])),
      /order_delivery_or_quantity_changed/,
      "A refreshed second invoice cannot exceed now-zero remaining demand",
    );

    // 5. Matches are locked once invoiced (V2: no unmatch path at all).
    await confirm(
      visitFor([
        {
          stockId: piece.id,
          barcode: piece.barcode,
          lineId: id(1812),
          productId: id(1895),
        },
      ]),
    );
    order = (
      await db.query<any>("select document from sales_orders where id=$1", [
        order.id,
      ])
    ).rows[0].document;
    await assert.rejects(
      fulfil({ action: "unmatch", lineId: id(1812), stockId: piece.id }, 2),
      /invalid_fulfilment_action/,
    );
    const rights = (
      await db.query<any>(
        "select has_table_privilege('service_role','sales_order_source_matches','update') upd,has_table_privilege('service_role','sales_order_source_matches','delete') del,has_table_privilege('authenticated','sales_order_source_matches','insert') ins",
      )
    ).rows[0];
    assert.deepEqual(rights, { upd: false, del: false, ins: false });
    assert.equal(await allocated(), 2);

    // 6. Order stock path beyond the first page.
    await db.query(
      "insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id) values($1,$2,'Bulk kurta','BK1','BK1','active',$3)",
      [id(1896), id(2), id(3)],
    );
    await saveOrder(1830, [line(1831, { productId: id(1896), quantity: 1 })]);
    await db.query(
      "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata,barcode) select md5('lot'||n)::uuid,$1,1,$2,$3,'in_stock',jsonb_build_object('pieceColour','Navy'),'BULK-'||n from generate_series(1,205) n",
      [id(1896), id(3), id(5)],
    );
    const state = (
      await db.query<any>(
        "select sales_v2_order_fulfilment($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), order.id],
      )
    ).rows[0].result;
    const last = (
      await db.query<any>(
        "select id,barcode from inventory_units where product_id=$1 order by id desc limit 1",
        [id(1896)],
      )
    ).rows[0];
    assert.equal(state.hasMore, true);
    assert(!state.pieces.some((p: any) => p.id === last.id));
    const held = await fulfil({
      action: "reserve",
      pieces: [
        {
          stockId: last.id,
          barcode: last.barcode,
          quantity: 1,
          revision: 0,
          lineId: id(1831),
        },
      ],
    });
    assert.equal(
      held.reservations[0].stock_id,
      last.id,
      "Exact-lot command is not page-limited; only the read list is capped",
    );

    if (db.native) {
      await db.query(
        "insert into user_profiles values($1,$2,'owner') on conflict do nothing",
        [id(1851), id(1)],
      );
      await saveOrder(1840, [line(1841, {})]);
      const a = await stock(1842, 2),
        b = await stock(1843, 2);
      const race = await Promise.allSettled([
        confirm(visitFor([{ ...a, lineId: id(1841), qty: 2 }]), id(9)),
        confirm(visitFor([{ ...b, lineId: id(1841), qty: 2 }]), id(1851)),
      ]);
      assert.equal(
        race.filter((r) => r.status === "fulfilled").length,
        1,
        "Two final invoices on different lots for one order commit exactly once",
      );
      assert.equal(await allocated(), 1);
      const refusal = race.find(
        (result) => result.status === "rejected",
      ) as PromiseRejectedResult;
      assert.match(refusal.reason.message, /order_revision_changed/);
      assert.deepEqual(
        (
          await db.query<{ quantity: string }>(
            "select quantity from inventory_units where id=any($1) order by quantity",
            [[a.stockId, b.stockId]],
          )
        ).rows.map((row) => Number(row.quantity)),
        [0, 2],
        "Competing final invoices deduct exactly one lot",
      );
    }
    console.log(
      "PASS Sales V2 / Sales A parity: unit + whole-piece + lot-unit guards, remaining and duplicate-lot caps, no silent order detach, stale/second final invoice rejected, matches immutable, exact lot reserve beyond the 200-row read page." +
        (db.native ? " Native concurrent final-invoice race passed." : ""),
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
