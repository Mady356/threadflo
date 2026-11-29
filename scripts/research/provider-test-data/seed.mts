/**
 * Test-data seeder for Threadflo Test Textiles. Separate from the research collector, which stays read-only.
 *
 *   node --import tsx scripts/research/provider-test-data/seed.mts plan [outDir]
 *   SEED_APPROVAL_REF=... SHOPIFY_SEED_ADMIN_TOKEN=... node --import tsx .../seed.mts apply shopify <shop>.myshopify.com
 *   SEED_APPROVAL_REF=... ZOHO_SEED_ACCESS_TOKEN=...   node --import tsx .../seed.mts apply zoho <dc> <organization_id>
 *   SEED_APPROVAL_REF=... RAZORPAY_TEST_KEY_ID=... RAZORPAY_TEST_KEY_SECRET=... node --import tsx .../seed.mts apply razorpay orders|refunds
 *   SEED_APPROVAL_REF=... META_SEED_ACCESS_TOKEN=... node --import tsx .../seed.mts apply meta act_<sandbox id>
 *
 * Seeding tokens are write-capable, test-only credentials read from the environment (never argv, never logged), on
 * the named disposable account only. Each apply verifies the target before writing and suppresses every notification.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { systemBin } from "../local-release.mts";
import { join } from "node:path";
import { ACCOUNTING_SKU_OVERRIDES, BUSINESS, CAMPAIGNS, CUSTOMERS, LOCATIONS, ORDERS, PRODUCTS, SUPPLIERS, expectedResults, orderTotals, variantFor } from "./business";

type Fetch = typeof fetch;
const LOG_DIR = ".research-seed";
/** Expected organization currency per data centre for the fictional business (US Student Edition org is USD). */
export const ZOHO_CURRENCY: Record<string, string> = { in: "INR", com: "USD" };
const ZOHO_API: Record<string, string> = { in: "www.zohoapis.in", com: "www.zohoapis.com", eu: "www.zohoapis.eu", au: "www.zohoapis.com.au", jp: "www.zohoapis.jp", ca: "www.zohoapis.ca", sa: "www.zohoapis.sa", ae: "www.zohoapis.ae" };

