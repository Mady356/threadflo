import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import type { Evidence, Observation, OrderInput, Shipment } from "../lib/intelligence/order-operations/profile";
import type { OperationalActor } from "../lib/server/operational/authz";

const identity = (n: number, prefix = "61000000") => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const owner: OperationalActor = { userId: identity(1,"30000000"), businessId: identity(2,"30000000"),
  businessGroupId: identity(3,"30000000"), role: "owner", isDemo: true };
export const entity = identity(4);
export const otherEntity = identity(5);
export const salesperson: OperationalActor = { ...owner, userId: identity(6), role: "sales" };
export const foreign: OperationalActor = { userId: identity(7), businessId: identity(8), businessGroupId: identity(9), role: "owner", isDemo: true };
export const normal = identity(11);
export const failed = identity(12);
export const shortage = identity(13);
export const returned = identity(14);
export const conflict = identity(15);
export const comparable = identity(16);
export const noEvidence = identity(17);
const privateCustomer = identity(91);
const product = identity(101);
const variant = identity(102);
const location = identity(103);
const line = identity(104);
const now = Date.now();
const t = (offset: number) => new Date(now + offset * 60_000).toISOString();
export const orderRefs = new Map([[normal, "SO/ORDER-NORMAL"], [failed, "SO/ORDER-FAILED"], [shortage, "SO/ORDER-SHORTAGE"],
  [returned, "SO/ORDER-RETURN"], [conflict, "SO/ORDER-CONFLICT"], [comparable, "SO/ORDER-NEXT"], [noEvidence, "SO/ORDER-LOCAL"]]);
type Supplement = Pick<OrderInput, "coverage" | "fulfillment" | "location" | "commerceId" | "observations" | "stock" | "shipments" | "policy">;

const e = (source: string, record: string, offset = -60, trust: Evidence["trust"] = "verified"): Evidence => ({
  source, account: `fixture-${source.toLowerCase()}`, record, version: `${record}.${offset}`,
  observedAt: t(offset), retrievedAt: t(-1), coverage: "complete", trust, freshUntil: t(1440),
});
const obs = (dimension: Observation["dimension"], value: string, evidence: Evidence, explanation?: string): Observation =>
  ({ ...evidence, dimension, value, explanation });
