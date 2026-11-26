/** Fictional real HTTP -> Sales validation -> isolated native PG. No hosted
 * access, fixture reset, real documents, AI calls, or direct financial writes. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  databaseUrl = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["localhost", "127.0.0.1"].includes(databaseUrl.hostname) &&
    databaseUrl.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(databaseUrl.pathname),
);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    const product = randomUUID();
    // Its own product pool makes unrelated earlier test stock unable to hide
    // the defect. Reuse only the reviewed fictional product's tax/master data.
    await db.query(
      `insert into products select (jsonb_populate_record(null::products,
       to_jsonb(p)||jsonb_build_object('id',$1::uuid,'title','Fictional mixed-order test',
        'sku',$1::text,'internal_code',$1::text,'barcode',$1::text))).*
       from products p where p.id=$2`,
      [product, id(7)],
    );
    await db.query(
      `select append_item_tax_profile($1,$2,profile||jsonb_build_object('id',$3::uuid),null)
       from item_tax_profiles where item_master_id=(select coalesce(item_master_id,id) from products where id=$4)
        and business_group_id=$1 order by effective_from desc,created_at desc limit 1`,
      [id(3), product, randomUUID(), id(7)],
    );
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const request = async (path: string, body?: unknown) => {
      const response = await fetch(base + path, {
        headers,
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const stock = async (unit: string | null = "pcs") => {
      const value = randomUUID();
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,1050,$6)",
        [
          value,
          product,
          id(4),
          id(5),
          `FIC-MIXED-${value}`,
          { ...(unit === null ? {} : { unit }), pieceColour: "Navy" },
        ],
      );
      return value;
    };
    const heldOrder = async (
      orderUnit = "pcs",
      stockUnit: string | null = "pcs",
      hold = true,
    ) => {
      const document = {
        id: randomUUID(),
        entity: id(4),
        reference: "",
        revision: 0,
        status: "open",
        customer: {
          id: id(6),
          name: "Fictional customer",
          phone: "9999991234",
        },
        neededBy: "",
        lines: [
          {
            id: randomUUID(),
            kind: "ready",
            productId: product,
            name: "Fictional mixed-order test",
            code: product,
            colour: "Navy",
            quantity: 1,
            unit: orderUnit,
            estimatedRate: 1050,
            fulfilment: "Ready",
            instructions: "",
            instructionVersion: 1,
            invoiced: 0,
            cancelled: 0,
          },
        ],
      };
      const created = await request("/api/sales/orders", {
        entity: id(4),
        operation: randomUUID(),
        action: "save",
        order: document,
      });
      assert.equal(created.status, 200, JSON.stringify(created));
      const actual = await stock(stockUnit),
        state = await request(
          `/api/sales/fulfilment?entity=${id(4)}&order=${document.id}`,
        );
      assert.equal(state.status, 200, JSON.stringify(state));
      if (!hold)
        return {
          order: state.body.order,
          stock: actual,
          fulfilmentRevision: state.body.revision,
        };
      const held = await request("/api/sales/fulfilment", {
        entity: id(4),
        order: document.id,
        operation: randomUUID(),
        request: {
          action: "reserve",
          orderRevision: state.body.order.revision,
          revision: state.body.revision,
          pieces: [
            {
              stockId: actual,
              lineId: document.lines[0].id,
              quantity: 1,
              barcode: `FIC-MIXED-${actual}`,
              revision: 0,
            },
          ],
        },
      });
      assert.equal(held.status, 200, JSON.stringify(held));
      return {
        order: held.body.order,
        stock: actual,
        fulfilmentRevision: held.body.revision,
      };
    };
    const first = await heldOrder(),
      second = await heldOrder(),
      catalogue = await request(
        `/api/sales/catalogue?entity=${id(4)}&location=${id(5)}&ids=${product}`,
      );
    assert.equal(catalogue.status, 200, JSON.stringify(catalogue));
    const item = catalogue.body.items.find(
      (i: any) => i.product?.id === product,
    );
    assert(
      item?.line?.tax_profile,
      "The fictional source has a reviewed tax profile",
    );
    const line = (actual: string, source?: typeof first) => ({
      id: randomUUID(),
      pid: product,
      name: item.line.name,
      code: item.line.code,
      qty: 1,
      unit: "pcs",
      rate: 1050,
      disc: 0,
      stockId: actual,
      stockBarcode: `FIC-MIXED-${actual}`,
      stockRevision: 0,
      pieceColour: "Navy",
      requestedColour: "Navy",
      pieceSerialized: false,
      priceBinding: "catalogue",
      pricingChannel: "Retail",
      priceKnown: true,
      presetRate: 1050,
      tax_profile: item.line.tax_profile,
      handover: "Collect later",
      ...(source
        ? {
            sourceSalesOrderId: source.order.id,
            sourceSalesOrderLineId: source.order.lines[0].id,
            sourceSalesOrderRevision: source.order.revision,
          }
        : {}),
    });
    const visit = (lines: ReturnType<typeof line>[]): SalesVisit => {
      const value = randomUUID(),
        now = new Date().toISOString();
      return {
        id: value,
        revision: 0,
        status: "active",
        createdAt: now,
        updatedAt: now,
        operator: "Fictional mixed-order test",
        document: {
          id: value,
          form: "si",
          h: {
            company_entity_id: id(4),
            godown: id(5),
            from: id(5),
            date: accountingToday(),
            acc_date: accountingToday(),
            retail_workflow_version: 1,
            sale_type: "Retail",
            tax_inclusive: true,
            supply_mode: "pickup",
            gst_reviewed: true,
            seller_gstin: "27AAACF1234A1Z3",
            party: id(6),
            customer_name: first.order.customer.name,
            mobile: first.order.customer.phone,
          },
          lines,
          conf: {},
          history: [],
        },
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
        view: "items",
        scroll: 0,
        payments: [
          { id: randomUUID(), mode: "UPI", amount: lines.length * 1050 },
        ],
        noPurchaseReason: "",
      };
    };
    const confirm = (document: SalesVisit, eventId = randomUUID()) =>
      request("/api/sales/visits", {
        id: document.id,
        revision: 0,
        eventId,
        action: "confirm",
        document,
      });
    const unchanged = async () =>
      (
        await db.query(
          "select id,quantity::float8 quantity,status,metadata from inventory_units where id=any($1::uuid[]) order by id",
          [[first.stock, second.stock]],
        )
      ).rows;
    const original = await unchanged();
    const duplicateDocument = visit([
        line(first.stock, first),
        line(first.stock, first),
      ]),
      duplicate = await confirm(duplicateDocument);
    assert.equal(duplicate.status, 409, JSON.stringify(duplicate));
    assert.match(
      duplicate.body.error,
      /same piece or lot is allocated more than once/i,
    );
    assert.deepEqual(await unchanged(), original);
    assert.equal(
      (
        await db.query(
          "select count(*)::integer count from sales_visits where id=$1",
          [duplicateDocument.id],
        )
      ).rows[0].count,
      0,
    );
    const foreignDocument = visit([
        line(second.stock, first),
        line(first.stock, second),
      ]),
      foreign = await confirm(foreignDocument);
    assert.equal(foreign.status, 409, JSON.stringify(foreign));
    assert.match(
      foreign.body.error,
      /select its exact available piece or lot/i,
    );
    assert.deepEqual(await unchanged(), original);
    const combinedDocument = visit([
        line(first.stock, first),
        line(second.stock, second),
      ]),
      eventId = randomUUID(),
      combined = await confirm(combinedDocument, eventId);
    assert.equal(combined.status, 200, JSON.stringify(combined));
    assert.equal(combined.body.lines.length, 2);
    assert.equal(Number(combined.body.total), 2100);
    assert.equal(Number(combined.body.paid), 2100);
    assert.equal(
      (await confirm(combinedDocument, eventId)).status,
      200,
      "Same operation replay returns the original invoice",
    );
    for (const source of [first, second]) {
      const result = await request(
        `/api/sales/fulfilment?entity=${id(4)}&order=${source.order.id}`,
      );
      assert.equal(result.status, 200, JSON.stringify(result));
      assert.equal(result.body.order.lines[0].invoiced, 1);
      assert.equal(result.body.reservations.length, 0);
      assert.equal(result.body.invoices[0].visitId, combinedDocument.id);
    }
    const third = await heldOrder(),
      free = await stock(),
      mixedDocument = visit([line(third.stock, third), line(free)]),
      mixed = await confirm(mixedDocument);
    assert.equal(mixed.status, 200, JSON.stringify(mixed));
    assert.equal(mixed.body.lines.length, 2);
    assert.equal(
      (
        await db.query(
          "select count(*)::integer count from sales_order_invoice_allocations where visit_id=$1",
          [mixedDocument.id],
        )
      ).rows[0].count,
      1,
      "Only the original SO portion is allocated to that SO",
    );
    const alias = await heldOrder("pieces", "PCS"),
      aliasLine = { ...line(alias.stock, alias), unit: "PCS" },
      aliasDocument = visit([aliasLine]),
      aliasInvoice = await confirm(aliasDocument);
    assert.equal(aliasInvoice.status, 200, JSON.stringify(aliasInvoice));
    assert.equal(
      aliasInvoice.body.document.document.lines[0].unit,
      "PCS",
      "Compare genuine spelling aliases without rewriting the original invoice quantity basis",
    );

    const rejectedUnitStock = async (
      source: Awaited<ReturnType<typeof heldOrder>>,
    ) => {
      const before = (
          await db.query(
            "select quantity::float8 quantity,status,metadata from inventory_units where id=$1",
            [source.stock],
          )
        ).rows[0],
        operation = randomUUID(),
        reserve = await request("/api/sales/fulfilment", {
          entity: id(4),
          order: source.order.id,
          operation,
          request: {
            action: "reserve",
            orderRevision: source.order.revision,
            revision: source.fulfilmentRevision,
            pieces: [
              {
                stockId: source.stock,
                lineId: source.order.lines[0].id,
                quantity: 1,
                barcode: `FIC-MIXED-${source.stock}`,
                revision: 0,
              },
            ],
          },
        });
      assert.equal(reserve.status, 409, JSON.stringify(reserve));
      assert.match(reserve.body.error, /wrong order unit/i);
      assert.deepEqual(
        (
          await db.query(
            "select quantity::float8 quantity,status,metadata from inventory_units where id=$1",
            [source.stock],
          )
        ).rows[0],
        before,
      );
      assert.equal(
        (
          await db.query(
            "select count(*)::integer count from sales_order_fulfilment_operations where id=$1",
            [operation],
          )
        ).rows[0].count,
        0,
      );
      const incompatible = {
          ...line(source.stock, source),
          requestedColour: "",
        },
        document = visit([incompatible]),
        response = await confirm(document);
      assert([409, 422].includes(response.status), JSON.stringify(response));
      assert.equal(
        (
          await db.query(
            "select count(*)::integer count from sales_visits where id=$1",
            [document.id],
          )
        ).rows[0].count,
        0,
      );
      assert.deepEqual(
        (
          await db.query(
            "select quantity::float8 quantity,status,metadata from inventory_units where id=$1",
            [source.stock],
          )
        ).rows[0],
        before,
      );
    };
    await rejectedUnitStock(await heldOrder("pcs", "kg", false));
    // This specifically exercises the authoritative known-product fallback,
    // not an optional requested-colour/size UI constraint.
    await db.query(
      'update products set metadata=metadata||\'{"unit":"m"}\'::jsonb where id=$1',
      [product],
    );
    await rejectedUnitStock(await heldOrder("pcs", null, false));
    console.log(
      "PASS actual HTTP/native PG mixed exact stock: two same-product SO holds invoice together; SO hold plus free stock invoice together; duplicate exact stock and cross-SO held-piece substitution rejected without invoice/stock writes; same operation replay stable and original order portions retained; SO pieces + actual PCS + configured pcs confirms unchanged spelling; incompatible stock kg and known-product m fallback reject reserve/confirm without stock, visit or operation writes. Fictional isolated local data only.",
    );
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
