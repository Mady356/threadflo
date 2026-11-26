/** Real localhost HTTP and native-PG fixture only. Does not apply migrations,
 * reset a database, contact hosted services, or write financial documents. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  loadOrderPiecePage,
  appendOrderPiecePage,
} from "../lib/threadflo/sales-order-pieces";
import { loadSalePieces } from "../lib/threadflo/sales-piece-source";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  parsed = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["localhost", "127.0.0.1"].includes(parsed.hostname) &&
    parsed.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(parsed.pathname),
);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    const product = randomUUID(),
      orderId = randomUUID(),
      lineId = randomUUID();
    await db.query(
      `insert into products select (jsonb_populate_record(null::products,to_jsonb(p)||jsonb_build_object('id',$1::uuid,'title','Fictional HTTP paged stock','sku',$1::text,'internal_code',$1::text,'barcode',$1::text,'metadata','{"unit":"pcs"}'::jsonb))).* from products p where p.id=$2`,
      [product, id(7)],
    );
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const fetcher = ((url: any, options: any = {}) =>
      fetch(base + String(url), {
        ...options,
        headers: { ...options.headers, ...headers },
      })) as typeof fetch;
    const createdResponse = await fetcher("/api/sales/orders", {
        method: "POST",
        body: JSON.stringify({
          entity: id(4),
          operation: randomUUID(),
          action: "save",
          order: {
            id: orderId,
            entity: id(4),
            revision: 0,
            customer: { id: id(6) },
            neededBy: "",
            lines: [
              {
                id: lineId,
                kind: "ready",
                productId: product,
                name: "Fictional HTTP paging",
                code: "HTTP-PAGE",
                colour: "HTTP Navy",
                size: "PH",
                quantity: 300,
                unit: "pcs",
                estimatedRate: 1000,
                fulfilment: "Ready",
                instructions: "",
              },
            ],
          },
        }),
      }),
      created = await createdResponse.json();
    assert.equal(createdResponse.status, 200, JSON.stringify(created));
    const stockIds = Array.from({ length: 205 }, () => randomUUID()).sort();
    await db.query(
      `insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,cost_price,metadata)
 select value::uuid,$2,1,$3,$4,'in_stock','FIC-HTTP-PAGE-'||value,1234,912345,'{"unit":"PCS","pieceColour":"HTTP Navy","pieceSize":"PH","physicalIdentityVersion":1,"privateWorkerCost":"PRIVATE-HTTP-PAGE"}'::jsonb from jsonb_array_elements_text($1::jsonb)`,
      [JSON.stringify(stockIds), product, id(4), id(5)],
    );
    const counters = async () =>
      (
        await db.query(
          `select (select count(*) from inventory_movements)::integer movements,(select count(*) from accounting_transactions)::integer money,(select count(*) from sales_order_fulfilment_operations)::integer operations,(select md5(document::text) from sales_orders where id=$1) document,(select md5(jsonb_agg(to_jsonb(u) order by u.id)::text) from inventory_units u where u.product_id=$2) stock`,
          [orderId, product],
        )
      ).rows[0];
    const before = await counters(),
      filters = {
        line: lineId,
        location: id(5),
        product,
        orderRevision: created.order.revision,
      },
      first = await loadOrderPiecePage(id(4), orderId, filters, { fetcher }),
      second = await loadOrderPiecePage(
        id(4),
        orderId,
        {
          ...filters,
          after: first.next!,
          snapshot: first.snapshot,
          fulfilmentRevision: first.fulfilmentRevision,
        },
        { fetcher },
      ),
      third = await loadOrderPiecePage(
        id(4),
        orderId,
        {
          ...filters,
          after: second.next!,
          snapshot: first.snapshot,
          fulfilmentRevision: first.fulfilmentRevision,
        },
        { fetcher },
      );
    assert.equal(first.pieces.length, 100);
    assert.equal(second.pieces.length, 100);
    assert.equal(third.pieces.length, 5);
    assert.deepEqual(
      appendOrderPiecePage(
        appendOrderPiecePage(first, second),
        third,
      ).pieces.map((p) => p.id),
      stockIds,
    );
    const barcode = `FIC-HTTP-PAGE-${stockIds[204]}`,
      scanned = await loadSalePieces(
        {
          pid: product,
          sourceSalesOrderId: orderId,
          sourceSalesOrderLineId: lineId,
          sourceSalesOrderRevision: created.order.revision,
        },
        id(4),
        id(5),
        { barcode, fetcher },
      );
    assert.deepEqual(
      scanned.pieces.map((p) => p.id),
      [stockIds[204]],
    );
    assert.equal(scanned.pieces[0].serialized, true);
    assert.equal(scanned.pieces[0].retailPreset, 1234);
    assert(
      !/912345|PRIVATE-HTTP-PAGE|cost_price|privateWorkerCost/.test(
        JSON.stringify(first),
      ),
    );
    const path = `/api/sales/fulfilment?entity=${id(4)}&order=${orderId}&pieces=1`;
    assert.equal((await fetcher(path + "&after=bad")).status, 400);
    assert.equal((await fetcher(path + `&after=${first.next}`)).status, 400);
    assert.equal((await fetcher(path + "&orderRevision=-1")).status, 400);
    assert.equal(
      (await fetcher(path + `&location=${randomUUID()}`)).status,
      503,
    );
    assert.equal((await fetcher(path + `&orderRevision=999`)).status, 503);
    assert.equal((await fetcher(path.replace(id(4), id(999)))).status, 403);
    assert.equal((await fetch(base + path)).status, 401);
    assert.deepEqual(
      await counters(),
      before,
      "Read-only HTTP paging/barcode/error paths do not mutate source stock/accounting/documents/operations",
    );
    console.log(
      "PASS actual HTTP/native PG order-piece paging:205 scoped actual rows100/100/5, original-SO barcode beyond200 through sharedloader, knownactualunit/serialized/receiptprice, no costleak or read-side writes; malformedcursor/missingsnapshot/stalerevision/location/scope/authfailclosed.",
    );
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