const pay = (order: string) => [
  obs("payment_method", "prepaid", e("Shopify", `order-${order}`, -180)),
  obs("payment_eligibility", "eligible", e("Merchant payment review", `review-${order}`, -170)),
  obs("payment", "captured", e("Razorpay", `pay_${order}`, -175)),
];
const adr = (order: string) => obs("address", "valid", e("Staff address review", `postal-review-${order}`, -160));
function shipping(order: string, availability = 4): Supplement {
  return {
    coverage: "available", fulfillment: "shipping", location,
    commerceId: { id: `gid://shopify/Order/${order.slice(-4)}`, evidence: e("Shopify", `commerce-${order}`) },
    observations: [...pay(order), adr(order), obs("destination", "supported", e("Reviewed service area", "postal-1")),
      obs("packing", "packed", e("Warehouse", `packing-${order}`, -90))],
    stock: [{ product, variant, location, unit: "pcs", metrics: { available: { value: availability, unit: "pcs", kind: "observed" } },
      incoming: [{ quantity: 2, expectedAt: t(720), evidence: e("Product & Stock", "supplier-commitment") }],
      conflicts: [], evidence: e("Product & Stock", `availability-${order}`) }],
    shipments: [],
    policy: { evidence: e("Merchant policy", "policy-reviewed-1", -500), fulfillBy: t(120), trackingMaxAgeHours: 24, allowFixtureReattempt: true },
  };
}
function shipment(order: string, delivery: "failed_attempt" | "delivered" | "in_transit", suffix = ""): Shipment {
  const id = `shipment-${order.slice(-2)}${suffix}`;
  const attributed = delivery === "failed_attempt";
  return {
    id, account: "fixture-shiprocket", courier: "Demo carrier", service: "Tracked ground", destinationGroup: "reviewed-fixture-region", trackingIds: [`old-${id}`, `current-${id}`],
    lines: [{ id: line, quantity: 1 }], mapping: "verified", evidence: e("Canonical link", `link-${id}`, -110),
    fixtureReattempt: attributed,
    observations: [
      obs("booking", "booked", e("Shiprocket", `book-${id}`, -78)), obs("label", "label_created", e("Shiprocket", `label-${id}`, -77)),
      obs("pickup", "collected", e("Shiprocket", `pickup-${id}`, -76)),
      obs("handover", "handed_over", e("Warehouse", `handover-${id}`, -73)),
      obs("tracking", "in_transit", e("Shiprocket", `track-${id}`, -70, "reported")),
      obs("delivery", delivery, e("Shiprocket", `attempt-${id}`, -45, attributed ? "reported" : "verified"),
        attributed ? "Customer unavailable, as reported by the carrier" : undefined),
    ],
    commitments: { pickupBy: { at: t(-74), evidence: e("Shiprocket", `pickup-promise-${id}`, -79) },
      deliveryBy: { at: t(240), evidence: e("Shiprocket", `delivery-promise-${id}`, -79) } },
    estimate: { at: t(90), evidence: e("Shiprocket", `estimated-delivery-${id}`, -66, "reported") },
  };
}
export async function updateFixture(pool: Pool, order: string, evidence: Supplement, loseResponse = false) {
  await pool.query(`insert into order_ops_fixture.order_evidence(business_id,entity_id,order_id,evidence,lose_response)
    values($1,$2,$3,$4,$5) on conflict(business_id,entity_id,order_id) do update set evidence=excluded.evidence,lose_response=excluded.lose_response`,
  [owner.businessId, entity, order, evidence, loseResponse]);
}
export async function fixtureEvidence(pool: Pool, order: string): Promise<Supplement> {
  const { rows } = await pool.query("select evidence from order_ops_fixture.order_evidence where order_id=$1", [order]);
  return rows[0].evidence;
}
export async function deliverFailedOrder(pool: Pool) {
  const input = await fixtureEvidence(pool, failed);
  const target = input.shipments[0];
  for (const row of target.observations.filter(row => row.dimension === "delivery" && row.value === "failed_attempt")) {
    row.freshUntil = t(-15);
  }
  target.observations.push(obs("delivery", "delivered", e("Shiprocket", "delivery-post-reattempt", -10, "reported")));
  target.observations.push(obs("delivery", "delivered", e("Warehouse", "fixture-proof-of-delivery", -8)));
  await updateFixture(pool, failed, input, true);
}
export async function seedOrders(pool: Pool, additional = 0) {
  await pool.query(await readFile(new URL("./order-operations-fixtures.sql", import.meta.url), "utf8"));
  await pool.query("insert into businesses(id,name) values($1,'Order operations test'),($2,'Foreign test') on conflict do nothing", [owner.businessId, foreign.businessId]);
  await pool.query("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Fixture shop',$2,true),($3,'Foreign shop',$4,true) on conflict do nothing",
    [owner.businessGroupId, owner.businessId, foreign.businessGroupId, foreign.businessId]);
  await pool.query("insert into company_entities(id,business_group_id,name) values($1,$2,'Order operations fixture branch'),($3,$2,'Another branch') on conflict do nothing",
    [entity, owner.businessGroupId, otherEntity]);
  await pool.query("insert into auth.users(id,email) values($1,'case-owner@example.invalid'),($2,'case-sales@example.invalid'),($3,'case-foreign@example.invalid') on conflict do nothing",
    [owner.userId, salesperson.userId, foreign.userId]);
  await pool.query(`insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Case owner'),($3,$2,'sales','Sales staff'),($4,$5,'owner','Foreign owner') on conflict do nothing`,
    [owner.userId, owner.businessId, salesperson.userId, foreign.userId, foreign.businessId]);
  await pool.query(`insert into entity_access(user_id,company_entity_id,permissions)
    select $1,$2,'{"view":true,"sales_entry":true,"view_product_ledger":false}'
    where not exists(select 1 from entity_access where user_id=$1 and company_entity_id=$2)`, [salesperson.userId, entity]);
  await pool.query("insert into customers(id,business_group_id,name,phone) values($1,$2,'PRIVATE ORDER CUSTOMER','9876543210') on conflict do nothing", [privateCustomer, owner.businessGroupId]);
  for (const [id, reference] of [...orderRefs, ...Array.from({ length: additional }, (_, i): [string, string] => [identity(200 + i), `SO/ORDER-${200 + i}`])]) {
    await pool.query(`insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by,created_at,updated_at)
      values($1,$2,$3,$4,$5,$6,1,'open',$7,$8,$9,$9) on conflict do nothing`, [id, owner.businessId, owner.businessGroupId, entity,
      privateCustomer, reference, { acceptedAt: t(-200), customer: { address: "PRIVATE STREET", phone: "9876543210" },
        lines: [{ id: line, productId: product, variantId: variant, quantity: id === normal || id === shortage ? 2 : 1, unit: "pcs" }] }, owner.userId, t(-210)]);
  }
  await updateFixture(pool, normal, { ...shipping(normal), shipments: [shipment(normal, "in_transit", "a"), shipment(normal, "delivered", "b")] });
  await updateFixture(pool, failed, { ...shipping(failed), shipments: [shipment(failed, "failed_attempt")] }, true);
  await updateFixture(pool, comparable, { ...shipping(comparable), shipments: [shipment(comparable, "failed_attempt")] });
  await updateFixture(pool, shortage, shipping(shortage, 0));
  const returnedShipment = shipment(returned, "delivered");
  returnedShipment.observations.push(obs("physical_return", "received", e("Warehouse", "physical-return-receipt")),
    obs("inspection", "pending", e("Warehouse", "inspection-pending")),
    obs("inventory_disposition", "undecided", e("Warehouse", "inventory-disposition-pending")));
  await updateFixture(pool, returned, {
    ...shipping(returned),
    observations: [adr(returned), obs("payment_method", "cod", e("Shopify", "cod-method")),
      obs("payment_eligibility", "eligible", e("Merchant payment review", "cod-eligibility")),
      obs("refund", "required", e("Cash case intake", "refund-required")),
      obs("settlement", "outstanding", e("Cash case intake", "cod-settlement-outstanding"))],
    shipments: [returnedShipment],
  });
  const conflictingShipment = shipment(conflict, "failed_attempt");
  conflictingShipment.observations.push(obs("delivery", "delivered", e("Delhivery", "carrier-disagreement", -43, "reported")));
  await updateFixture(pool, conflict, { ...shipping(conflict), shipments: [conflictingShipment] });
}