export class SeedRefused extends Error {}
/** Environment first, then the owner's Keychain (account threadflo-research-local). Never argv, never printed. */
const keychainValue = (name: string) => {
  try { return execFileSync(systemBin("security"), ["find-generic-password", "-a", "threadflo-research-local", "-s", name, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return undefined; }
};
const need = (name: string) => {
  const v = process.env[name] ?? (name === "SEED_APPROVAL_REF" || name === "SEED_APPROVED_ACCOUNT" ? undefined : keychainValue(name));
  if (!v) throw new SeedRefused(`${name} must be supplied through the environment`);
  return v;
};
/** The owner names the exact disposable target in SEED_APPROVED_ACCOUNT; nothing else is ever written to. */
function approved(target: string) {
  if (process.env.SEED_APPROVED_ACCOUNT !== target) throw new SeedRefused(`refusing: SEED_APPROVED_ACCOUNT must equal ${target} (the owner-approved disposable account)`);
}
function loadLog(provider: string): Record<string, string> {
  const f = join(LOG_DIR, `${provider}-apply.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")).ids : {};
}
function saveLog(provider: string, target: string, ids: Record<string, string>) {
  mkdirSync(LOG_DIR, { recursive: true });
  writeFileSync(join(LOG_DIR, `${provider}-apply.json`), JSON.stringify({ provider, target, approval: process.env.SEED_APPROVAL_REF, at: new Date().toISOString(), ids }, null, 2));
}

// ---------------------------------------------------------------- Shopify (dev store, Admin GraphQL)
export async function seedShopify(shop: string, opts: { fetch?: Fetch; token?: string; log?: (s: string) => void } = {}) {
  const log = opts.log ?? console.log;
  if (!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.myshopify\.com$/.test(shop)) throw new SeedRefused("shop must be a myshopify.com domain");
  need("SEED_APPROVAL_REF");
  approved(`shopify:${shop}`);
  const f = opts.fetch ?? fetch;
  // Dev Dashboard seeding app in the same organization: a 24-hour token via the client credentials grant.
  const token = opts.token ?? await (async () => {
    const r = await f(`https://${shop}/admin/oauth/access_token`, { method: "POST", redirect: "error", headers: { "content-type": "application/json" },
      body: JSON.stringify({ grant_type: "client_credentials", client_id: need("SHOPIFY_SEED_CLIENT_ID"), client_secret: need("SHOPIFY_SEED_CLIENT_SECRET") }) });
    const body = await r.json().catch(() => ({})) as { access_token?: string; scope?: string };
    if (!r.ok || !body.access_token) throw new SeedRefused(`Shopify refused the seeding app's client credentials grant (HTTP ${r.status})`);
    log(`seeding token scopes: ${body.scope ?? "unreported"}`);
    return body.access_token;
  })();
  const gql = async (query: string, variables: Record<string, unknown> = {}) => {
    const r = await f(`https://${shop}/admin/api/2026-10/graphql.json`, { method: "POST", redirect: "error",
      headers: { "x-shopify-access-token": token, "content-type": "application/json" }, body: JSON.stringify({ query, variables }) });
    const body = await r.json() as { data?: any; errors?: unknown };
    if (!r.ok || body.errors) throw new Error(`Shopify ${r.status}: ${JSON.stringify(body.errors ?? body).slice(0, 500)}`);
    const errors = Object.values(body.data ?? {}).flatMap((v: any) => v?.userErrors ?? []);
    if (errors.length) throw new Error(`Shopify userErrors: ${JSON.stringify(errors).slice(0, 500)}`);
    return body.data;
  };
  // Target check: exact shop, a development store, and the fictional business name.
  const { shop: s } = await gql("{ shop { id myshopifyDomain name currencyCode plan { partnerDevelopment } } }");
  if (s.myshopifyDomain !== shop || !s.plan?.partnerDevelopment || !s.name.startsWith(BUSINESS.name))
    throw new SeedRefused(`refusing: ${shop} is not the approved "${BUSINESS.name}" development store`);
  // The fictional figures are entered in the store's own currency (the US dev store is USD; an India store INR).
  if (!["USD", "INR"].includes(s.currencyCode)) throw new SeedRefused(`store currency ${s.currencyCode} is not a reviewed fictional-business currency`);
  const currency = s.currencyCode as string;
  const ids = loadLog("shopify");
  ids["shop:gid"] = s.id;
  ids["shop:currency"] = currency;
  const save = () => saveLog("shopify", shop, ids);

  for (const l of LOCATIONS) {
    if (ids[`location:${l.key}`]) continue;
    const found = (await gql("query($q:String!){ locations(first:5, query:$q){ nodes { id name } } }", { q: `name:'${l.name}'` })).locations.nodes.find((n: any) => n.name === l.name);
    ids[`location:${l.key}`] = found?.id ?? (await gql(`mutation($i:LocationAddInput!){ locationAdd(input:$i){ location { id } userErrors { message } } }`,
      { i: { name: l.name, fulfillsOnlineOrders: true, address: { countryCode: "IN", city: l.city, address1: "Fictional test address" } } })).locationAdd.location.id;
    save();
  }
  for (const p of PRODUCTS) {
    if (ids[`product:${p.key}`]) continue;
    const optioned = p.variants.some((v) => v.option);
    const input = {
      title: p.title, status: "ACTIVE", tags: ["threadflo-test"], vendor: BUSINESS.name,
      productOptions: [{ name: optioned ? "Option" : "Title", values: p.variants.map((v) => ({ name: v.option ?? "Default Title" })) }],
      metafields: p.supplierArticle ? [{ namespace: "ttt", key: "supplier_article", type: "single_line_text_field", value: p.supplierArticle }] : [],
      variants: p.variants.map((v) => ({
        optionValues: [{ optionName: optioned ? "Option" : "Title", name: v.option ?? "Default Title" }], price: v.price, barcode: v.barcode,
        inventoryItem: { sku: v.sku, cost: v.cost, tracked: true },
        inventoryQuantities: LOCATIONS.map((l) => ({ locationId: ids[`location:${l.key}`], name: "available", quantity: v.stock[l.key] ?? 0 })),
      })),
    };
    const r = await gql(`mutation($i:ProductSetInput!){ productSet(synchronous:true, input:$i){ product { id variants(first:10){ nodes { id sku } } } userErrors { message } } }`, { i: input });
    ids[`product:${p.key}`] = r.productSet.product.id;
    for (const v of r.productSet.product.variants.nodes) ids[`variant:${v.sku}`] = v.id;
    save();
    log(`product ${p.key}`);
  }
  for (const o of ORDERS) {
    if (ids[`order:${o.key}`]) continue;
    // An earlier interrupted run may have created the order without logging it: adopt it by its unique tag.
    const existing = (await gql(`query($q:String!){ orders(first:2, query:$q){ nodes { id tags lineItems(first:10){ nodes { id sku } } transactions { id kind status } } } }`,
      { q: `tag:'ttt:${o.key}'` })).orders.nodes.filter((n: any) => n.tags.includes(`ttt:${o.key}`));
    if (existing.length > 1) throw new SeedRefused(`more than one order tagged ttt:${o.key}; resolve manually`);
    if (existing.length === 1) {
      const e = existing[0];
      ids[`order:${o.key}`] = e.id;
      for (const li of e.lineItems.nodes) if (li.sku) ids[`line:${o.key}:${li.sku}`] = li.id;
      const sale = e.transactions.find((x: any) => x.kind === "SALE" && x.status === "SUCCESS");
      if (sale) ids[`sale:${o.key}`] = sale.id;
      save();
      log(`order ${o.key} (adopted existing)`);
      continue;
    }
    const t = orderTotals(o);
    const c = CUSTOMERS.find((x) => x.key === o.customer)!;
    const money = (amount: string) => ({ shopMoney: { amount, currencyCode: currency } });
    const order = {
      currency, email: c.email, name: o.key, tags: ["threadflo-test", `ttt:${o.key}`], note: o.note,
      customAttributes: o.utm ? [{ key: "utm_campaign", value: o.utm }] : [],
      lineItems: o.lines.map((l) => l.sku ? { variantId: ids[`variant:${l.sku}`], quantity: l.qty } : { title: l.title, quantity: l.qty, priceSet: money(l.price!) }),
      shippingLines: [{ title: "TTT Standard (test)", priceSet: money(t.shipping) }],
      ...(o.discountCode ? { discountCode: { itemPercentageDiscountCode: { code: o.discountCode.code, percentage: o.discountCode.percent } } } : {}),
      financialStatus: o.payment === "paid" ? "PAID" : "PENDING",
      transactions: [{ kind: "SALE", status: o.payment === "paid" ? "SUCCESS" : "FAILURE", gateway: "manual", amountSet: money(t.total) }],
    };
    const r = await gql(`mutation($o:OrderCreateOrderInput!,$x:OrderCreateOptionsInput){ orderCreate(order:$o, options:$x){
      order { id lineItems(first:10){ nodes { id sku } } transactions { id kind status } } userErrors { message } } }`,
      { o: order, x: { sendReceipt: false, sendFulfillmentReceipt: false, inventoryBehaviour: "DECREMENT_OBEYING_POLICY" } });
    const created = r.orderCreate.order;
    ids[`order:${o.key}`] = created.id;
    for (const li of created.lineItems.nodes) if (li.sku) ids[`line:${o.key}:${li.sku}`] = li.id;
    const sale = created.transactions.find((x: any) => x.kind === "SALE" && x.status === "SUCCESS");
    if (sale) ids[`sale:${o.key}`] = sale.id;
    save();
    log(`order ${o.key}`);
  }
  for (const o of ORDERS) {
    const orderId = ids[`order:${o.key}`];
    for (const [i, sh] of o.shipments.entries()) {
      if (ids[`fulfillment:${o.key}:${i}`]) continue;
      const fos = (await gql(`query($id:ID!){ order(id:$id){ fulfillmentOrders(first:10){ nodes { id status assignedLocation { location { id } }
        lineItems(first:10){ nodes { id sku remainingQuantity } } } } } }`, { id: orderId })).order.fulfillmentOrders.nodes.filter((n: any) => n.status === "OPEN" || n.status === "IN_PROGRESS");
      const locationId = ids[`location:${sh.location}`];
      let fo = fos.find((n: any) => sh.lines.every((l) => n.lineItems.nodes.some((x: any) => x.sku === l.sku && x.remainingQuantity >= l.qty)));
      if (!fo) throw new Error(`no open fulfillment order covers shipment ${o.key}#${i}`);
      if (fo.assignedLocation.location.id !== locationId) {
        const moved = await gql(`mutation($id:ID!,$l:ID!,$items:[FulfillmentOrderLineItemInput!]){ fulfillmentOrderMove(id:$id, newLocationId:$l, fulfillmentOrderLineItems:$items){
          movedFulfillmentOrder { id lineItems(first:10){ nodes { id sku remainingQuantity } } } userErrors { message } } }`,
          { id: fo.id, l: locationId, items: sh.lines.map((l) => ({ id: fo.lineItems.nodes.find((x: any) => x.sku === l.sku).id, quantity: l.qty })) });
        fo = moved.fulfillmentOrderMove.movedFulfillmentOrder;
      }
      const r = await gql(`mutation($f:FulfillmentInput!){ fulfillmentCreate(fulfillment:$f){ fulfillment { id } userErrors { message } } }`, { f: {
        notifyCustomer: false, trackingInfo: sh.tracking ? { company: "Delhivery", number: sh.tracking } : undefined,
        lineItemsByFulfillmentOrder: [{ fulfillmentOrderId: fo.id, fulfillmentOrderLineItems: sh.lines.map((l) => ({ id: fo.lineItems.nodes.find((x: any) => x.sku === l.sku).id, quantity: l.qty })) }] } });
      ids[`fulfillment:${o.key}:${i}`] = r.fulfillmentCreate.fulfillment.id;
      save();
    }
    if (o.cancelled && !ids[`cancel:${o.key}`]) {
      await gql(`mutation($id:ID!){ orderCancel(orderId:$id, reason:CUSTOMER, refundMethod:{ originalPaymentMethodsRefund:true }, restock:true, notifyCustomer:false){ job { id } orderCancelUserErrors { message } userErrors { message } } }`, { id: orderId });
      ids[`cancel:${o.key}`] = "requested";
      save();
    } else if (o.refund && !o.cancelled && !ids[`refund:${o.key}`]) {
      const t = orderTotals(o);
      // API 2026-10 requires an idempotency key on refunds; a fixed per-order key also makes a retried refund a no-op.
      const r = await gql(`mutation($i:RefundInput!,$k:String!){ refundCreate(input:$i) @idempotent(key:$k) { refund { id } userErrors { message } } }`, { k: `ttt-refund-${o.key}`, i: {
        orderId, notify: false,
        refundLineItems: o.refund.lines.map((l) => ({ lineItemId: ids[`line:${o.key}:${l.sku}`], quantity: l.qty, restockType: "RETURN", locationId: ids[`location:${o.shipments[0]?.location ?? "surat"}`] })),
        transactions: [{ orderId, parentId: ids[`sale:${o.key}`], kind: "REFUND", gateway: "manual", amount: t.refunded }] } });
      ids[`refund:${o.key}`] = r.refundCreate.refund.id;
      save();
    }
  }
  log(`Shopify seeding complete for ${shop}; apply log in ${LOG_DIR}/shopify-apply.json`);
  return ids;
}

