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
    const ready = await stock(1820, 3);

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
    const single = await stock(1821);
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

    // 1. An order-linked checkout cannot be silently detached.
    const draft = visitFor([{ ...ready, lineId: id(1811) }]);
    await db.query(
      "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,revision) values($1,$2,$3,$4,$5,$6,$7,$8,'active',0)",
      [draft.id, id(1), id(2), id(3), id(5), id(200), id(9), draft],
    );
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
    const originalDraft = (await db.query<any>("select document from sales_visits where id=$1", [draft.id])).rows[0].document;
    for (const change of [
      (value: any) => { delete value.document.lines[0].sourceSalesOrderLineId; },
      (value: any) => { value.document.lines[0].sourceSalesOrderId = id(1899); },
    ]) {
      const changed = structuredClone(draft); change(changed);
      await assert.rejects(db.query("update sales_visits set document=$1 where id=$2", [changed, draft.id]), /order_invoice_source_changed/);
      assert.deepEqual((await db.query<any>("select document from sales_visits where id=$1", [draft.id])).rows[0].document, originalDraft);
    }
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
    const matchedHistory = (await db.query<any>("select to_jsonb(m) value from sales_order_source_matches m where stock_id=$1",[piece.id])).rows[0].value;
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
    assert.deepEqual((await db.query<any>("select to_jsonb(m) value from sales_order_source_matches m where stock_id=$1",[piece.id])).rows[0].value,matchedHistory,"Invoicing and rejected unmatch preserve original source evidence");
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
    const lookup = async (barcode: string, actor = id(9), lineId = id(1831)) => (await db.query<any>(
      "select sales_v2_ready_barcode_lookup($1,$2,$3,$4,$5,$6,$7) result",
      [id(1),id(2),id(3),actor,order.id,lineId,barcode])).rows[0].result;
    const snapshot = async () => {
      const tables = (await db.query<any>("select tablename from pg_tables where schemaname='public' and (tablename like 'sales_%' or tablename like 'sale_%' or tablename like 'purchase_%' or tablename in ('inventory_units','accounting_transactions')) order by tablename")).rows;
      return Promise.all(tables.map(async ({tablename}) => ({table:tablename,rows:(await db.query<any>(`select coalesce(jsonb_agg(row order by row::text),'[]') value from (select to_jsonb(t) row from ${tablename} t) rows`)).rows[0].value})));
    };
    const lookupRights = (await db.query<any>("select has_function_privilege('anon','sales_v2_ready_barcode_lookup(uuid,uuid,uuid,uuid,uuid,uuid,text)','execute') anon,has_function_privilege('authenticated','sales_v2_ready_barcode_lookup(uuid,uuid,uuid,uuid,uuid,uuid,text)','execute') client,has_function_privilege('service_role','sales_v2_ready_barcode_lookup(uuid,uuid,uuid,uuid,uuid,uuid,text)','execute') server")).rows[0];
    assert.deepEqual(lookupRights,{anon:false,client:false,server:true});
    const beforeRead = await snapshot();
    const found = await lookup(last.barcode);
    assert.equal(found.status,"exact_match");
    assert.equal(found.piece.id,last.id);
    assert.equal(found.piece.name,"Bulk kurta");
    assert.equal(found.piece.colour,"Navy");
    assert.equal(found.piece.quantity,1);
    assert.equal(found.piece.location_id,id(5));
    assert(!JSON.stringify(found).includes("cost_price"));
    assert.equal((await lookup("not-a-barcode")).status,"not_found");
    await assert.rejects(lookup(last.barcode,id(1999)),/customer_scope_denied/);
    assert.deepEqual(await snapshot(),beforeRead,"Barcode lookup must be read only across Sales, stock, Purchase and accounting records");
    await db.query("insert into company_entities(id,business_group_id,name) values($1,$2,'Other branch')",[id(1870),id(2)]);
    await db.query("insert into inventory_locations(id,company_entity_id,location_type) values($1,$2,'store')",[id(1871),id(1870)]);
    await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,metadata) values($1,$2,1,$3,$4,'in_stock','OTHER-BRANCH',$5)",[id(1872),id(1896),id(1870),id(1871),{pieceColour:"Navy"}]);
    assert.equal((await lookup("OTHER-BRANCH")).status,"not_found");
    await db.query("insert into businesses(id) values($1)",[id(1874)]);
    await db.query("insert into business_groups(id,auth_business_id) values($1,$2)",[id(1875),id(1874)]);
    await db.query("insert into company_entities(id,business_group_id,name) values($1,$2,'Other business')",[id(1876),id(1875)]);
    await db.query("insert into inventory_locations(id,company_entity_id,location_type) values($1,$2,'store')",[id(1877),id(1876)]);
    await db.query("insert into products(id,business_group_id,title,status,current_entity_id) values($1,$2,'Foreign private article','active',$3)",[id(1878),id(1875),id(1876)]);
    await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,metadata,cost_price) values($1,$2,1,$3,$4,'in_stock','OTHER-BUSINESS',$5,999)",[id(1879),id(1878),id(1876),id(1877),{pieceColour:"Navy"}]);
    assert.deepEqual(await lookup("OTHER-BUSINESS"),{version:1,status:"not_found"});
    await db.query("update inventory_units set metadata=metadata||$2 where id=$1",[last.id,{"pieceColour":"Red"}]);
    assert.equal((await lookup(last.barcode)).status,"not_eligible");
    await db.query("update inventory_units set metadata=metadata||$2 where id=$1",[last.id,{"pieceColour":"Navy","pieceRevision":1}]);
    const duplicateStock = id(1873);
    await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,metadata) values($1,$2,1,$3,$4,'in_stock',$5,$6)",[duplicateStock,id(1896),id(3),id(5),last.barcode,{pieceColour:"Navy"}]);
    assert.equal((await lookup(last.barcode)).reason,"barcode_not_unique");
    await db.query("delete from inventory_units where id=$1",[duplicateStock]);
    for(const metadata of [{condition:"damaged"},{ownership:"customer"},{inventoryStage:"wip"}]) {
      await db.query("update inventory_units set metadata=metadata||$2 where id=$1",[last.id,metadata]);
      assert.equal((await lookup(last.barcode)).status,"unavailable");
      await db.query("update inventory_units set metadata=metadata-$2 where id=$1",[last.id,Object.keys(metadata)[0]]);
    }
    await db.query("update inventory_units set status='sold' where id=$1",[last.id]);
    assert.equal((await lookup(last.barcode)).status,"unavailable");
    await db.query("update inventory_units set status='in_stock' where id=$1",[last.id]);
    assert.equal((await lookup(last.barcode,id(9),id(1812))).status,"not_eligible","Source fulfilment cannot be bypassed by ready barcode");
    const beforeStale = await snapshot();
    const request = {action:"reserve",pieces:[{stockId:last.id,barcode:last.barcode,quantity:1,revision:0,lineId:id(1831)}]};
    await assert.rejects(fulfil(request),/exact_piece_changed_or_reserved/);
    assert.deepEqual(await snapshot(),beforeStale,"Stale reserve is atomic");
    request.pieces[0].revision=1;
    await assert.rejects(fulfil({...request,pieces:[...request.pieces,...request.pieces]}),/exact_reservation_pieces_required/);
    assert.deepEqual(await snapshot(),beforeStale,"Duplicate selection is atomic");
    await db.query("update inventory_units set status='reserved',metadata=metadata||jsonb_build_object('reservation','OTHER') where id=$1",[last.id]);
    assert.equal((await lookup(last.barcode)).status,"unavailable");
    await db.query("update inventory_units set status='in_stock',metadata=metadata-'reservation' where id=$1",[last.id]);
    assert.equal((await lookup(last.barcode)).status,"exact_match");
    const held = await fulfil({
      action: "reserve",
      pieces: [
        {
          stockId: last.id,
          barcode: last.barcode,
          quantity: 1,
          revision: 1,
          lineId: id(1831),
        },
      ],
    });
    assert.equal(
      held.reservations[0].stock_id,
      last.id,
      "Exact-lot command is not page-limited; only the read list is capped",
    );

    await db.query("select append_item_tax_profile($1,$2,$3,null)",[id(2),id(1896),{...profile,id:id(1898)}]);
    const bulkVisit = visitFor([{stockId:last.id,barcode:last.barcode,lineId:id(1831),productId:id(1896)}]);
    bulkVisit.document.lines[0].stockRevision=1;
    bulkVisit.document.lines[0].tax_profile=JSON.stringify({...profile,id:id(1898)});
    bulkVisit.document.taxSnapshot=saleTax(bulkVisit.document).snapshot!;
    await confirm(bulkVisit);
    assert.equal(Number((await db.query<any>("select quantity from inventory_units where id=$1",[last.id])).rows[0].quantity),0);
    assert.equal(Number((await db.query<any>("select quantity from sales_order_invoice_allocations where order_id=$1 and line_id=$2",[order.id,id(1831)])).rows[0].quantity),1);
    assert.equal((await db.query<any>("select status from sales_order_reservations where stock_id=$1",[last.id])).rows[0].status,"invoiced");
    assert.equal((await lookup(last.barcode)).status,"not_eligible");

    await saveOrder(1880,[line(1881,{quantity:2})]);
    const duplicateHeld=await stock(1882);
    const holdAgain={action:"reserve",pieces:[{...duplicateHeld,quantity:1,revision:0,lineId:id(1881)}]};
    await fulfil(holdAgain);
    const beforeDuplicateHold=await snapshot();
    await assert.rejects(fulfil(holdAgain,1),/exact_piece_already_held/);
    assert.deepEqual(await snapshot(),beforeDuplicateHold,"A new operation cannot reserve the same held piece twice");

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
      const refusal = race.find((r) => r.status === "rejected") as PromiseRejectedResult;
      assert.match(refusal.reason.message,/order_revision_changed/);
      const balances = (await db.query<any>("select quantity from inventory_units where id=any($1) order by quantity",[[a.stockId,b.stockId]])).rows.map(row=>Number(row.quantity));
      assert.deepEqual(balances,[0,2],"Only one competing stock lot is deducted");
      const current = (await db.query<any>("select document from sales_orders where id=$1",[order.id])).rows[0].document;
      assert.equal(current.lines[0].invoiced,2);
      assert.equal(current.lines[0].quantity-current.lines[0].invoiced-current.lines[0].cancelled,0);
    }
    console.log(
      "PASS Sales V2 / Sales A parity: unit + whole-piece + lot-unit guards, remaining and duplicate-lot caps, no silent order detach, stale/second final invoice rejected, matches immutable, read-only scoped barcode lookup, exact lot reserve and invoice beyond the 200-row read page; stale and duplicate selections atomic." +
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
