/** Fictional immutable SQL sources and real authenticated HTTP projection.
 * This tests the new read contract, not execution of a supplier receipt. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { readFulfilmentSource } from "../lib/threadflo/sales-fulfilment-source";
const connection = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(connection),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(token && ["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    const customer = randomUUID(),
      orderId = randomUUID(),
      foreign = randomUUID(),
      lineId = randomUUID(),
      purchase = randomUUID(),
      purchaseLine = randomUUID(),
      stock = randomUUID(),
      event = randomUUID(),
      product = randomUUID();
    const source = {
      id: lineId,
      kind: "custom",
      name: "Original saved request",
      code: "REF-LH12",
      colour: "Maroon",
      quantity: 1,
      unit: "pcs",
      estimatedRate: 8000,
      fulfilment: "Source",
      instructions: "Original full sleeves",
      instructionVersion: 1,
      invoiced: 0,
      cancelled: 0,
    };
    const order = {
      id: orderId,
      entity: id(4),
      reference: `SO-SOURCE-${orderId}`,
      revision: 1,
      status: "open",
      customer: { id: customer, name: "Fictional source owner", phone: "" },
      neededBy: "",
      lines: [
        {
          ...source,
          instructions: "Later current instructions",
          instructionVersion: 2,
        },
      ],
    };
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Fictional source owner','')",
      [customer, id(3)],
    );
    await db.query(
      "insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id) values($1,$2,'Fictional actual source garment','EX-LH48','EX-LH48','active',$3)",
      [product, id(3), id(4)],
    );
    for (const current of [orderId, foreign])
      await db.query(
        "insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by) values($1,$2,$3,$4,$5,$6,1,'open',$7,$8)",
        [
          current,
          id(2),
          id(3),
          id(4),
          customer,
          `SO-SOURCE-${current}`,
          { ...order, id: current },
          id(1),
        ],
      );
    await db.query(
      "insert into purchase_entries(id,business_group_id,company_entity_id,invoice_number,status,created_by) values($1,$2,$3,'FICTIONAL-READ-SOURCE','posted',$4)",
      [purchase, id(3), id(4), id(1)],
    );
    await db.query(
      "insert into purchase_line_items(id,purchase_entry_id,product_id,raw_description,quantity,unit) values($1,$2,$3,'Actual source fixture',1,'pcs')",
      [purchaseLine, purchase, product],
    );
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,sku,metadata) values($1,$2,$3,$4,1,'in_stock','EX-LH48',$5)",
      [
        stock,
        product,
        id(4),
        id(5),
        { unit: "pcs", purchaseId: purchase, purchaseLineId: purchaseLine },
      ],
    );
    for (const [current, operation] of [
      [orderId, event],
      [foreign, randomUUID()],
    ]) {
      await db.query(
        "insert into sales_order_fulfilment_operations(id,business_id,order_id,actor_id,request,result) values($1,$2,$3,$4,'{}','{}')",
        [operation, id(2), current, id(1)],
      );
      await db.query(
        "insert into sales_order_source_matches(id,business_id,company_entity_id,order_id,line_id,order_revision,stock_id,purchase_id,purchase_line_id,source_snapshot,actual_snapshot,created_by) values($1,$2,$3,$4,$5,1,$6,$7,$8,$9,$10,$11)",
        [
          operation,
          id(2),
          id(4),
          current,
          lineId,
          stock,
          purchase,
          purchaseLine,
          source,
          { stockId: stock, productId: product, location: id(5) },
          id(1),
        ],
      );
    }
    const headers = {
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const read = async (actor = true, entity = id(4), order = orderId) => {
      const response = await fetch(
        `${base}/api/sales/fulfilment?${new URLSearchParams({ entity, order })}`,
        { headers: actor ? headers : {} },
      );
      return { status: response.status, body: await response.json() };
    };
    const before = (
      await db.query(
        "select md5(document::text) document,(select quantity from inventory_units where id=$2) quantity,(select count(*) from accounting_transactions)::int money,(select count(*) from inventory_movements)::int stock from sales_orders where id=$1",
        [orderId, stock],
      )
    ).rows[0];
    const response = await read();
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const verified = readFulfilmentSource(response.body, orderId, id(4));
    assert.equal(verified.sourceMatches?.length, 1);
    assert.equal(verified.sourceMatches![0].id, event);
    assert.equal(
      verified.sourceMatches![0].source.instructions,
      "Original full sleeves",
    );
    assert.equal(verified.sourceMatches![0].purchaseId, purchase);
    assert.equal(verified.sourceMatches![0].purchaseLineId, purchaseLine);
    assert.equal(
      verified.order.lines[0].instructions,
      "Later current instructions",
    );
    await db.query(
      "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','received',$5)",
      [id(2), randomUUID(), id(3), purchase, id(1)],
    );
    const prefix = `FICTIONAL-UNAVAILABLE-${orderId}`;
    for (let index = 0; index < 25; index++)
      await db.query(
        "insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,sku,barcode,metadata) values($1,$2,$3,$4,0,'sold','EX-LH47',$5,$6)",
        [
          randomUUID(),
          product,
          id(4),
          id(5),
          `${prefix}-${index}`,
          { unit: "pcs", purchaseId: purchase, purchaseLineId: purchaseLine },
        ],
      );
    const unavailable = async (after?: string, actor = true) => {
      const response = await fetch(
        `${base}/api/sales/fulfilment?${new URLSearchParams({ entity: id(4), order: orderId, candidates: lineId, unavailable: "1", query: prefix, ...(after ? { after } : {}) })}`,
        { headers: actor ? headers : {} },
      );
      return { status: response.status, body: await response.json() };
    };
    const first = await unavailable();
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.pieces.length, 20);
    assert(
      first.body.pieces.every(
        (piece: { quantity: number }) => piece.quantity === 0,
      ),
    );
    const second = await unavailable(first.body.nextCursor);
    assert.equal(second.status, 200);
    assert.equal(second.body.pieces.length, 5);
    assert.equal(second.body.hasMore, false);
    assert.equal(
      new Set(
        [...first.body.pieces, ...second.body.pieces].map(
          (piece: { id: string }) => piece.id,
        ),
      ).size,
      25,
    );
    assert.equal((await unavailable(undefined, false)).status, 401);
    assert.equal((await read(false)).status, 401);
    assert.equal((await read(true, randomUUID())).status, 403);
    assert.notEqual((await read(true, id(4), randomUUID())).status, 200);
    await db.query(
      "update sales_order_source_matches set source_snapshot=$2 where id=$1",
      [event, { ...source, unit: null }],
    );
    assert.equal(
      (await read()).status,
      503,
      "Malformed saved source must not become an empty match or invented provenance",
    );
    await db.query(
      "update sales_order_source_matches set source_snapshot=$2 where id=$1",
      [event, source],
    );
    const after = (
      await db.query(
        "select md5(document::text) document,(select quantity from inventory_units where id=$2) quantity,(select count(*) from accounting_transactions)::int money,(select count(*) from inventory_movements)::int stock from sales_orders where id=$1",
        [orderId, stock],
      )
    ).rows[0];
    assert.deepEqual(after, before);
    console.log(
      "PASS actual local HTTP source-match projection: actor/entity/order scope, exact immutable Purchase/line/source IDs, foreign-order rows excluded, malformed source fail-closed, original order/stock/accounting unchanged.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