// ---------------------------------------------------------------- Zoho Books (disposable organization, REST v3)
export async function seedZoho(dc: string, org: string, opts: { fetch?: Fetch; token?: string; log?: (s: string) => void } = {}) {
  const log = opts.log ?? console.log;
  const host = ZOHO_CURRENCY[dc] ? ZOHO_API[dc] : undefined;
  if (!host || !/^\d{1,30}$/.test(org)) throw new SeedRefused("usage: apply zoho <dc> <numeric organization_id>");
  need("SEED_APPROVAL_REF");
  approved(`zoho:${dc}:${org}`);
  const token = opts.token ?? need("ZOHO_SEED_ACCESS_TOKEN");
  const f = opts.fetch ?? fetch;
  const call = async (method: string, path: string, body?: unknown, query: Record<string, string> = {}) => {
    const q = new URLSearchParams({ organization_id: org, ...query });
    const r = await f(`https://${host}/books/v3${path}?${q}`, { method, redirect: "error",
      headers: { authorization: `Zoho-oauthtoken ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const out = await r.json() as any;
    if (!r.ok || out.code !== 0) throw new Error(`Zoho ${method} ${path}: ${r.status} ${String(out.message ?? "").slice(0, 300)}`);
    return out;
  };
  const orgs = (await call("GET", "/organizations")).organizations as { organization_id: string; name: string; currency_code: string; plan_name?: string }[];
  const target = orgs.find((o) => o.organization_id === org);
  if (!target || !target.name.startsWith(BUSINESS.name)) throw new SeedRefused(`refusing: organization ${org} is not the approved "${BUSINESS.name}" organization`);
  // Amounts are fictional and entered in the organization's own currency, which is fixed per data centre.
  const currency = ZOHO_CURRENCY[dc];
  if (target.currency_code !== currency) throw new SeedRefused(`organization currency must be ${currency} for the ${dc} data centre (found ${target.currency_code})`);
  const ids = loadLog("zoho");
  ids["org:currency"] = target.currency_code;
  ids["org:plan"] = target.plan_name ?? "unreported";
  const save = () => saveLog("zoho", `${dc}:${org}`, ids);
  for (const c of [...CUSTOMERS.map((c) => ({ ...c, type: "customer" })), ...SUPPLIERS.map((s) => ({ ...s, city: "", type: "vendor" }))]) {
    if (ids[`contact:${c.key}`]) continue;
    // Distinct contact names are required by Zoho; the ambiguous duplicate keeps the same person name with a suffix.
    const name = CUSTOMERS.filter((x) => x.name === c.name).length > 1 ? `${c.name} (${c.key})` : c.name;
    ids[`contact:${c.key}`] = (await call("POST", "/contacts", { contact_name: name, contact_type: c.type, email: c.email,
      contact_persons: [{ first_name: c.name.split(" ")[0], email: c.email, is_primary_contact: true }], notes: "Fictional Threadflo test contact" })).contact.contact_id;
    save();
  }
  for (const p of PRODUCTS) for (const v of p.variants) {
    if (ids[`item:${v.sku}`]) continue;
    ids[`item:${v.sku}`] = (await call("POST", "/items", { name: `${p.title}${v.option ? ` ${v.option}` : ""}`, sku: ACCOUNTING_SKU_OVERRIDES[v.sku] ?? v.sku,
      rate: Number(v.price), purchase_rate: Number(v.cost), unit: p.unit, product_type: "goods", description: p.supplierArticle ? `Supplier article ${p.supplierArticle}` : "" })).item.item_id;
    save();
  }
  const day = process.env.SEED_DAY ?? new Date().toISOString().slice(0, 10);
  for (const o of ORDERS.filter((o) => o.payment === "paid" && !o.cancelled)) {
    if (!ids[`invoice:${o.key}`]) {
      const t = orderTotals(o);
      const inv = await call("POST", "/invoices", {
        customer_id: ids[`contact:${o.customer}`], reference_number: o.key, date: day,
        line_items: o.lines.map((l) => ({ item_id: ids[`item:${l.sku}`], quantity: l.qty, rate: Number(variantFor(l.sku!).variant.price) })),
        ...(o.discountCode ? { discount: `${o.discountCode.percent}%`, discount_type: "entity_level", is_discount_before_tax: true } : {}),
        shipping_charge: Number(t.shipping), notes: o.note ?? "", }, { send: "false", ignore_auto_number_generation: "false" });
      ids[`invoice:${o.key}`] = inv.invoice.invoice_id;
      ids[`invoice_total:${o.key}`] = String(inv.invoice.total);
      save();
      await call("POST", `/invoices/${ids[`invoice:${o.key}`]}/status/sent`);
    }
    if (!ids[`payment:${o.key}`]) {
      const total = Number(ids[`invoice_total:${o.key}`]);
      ids[`payment:${o.key}`] = (await call("POST", "/customerpayments", { customer_id: ids[`contact:${o.customer}`], payment_mode: "banktransfer", amount: total, date: day,
        reference_number: `TEST-${o.key}`, invoices: [{ invoice_id: ids[`invoice:${o.key}`], amount_applied: total }] })).payment.payment_id;
      save();
    }
    if (o.refund && !ids[`creditnote:${o.key}`]) {
      ids[`creditnote:${o.key}`] = (await call("POST", "/creditnotes", { customer_id: ids[`contact:${o.customer}`], date: day, reference_number: `CN-${o.key}`,
        line_items: o.refund.lines.map((l) => ({ item_id: ids[`item:${l.sku}`], quantity: l.qty, rate: Number(variantFor(l.sku).variant.price) })) }, { ignore_auto_number_generation: "false" })).creditnote.creditnote_id;
      save();
    }
    log(`invoice ${o.key}`);
  }
  log(`Zoho seeding complete for ${dc}:${org} on ${day}; approve that day as the first-trial invoice window`);
  return ids;
}

// ---------------------------------------------------------------- Razorpay (test mode only)
export async function seedRazorpay(stage: "orders" | "refunds", opts: { fetch?: Fetch; log?: (s: string) => void } = {}) {
  const log = opts.log ?? console.log;
  need("SEED_APPROVAL_REF");
  const id = need("RAZORPAY_TEST_KEY_ID"), secret = need("RAZORPAY_TEST_KEY_SECRET");
  if (!id.startsWith("rzp_test_")) throw new SeedRefused("refusing: only Razorpay test-mode keys (rzp_test_…) may seed data");
  approved(`razorpay:test:${id}`);
  const f = opts.fetch ?? fetch;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await f(`https://api.razorpay.com${path}`, { method, redirect: "error", body: body ? JSON.stringify(body) : undefined,
      headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`, "content-type": "application/json" } });
    const out = await r.json() as any;
    if (!r.ok) throw new Error(`Razorpay ${method} ${path}: ${r.status} ${String(out?.error?.description ?? "").slice(0, 300)}`);
    return out;
  };
  const ids = loadLog("razorpay");
  if (stage === "orders") for (const o of ORDERS) {
    if (ids[`order:${o.key}`]) continue;
    ids[`order:${o.key}`] = (await call("POST", "/v1/orders", { amount: orderTotals(o).totalPaise, currency: BUSINESS.currency, receipt: o.key,
      notes: { business: BUSINESS.name, utm_campaign: o.utm ?? "" } })).id;
    saveLog("razorpay", "test-mode", ids);
    log(`order ${o.key}`);
  }
  else for (const o of ORDERS.filter((o) => o.refund)) {
    if (ids[`refund:${o.key}`]) continue;
    const payments = (await call("GET", `/v1/orders/${ids[`order:${o.key}`]}/payments`)).items.filter((p: any) => p.status === "captured");
    if (payments.length !== 1) throw new SeedRefused(`order ${o.key} needs exactly one captured test payment before refunding (found ${payments.length})`);
    ids[`payment:${o.key}`] = payments[0].id;
    ids[`refund:${o.key}`] = (await call("POST", `/v1/payments/${payments[0].id}/refund`, { amount: orderTotals(o).refundedPaise, speed: "normal", receipt: `R-${o.key}` })).id;
    saveLog("razorpay", "test-mode", ids);
  }
  return ids;
}

// ---------------------------------------------------------------- Meta (app sandbox ad account only)
export const META_SEED_VERSION = "v27.0";
/** Ad-set daily budget in the account's minor units; sandbox accounts never deliver, so nothing is spent. */
const META_DAILY_BUDGET: Record<string, string> = { INR: "20000", USD: "500" };
export async function seedMeta(act: string, opts: { fetch?: Fetch; token?: string; log?: (s: string) => void } = {}) {
  const log = opts.log ?? console.log;
  if (!/^act_[0-9]{1,32}$/.test(act)) throw new SeedRefused("ad account must be act_<digits>");
  need("SEED_APPROVAL_REF");
  approved(`meta:${act}`);
  const token = opts.token ?? need("META_SEED_ACCESS_TOKEN");
  const f = opts.fetch ?? fetch;
  const call = async (method: "GET" | "POST", path: string, params: Record<string, string> = {}) => {
    const q = new URLSearchParams(params);
    const url = `https://graph.facebook.com/${META_SEED_VERSION}${path}${method === "GET" && q.size ? `?${q}` : ""}`;
    const r = await f(url, { method, redirect: "error", headers: { authorization: `Bearer ${token}`, ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
      body: method === "POST" ? q.toString() : undefined });
    const out = await r.json().catch(() => ({})) as any;
    if (!r.ok || out.error) throw new Error(`Meta ${method} ${path}: ${r.status} ${[out?.error?.message, out?.error?.error_subcode, out?.error?.error_user_title, out?.error?.error_user_msg].filter(Boolean).join(" | ").slice(0, 600)}`);
    return out;
  };
  const a = await call("GET", `/${act}`, { fields: "id,account_id,name,currency,timezone_name,account_status,amount_spent" });
  if (a.id !== act || !String(a.name ?? "").startsWith(BUSINESS.name)) throw new SeedRefused(`refusing: ${act} is not the approved "${BUSINESS.name}" sandbox ad account`);
  if (String(a.amount_spent ?? "0") !== "0") throw new SeedRefused(`refusing: ${act} has spend recorded, so it is not an unused sandbox account`);
  const budget = META_DAILY_BUDGET[a.currency];
  if (!budget) throw new SeedRefused(`no fictional budget defined for currency ${a.currency}`);
  const ids = loadLog("meta");
  ids["account:currency"] = a.currency;
  ids["account:timezone"] = a.timezone_name ?? "";
  // Meta returns `business` only to tokens holding business_management, which neither credential carries.
  ids["account:business"] = "unreadable without business_management";
  const save = () => saveLog("meta", act, ids);
  save();
  // Adopt objects created by an earlier partial run (matched by exact name) instead of duplicating them.
  const existing = async (edge: string) => new Map(((await call("GET", `/${act}/${edge}`, { fields: "id,name", limit: "100" })).data as { id: string; name: string }[]).map((x) => [x.name, x.id]));
  const camps = await existing("campaigns"), sets = await existing("adsets");
  for (const c of CAMPAIGNS) {
    ids[`campaign:${c.key}`] ??= camps.get(c.name) ?? (await call("POST", `/${act}/campaigns`, { name: c.name, objective: c.objective, status: "PAUSED",
      special_ad_categories: "[]", is_adset_budget_sharing_enabled: "false" })).id;
    save();
    ids[`adset:${c.key}`] ??= sets.get(c.adset) ?? (await call("POST", `/${act}/adsets`, { name: c.adset, campaign_id: ids[`campaign:${c.key}`], status: "PAUSED",
      daily_budget: budget, // No pixel or website exists, so no destination; Meta accepts REACH for both objectives (validated live).
      billing_event: "IMPRESSIONS", optimization_goal: "REACH", bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      targeting: JSON.stringify({ geo_locations: { countries: ["IN"] }, targeting_automation: { advantage_audience: 0 } }) })).id;
    save();
    log(`campaign ${c.key}`);
  }
  // shortcut: no ads are created; an ad needs a Facebook Page creative, which this sandbox has none of. Add a test Page to seed ads.
  log(`Meta seeding complete for ${act} (${a.currency}, ${a.timezone_name}); all objects PAUSED`);
  return ids;
}

// ---------------------------------------------------------------- plan (offline)
export function plan() {
  return {
    expected: expectedResults(),
    razorpayPayments: ORDERS.map((o) => ({ order: o.key, amountPaise: orderTotals(o).totalPaise,
      instrument: o.payment === "failed" ? "Razorpay published test card or UPI ID documented to fail" : "Razorpay published test card or UPI ID documented to succeed" })),
    shiprocketOrders: ORDERS.filter((o) => o.shipments.length).flatMap((o) => o.shipments.map((s, i) => ({
      order_id: o.shipments.length > 1 ? `${o.key}-${i + 1}` : o.key, order_date: "<seeding day> 10:00", pickup_location: LOCATIONS.find((l) => l.key === s.location)!.name,
      billing_customer_name: "Test", billing_last_name: "Customer", billing_address: "Fictional test address", billing_city: "Surat", billing_pincode: "<owner-approved test pincode>",
      billing_state: "Gujarat", billing_country: "India", billing_email: CUSTOMERS.find((c) => c.key === o.customer)!.email, billing_phone: "<owner's own number or blank if accepted>",
      shipping_is_billing: true, payment_method: "Prepaid", sub_total: Number(orderTotals(o).total), length: 30, breadth: 20, height: 5, weight: 0.5,
      order_items: s.lines.map((l) => ({ name: variantFor(l.sku).product.title, sku: l.sku, units: l.qty, selling_price: variantFor(l.sku).variant.price })),
      _rule: "Create order only (POST /orders/create/adhoc). Never assign AWB, request pickup, generate labels/manifests or recharge the wallet." }))),
    delhiveryStaging: { host: "https://staging-express.delhivery.com", references: expectedResults().delhivery.stagingAwbs,
      rule: "Staging manifests only, created with a Delhivery-issued staging token. Never the production host." },
    metaSandbox: CAMPAIGNS.map((c) => ({ campaign: { name: c.name, objective: c.objective, status: "PAUSED", special_ad_categories: [] },
      adset: { name: c.adset, status: "PAUSED", daily_budget: "<minimum, sandbox never delivers>" }, ad: { name: c.ad, status: "PAUSED", url_tags: `utm_source=meta&utm_campaign=${c.key}` } })),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, provider, ...rest] = process.argv.slice(2);
  try {
    if (cmd === "plan") {
      const out = provider ?? join(LOG_DIR, "plan");
      mkdirSync(out, { recursive: true });
      const p = plan();
      writeFileSync(join(out, "expected-results.json"), JSON.stringify(p.expected, null, 2));
      writeFileSync(join(out, "seed-plan.json"), JSON.stringify(p, null, 2));
      console.log(`wrote ${out}/expected-results.json and seed-plan.json`);
    } else if (cmd === "apply" && provider === "shopify") await seedShopify(rest[0]);
    else if (cmd === "apply" && provider === "zoho") await seedZoho(rest[0], rest[1]);
    else if (cmd === "apply" && provider === "razorpay" && (rest[0] === "orders" || rest[0] === "refunds")) await seedRazorpay(rest[0]);
    else if (cmd === "apply" && provider === "meta") await seedMeta(rest[0]);
    else throw new SeedRefused("usage: plan [outDir] | apply shopify <shop> | apply zoho <dc> <org> | apply razorpay orders|refunds | apply meta act_<id>");
  } catch (e) {
    console.error(e instanceof SeedRefused ? `REFUSED: ${e.message}` : e);
    process.exit(1);
  }
}
