import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { dateAdd } from "../lib/intelligence/reports";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { SalesOrder } from "../lib/threadflo/sales-order";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";

const fixtureId = (n: number) => `50000004-0000-4000-8000-${String(n).padStart(12, "0")}`;
const owner = "30000000-0000-4000-8000-000000000001";
const business = "30000000-0000-4000-8000-000000000002";
const group = "30000000-0000-4000-8000-000000000003";
const seller = "27AAACF1234A1Z3";
const taxFields: Omit<TaxProfile, "id"> = {
  effectiveFrom: "2017-07-01", status: "approved", hsn: "620442", description: "Fictional cotton garment",
  category: "dress", form: "finished garment", construction: "woven", fibre: "cotton", rule: "apparel",
  treatment: "standard", source: "manual", reference: "Synthetic review", evidence: "Fixture only",
};

export async function stockOrderLifecycleFixture({ offset = 0, openingStock = 3, title = "Pilot order cotton dress" } = {}) {
  const url = new URL(process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL ?? "");
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.pathname !== "/threadflo_intelligence_redesign_test") {
    throw new Error("The stock order lifecycle requires the disposable Intelligence PostgreSQL fixture.");
  }
  const db = new Pool({ connectionString: url.toString(), max: 1 });
  const id = (n: number) => fixtureId(offset + n);
  const sku = offset ? `PILOT-SAME-SKU-${offset}` : "PILOT-SAME-SKU";
  const customer = id(9);
  const barcode = `PILOT-LIFECYCLE-LOT-${offset}`;
  const tax = { ...taxFields, id: id(15) };
  const origin = new Date().toISOString().slice(0, 10);
  const yesterday = dateAdd(origin, -1);
  const unit = "pcs";
  const primary = { entity: id(1), location: id(2), subject: id(3), unit };
  const other = { entity: id(4), location: id(5), subject: id(6), unit };
  const pick = { stockId: id(7), quantity: 2, barcode, revision: 0, lineId: id(11) };
  const read = async (orderId: string) => (await db.query<{ result: SalesOrder }>(
    "select document result from sales_orders where id=$1", [orderId])).rows[0].result;
  const orderCommand = async (action: "save" | "cancel", order: SalesOrder) => (await db.query<{ result: { order: SalesOrder } }>(
    "select sales_order_command($1,$2,$3,$4,$5,$6,$7) result",
    [business, group, owner, order.entity, randomUUID(), action, order])).rows[0].result.order;
  const create = (scope = primary, quantity = 6) => orderCommand("save", {
    id: scope === primary ? id(10) : id(20), entity: scope.entity, reference: "", revision: 0, status: "open",
    customer: { id: customer, name: "Synthetic order customer", phone: "" }, neededBy: yesterday,
    lines: [{ id: scope === primary ? pick.lineId : id(21), kind: "ready", productId: scope.subject,
      name: title, code: sku, colour: "Navy", quantity, unit, estimatedRate: 1050, fulfilment: "Ready",
      instructions: "", instructionVersion: 1, invoiced: 0, cancelled: 0 }],
  });
  const fulfil = async (order: SalesOrder, request: Record<string, unknown>) => {
    const revision = (await db.query<{ fulfilment_revision: number }>(
      "select fulfilment_revision from sales_orders where id=$1", [order.id])).rows[0].fulfilment_revision;
    await db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)",
      [business, group, order.entity, owner, order.id, randomUUID(), { orderRevision: order.revision, revision, ...request }]);
  };
  try {
    await db.query("insert into customers(id,business_group_id,name,phone) values($1,$2,'Synthetic order customer','')", [customer, group]);
    for (const [scope, name, quantity, stock] of [[primary, "Pilot lifecycle store", openingStock, pick.stockId], [other, "Second same-SKU store", 50, id(8)]] as const) {
      await db.query("insert into company_entities(id,business_group_id,name,gstin) values($1,$2,$3,$4)", [scope.entity, group, name, seller]);
      await db.query("insert into inventory_locations(id,company_entity_id,business_group_id,name) values($1,$2,$3,'Pilot selling floor')", [scope.location, scope.entity, group]);
      await db.query("insert into products(id,business_group_id,current_entity_id,title,sku,status,internal_code) values($1,$2,$3,$4,$5,'active',$6)",
        [scope.subject, group, scope.entity, title, scope === primary ? sku : `OTHER-PILOT-MASTER-${offset}`, scope === primary ? sku : `OTHER-PILOT-CODE-${offset}`]);
      await db.query(`insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,sku,barcode,received_date,metadata)
        values($1,$2,$3,$4,'in_stock',$5,$6,$7,$8,$9)`,
        [stock, scope.subject, scope.entity, scope.location, quantity, sku, scope === primary ? barcode : `PILOT-OTHER-LOT-${offset}`,
          dateAdd(origin, -60), { unit, pieceColour: "Navy" }]);
    }
    const historicalDay = dateAdd(origin, -2);
    await db.query(`insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total,created_at)
      values($1,$2,$3,$4,$5,$6,'{}','confirmed',1050,$7)`, [id(12), business, group, primary.entity, primary.location, owner, historicalDay + "T10:00:00Z"]);
    await db.query(`insert into sale_entries(id,business_group_id,company_entity_id,sales_visit_id,invoice_number,sale_date,total,status)
      values($1,$2,$3,$4,$5,$6,1050,'confirmed')`, [id(13), group, primary.entity, id(12), `PILOT-HISTORIC-${offset}`, historicalDay]);
    await db.query("insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total) values($1,$2,$3,$4,1,1050)",
      [id(14), id(12), primary.subject, { unit, sku }]);
    const days = Array.from({ length: 80 }, (_, index) => {
      const date = dateAdd(origin, index - 80);
      return { date, knownAt: dateAdd(date, 1) + "T00:00:00Z", recordId: `synthetic-reviewed:${date}`, sold: 1, availability: "available" };
    });
    await db.query(`insert into product_stock_policies(business_id,entity_id,location_id,subject,product_id,policy,reviewed_at,reviewed_inputs)
      values($1,$2,$3,$4::text,$4::text::uuid,'{"horizon":1}',now(),$5)`,
      [business, primary.entity, primary.location, primary.subject, { unit, salesComplete: true, incomingComplete: true, incoming: [], days }]);
    const master = (await db.query<{ id: string }>("select coalesce(item_master_id,id) id from products where id=$1", [primary.subject])).rows[0].id;
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [group, master, tax]);
  } catch (error) {
    await db.end();
    throw error;
  }

  return { origin, yesterday, primary, other, title, create, close: () => db.end(),
    async hold(order: SalesOrder) {
      await fulfil(order, { action: "preference", preference: "partial" });
      await fulfil(order, { action: "reserve", pieces: [pick] });
    },
    async invoice(order: SalesOrder) {
      const held = (await db.query<{ stock_id: string }>(
        "select stock_id from sales_order_reservations where order_id=$1 and status='held'", [order.id])).rows[0];
      const current = await read(order.id);
      const event = randomUUID();
      const document: VoucherDocument = {
        id: randomUUID(), form: "si", conf: {}, history: [],
        h: { date: origin, seller_gstin: seller, tax_inclusive: true, supply_mode: "pickup",
          company_entity_id: primary.entity, godown: primary.location, party: customer },
        lines: [{ id: randomUUID(), pid: primary.subject, name: title, code: sku, qty: 1, unit, rate: 1050,
          stockId: held.stock_id, stockBarcode: barcode, stockRevision: 0, pieceColour: "Navy", tax_profile: JSON.stringify(tax),
          handover: "Collect later", sourceSalesOrderId: current.id, sourceSalesOrderLineId: pick.lineId,
          sourceSalesOrderRevision: current.revision, sourceMatchAcknowledged: true }],
      };
      const snapshot = saleTax(document).snapshot;
      if (!snapshot) throw new Error("Missing fixture tax snapshot.");
      document.taxSnapshot = snapshot;
      const totals = voucherTotalsFromTax(document, snapshot);
      await db.query("select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true)", [
        business, group, owner, document.id, event, { id: document.id, status: "active", revision: 0, document },
        { requestHash: event, payments: [{ id: event, amount: totals.net, mode: "UPI" }] },
        { ...totals, lines: totals.lines.map(line => ({ ...line, settledAmount: line.amount + totals.round })) },
      ]);
    },
    async cancel(order: SalesOrder) {
      await orderCommand("cancel", await read(order.id));
    },
    async quantities(order: SalesOrder) {
      const { lines: [{ quantity: ordered, invoiced, cancelled }] } = await read(order.id);
      const { held } = (await db.query<{ held: number }>(`select coalesce(sum(quantity-invoiced_quantity),0)::int held
        from sales_order_reservations where order_id=$1 and status='held'`, [order.id])).rows[0];
      return { ordered, invoiced, cancelled, held, unreserved: ordered - invoiced - cancelled - held };
    },
  };
}
