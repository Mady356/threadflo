// Offline self-check for the Threadflo Test Textiles seeders. Fake transports only; no provider is contacted.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ORDERS, PRODUCTS, expectedResults, orderTotals } from "./business";
import { SeedRefused, plan, seedMeta, seedRazorpay, seedShopify, seedZoho } from "./seed.mts";

let passed = 0;
const pass = (n: string) => { passed++; console.log(`PASS ${n}`); };
const work = mkdtempSync(join(tmpdir(), "ttt-seed-"));
process.chdir(work);
process.env.SEED_APPROVAL_REF = "synthetic-seed-approval";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

try {
  // S01 expected totals
  const t = Object.fromEntries(ORDERS.map((o) => [o.key, orderTotals(o)]));
  assert.equal(t["TTT-1001"].total, "2396.00");
  assert.equal(t["TTT-1002"].discount, "349.90");
  assert.equal(t["TTT-1002"].total, "3248.10");
  assert.equal(t["TTT-1003"].refunded, "1299.00");
  assert.equal(t["TTT-1004"].refunded, "999.00");
  assert.equal(t["TTT-1006"].total, "449.00");
  const e = expectedResults();
  assert.equal(e.shopify.variants, PRODUCTS.reduce((s, p) => s + p.variants.length, 0));
  assert.equal(e.zoho.invoices, 4);
  assert.equal(e.zoho.creditNotes, 1);
  assert.equal(e.razorpay.failedPayments, 1);
  assert.deepEqual(e.shopify.fulfillmentsWithoutTracking, ["TTT-1005"]);
  assert.equal(e.meta.insightsRows, 0);
  assert.ok(JSON.stringify(plan()).includes("Never assign AWB"));
  const text = JSON.stringify(plan());
  assert.ok(!/@(?!.*\.invalid)[a-z0-9.-]+\.(com|in|org)\b/i.test(text.replace(/[a-z0-9.-]+\.invalid/g, "")), "only .invalid emails");
  pass("S01 fictional totals, discounts, refunds and the expected-results manifest are internally consistent");

  // S02 Shopify: refuses anything but the named Threadflo development store
  const shop = "threadflo-test-textiles.myshopify.com";
  const shopFake = (plan: { partnerDevelopment: boolean }, name = "Threadflo Test Textiles") => {
    const calls: any[] = [];
    let n = 0;
    const id = (t: string) => `gid://shopify/${t}/${++n}`;
    const foSku = new Map<string, string>();
    const f = (async (url: string, init: RequestInit) => {
      assert.equal(url, `https://${shop}/admin/api/2026-10/graphql.json`);
      assert.equal(init.redirect, "error");
      const { query, variables } = JSON.parse(String(init.body));
      calls.push({ query, variables });
      if (query.includes("shop {")) return json({ data: { shop: { id: "gid://shopify/Shop/7001", myshopifyDomain: shop, name, currencyCode: "USD", plan } } });
      if (query.includes("locations(")) return json({ data: { locations: { nodes: [] } } });
      if (query.includes("orders(first:2")) return json({ data: { orders: { nodes: [] } } });
      if (query.includes("locationAdd")) return json({ data: { locationAdd: { location: { id: id("Location") }, userErrors: [] } } });
      if (query.includes("productSet")) return json({ data: { productSet: { userErrors: [], product: { id: id("Product"), variants: { nodes: variables.i.variants.map((v: any) => ({ id: id("ProductVariant"), sku: v.inventoryItem.sku })) } } } } });
      if (query.includes("orderCreate")) return json({ data: { orderCreate: { userErrors: [], order: { id: id("Order"),
        lineItems: { nodes: variables.o.lineItems.map((l: any) => ({ id: id("LineItem"), sku: l.variantId ? `sku-of-${l.variantId}` : null })) },
        transactions: [{ id: id("OrderTransaction"), kind: "SALE", status: variables.o.transactions[0].status }] } } } });
      if (query.includes("fulfillmentOrders(")) {
        // One open fulfillment order at the default location covering every line.
        return json({ data: { order: { fulfillmentOrders: { nodes: [{ id: id("FulfillmentOrder"), status: "OPEN", assignedLocation: { location: { id: "gid://shopify/Location/default" } },
          lineItems: { nodes: ["TTT-KUR-001-M", "TTT-DUP-003", "TTT-SAR-002-RED", "TTT-KUR-001-S", "TTT-SHR-005-M", "TTT-SAR-002-BLU", "TTT-KUR-001-L"].map((sku) => { const li = id("FulfillmentOrderLineItem"); foSku.set(li, sku); return { id: li, sku, remainingQuantity: 5 }; }) } }] } } } });
      }
      if (query.includes("fulfillmentOrderMove")) return json({ data: { fulfillmentOrderMove: { userErrors: [], movedFulfillmentOrder: { id: id("FulfillmentOrder"),
        lineItems: { nodes: variables.items.map((i: any) => ({ id: i.id, sku: foSku.get(i.id), remainingQuantity: i.quantity })) } } } } });
      if (query.includes("fulfillmentCreate")) return json({ data: { fulfillmentCreate: { userErrors: [], fulfillment: { id: id("Fulfillment") } } } });
      if (query.includes("orderCancel")) return json({ data: { orderCancel: { job: { id: id("Job") }, orderCancelUserErrors: [], userErrors: [] } } });
      if (query.includes("refundCreate")) return json({ data: { refundCreate: { userErrors: [], refund: { id: id("Refund") } } } });
      throw new Error(`unexpected query ${query.slice(0, 80)}`);
    }) as unknown as typeof fetch;
    return { f, calls };
  };
  process.env.SEED_APPROVED_ACCOUNT = "shopify:another-store.myshopify.com";
  await assert.rejects(seedShopify(shop, { fetch: shopFake({ partnerDevelopment: true }).f, token: "shpat_synthetic", log: () => {} }), /SEED_APPROVED_ACCOUNT/);
  process.env.SEED_APPROVED_ACCOUNT = `shopify:${shop}`;
  await assert.rejects(seedShopify(shop, { fetch: shopFake({ partnerDevelopment: false }).f, token: "shpat_synthetic", log: () => {} }), SeedRefused);
  await assert.rejects(seedShopify(shop, { fetch: shopFake({ partnerDevelopment: true }, "Real Shop").f, token: "shpat_synthetic", log: () => {} }), SeedRefused);
  await assert.rejects(seedShopify("evil.example.com", { token: "x" }), SeedRefused);
  pass("S02 Shopify seeding refuses a non-development store, another business name or a non-myshopify host");

  // S03 Shopify: complete run suppresses every notification and never logs the token
  // The fake's line items carry synthetic SKUs, so refund line lookup uses the recorded IDs; the run must still finish.
  const { f, calls } = shopFake({ partnerDevelopment: true });
  const ids = await seedShopify(shop, { fetch: f, token: "shpat_synthetic_secret", log: () => {} });
  const creates = calls.filter((c) => c.query.includes("orderCreate"));
  assert.equal(creates.length, ORDERS.length);
  assert.ok(creates.every((c) => c.variables.x.sendReceipt === false && c.variables.x.sendFulfillmentReceipt === false));
  assert.ok(calls.filter((c) => c.query.includes("fulfillmentCreate")).every((c) => c.variables.f.notifyCustomer === false));
  assert.ok(calls.filter((c) => c.query.includes("refundCreate")).every((c) => c.variables.i.notify === false));
  assert.ok(calls.some((c) => c.query.includes("orderCancel") && c.query.includes("notifyCustomer:false")));
  assert.ok(calls.some((c) => c.query.includes("discountCode") || JSON.stringify(c.variables).includes("TTTTEST10")));
  assert.equal(Object.keys(ids).filter((k) => k.startsWith("fulfillment:")).length, expectedResults().shopify.fulfillments);
  const log = readFileSync(".research-seed/shopify-apply.json", "utf8");
  assert.ok(log.includes('"shop:gid": "gid://shopify/Shop/7001"'), "shop id recorded for the approval");
  assert.ok(!log.includes("shpat_synthetic_secret"));
  const again = shopFake({ partnerDevelopment: true });
  await seedShopify(shop, { fetch: again.f, token: "shpat_synthetic", log: () => {} });
  assert.equal(again.calls.filter((c) => !c.query.includes("shop {")).length, 0, "rerun is idempotent from the apply log");
  pass("S03 Shopify seeding suppresses receipts and notifications, records IDs without secrets, and reruns idempotently");

  // S03b client credentials: the seeder requests its own 24-hour token for the approved shop only
  process.env.SHOPIFY_SEED_CLIENT_ID = "seed-client"; process.env.SHOPIFY_SEED_CLIENT_SECRET = "seed-secret";
  const cc = shopFake({ partnerDevelopment: true });
  let grant: any = null;
  const ccFetch = (async (url: string, init: RequestInit) => {
    if (url === `https://${shop}/admin/oauth/access_token`) { grant = JSON.parse(String(init.body)); return json({ access_token: "shpat_from_grant", scope: "write_orders" }); }
    return (cc.f as any)(url, init);
  }) as unknown as typeof fetch;
  await seedShopify(shop, { fetch: ccFetch, log: () => {} });
  assert.deepEqual(grant, { grant_type: "client_credentials", client_id: "seed-client", client_secret: "seed-secret" });
  assert.ok(!readFileSync(".research-seed/shopify-apply.json", "utf8").includes("shpat_from_grant"));
  delete process.env.SHOPIFY_SEED_CLIENT_ID; delete process.env.SHOPIFY_SEED_CLIENT_SECRET;

  // S04 Zoho: target verification and notification suppression
  const zohoFake = (name: string, currency = "USD") => {
    const calls: { method: string; url: URL; body: any }[] = [];
    let n = 0;
    const f = (async (url: string, init: RequestInit) => {
      const u = new URL(url);
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method: String(init.method), url: u, body });
      assert.equal(u.searchParams.get("organization_id"), "60000000001");
      const p = u.pathname.replace("/books/v3", "");
      if (p === "/organizations") return json({ code: 0, organizations: [{ organization_id: "60000000001", name, currency_code: currency, plan_name: "Student Edition" }] });
      if (p === "/contacts") return json({ code: 0, contact: { contact_id: `c${++n}` } });
      if (p === "/items") return json({ code: 0, item: { item_id: `i${++n}` } });
      if (p === "/invoices") return json({ code: 0, invoice: { invoice_id: `inv${++n}`, total: 100 } });
      if (p.endsWith("/status/sent")) return json({ code: 0 });
      if (p === "/customerpayments") return json({ code: 0, payment: { payment_id: `p${++n}` } });
      if (p === "/creditnotes") return json({ code: 0, creditnote: { creditnote_id: `cn${++n}` } });
      throw new Error(`unexpected ${p}`);
    }) as unknown as typeof fetch;
    return { f, calls };
  };
  process.env.SEED_APPROVED_ACCOUNT = "zoho:com:60000000002";
  await assert.rejects(seedZoho("com", "60000000001", { fetch: zohoFake("Threadflo Test Textiles").f, token: "z", log: () => {} }), /SEED_APPROVED_ACCOUNT/);
  process.env.SEED_APPROVED_ACCOUNT = "zoho:com:60000000001";
  await assert.rejects(seedZoho("com", "60000000001", { fetch: zohoFake("Someone Else Pvt").f, token: "z", log: () => {} }), SeedRefused);
  await assert.rejects(seedZoho("com", "60000000001", { fetch: zohoFake("Threadflo Test Textiles", "INR").f, token: "z", log: () => {} }), /currency must be USD/);
  await assert.rejects(seedZoho("eu", "60000000001", { token: "z" }), SeedRefused, "only reviewed data centres");
  await assert.rejects(seedZoho("xx", "60000000001", { token: "z" }), SeedRefused);
  // Seeders only ever call their pinned provider API host; no shipping, payment-capture or notification endpoint exists in them.
  const source = readFileSync(new URL("./seed.mts", import.meta.url), "utf8");
  for (const forbidden of ["/courier/", "/assign/awb", "generate/pickup", "/wallet", "cmu/create", "/payments/create", "/capture", "sendReceipt: true", "notifyCustomer: true", "send: \"true\""])
    assert.ok(!source.includes(forbidden), forbidden);
  const z = zohoFake("Threadflo Test Textiles (Disposable)");
  await seedZoho("com", "60000000001", { fetch: z.f, token: "zoho_secret", log: () => {} });
  const invoices = z.calls.filter((c) => c.method === "POST" && c.url.pathname.endsWith("/invoices"));
  assert.equal(invoices.length, 4);
  assert.ok(invoices.every((c) => c.url.searchParams.get("send") === "false"));
  assert.ok(z.calls.every((c) => c.url.host === "www.zohoapis.com"));
  assert.ok(invoices.every((c) => !("is_inclusive_tax" in c.body)), "no tax-inclusive flag without a tax");
  assert.equal(z.calls.filter((c) => c.url.pathname.endsWith("/creditnotes")).length, 1);
  assert.ok(z.calls.filter((c) => c.url.pathname.endsWith("/items")).some((c) => c.body.sku === "TTT-KUR-001M"), "ambiguous accounting SKU");
  const zlog = readFileSync(".research-seed/zoho-apply.json", "utf8");
  assert.ok(!zlog.includes("zoho_secret"));
  assert.ok(zlog.includes('"org:plan": "Student Edition"') && zlog.includes('"org:currency": "USD"'), "plan and currency recorded");
  pass("S04 Zoho seeding verifies the named organization, never emails invoices, and creates the ambiguous SKU");

  // S05 Razorpay: live keys refused
  process.env.RAZORPAY_TEST_KEY_ID = "rzp_live_synthetic";
  process.env.RAZORPAY_TEST_KEY_SECRET = "x";
  await assert.rejects(seedRazorpay("orders", { fetch: (() => { throw new Error("no call"); }) as never }), SeedRefused);
  process.env.RAZORPAY_TEST_KEY_ID = "rzp_test_synthetic";
  process.env.SEED_APPROVED_ACCOUNT = "razorpay:test:rzp_test_synthetic";
  const rz: string[] = [];
  await seedRazorpay("orders", { log: () => {}, fetch: (async (url: string, init: RequestInit) => { rz.push(`${init.method} ${url}`); return json({ id: `order_${rz.length}` }); }) as never });
  assert.equal(rz.length, ORDERS.length);
  assert.ok(rz.every((c) => c === "POST https://api.razorpay.com/v1/orders"));
  delete process.env.SEED_APPROVAL_REF;
  await assert.rejects(seedRazorpay("refunds"), SeedRefused);
  pass("S05 Razorpay seeding accepts only test-mode keys and a recorded seeding approval");

  // S06 Meta: only the approved sandbox, only PAUSED objects, idempotent by name, business recorded
  process.env.SEED_APPROVAL_REF = "synthetic-seed-approval";
  const act = "act_1549531426935220";
  const metaFake = (acct: Record<string, unknown>, existing: { campaigns: any[]; adsets: any[] } = { campaigns: [], adsets: [] }) => {
    const calls: { method: string; url: URL; body: URLSearchParams }[] = [];
    const f = (async (u: string, init: RequestInit) => {
      const url = new URL(u); const body = new URLSearchParams(String(init.body ?? ""));
      calls.push({ method: String(init.method), url, body });
      if (url.pathname === `/v27.0/${act}`) return json(acct);
      if (init.method === "GET") return json({ data: url.pathname.endsWith("/campaigns") ? existing.campaigns : existing.adsets });
      return json({ id: String(calls.length) });
    }) as never;
    return { f, calls };
  };
  const acct = { id: act, account_id: act.slice(4), name: "Threadflo Test Textiles Sandbox", currency: "INR", amount_spent: "0" };
  process.env.SEED_APPROVED_ACCOUNT = "meta:act_999";
  await assert.rejects(seedMeta(act, { fetch: metaFake(acct).f, token: "meta_secret", log: () => {} }), SeedRefused);
  process.env.SEED_APPROVED_ACCOUNT = `meta:${act}`;
  await assert.rejects(seedMeta(act, { fetch: metaFake({ ...acct, name: "Someone Else" }).f, token: "meta_secret", log: () => {} }), SeedRefused);
  await assert.rejects(seedMeta(act, { fetch: metaFake({ ...acct, amount_spent: "120" }).f, token: "meta_secret", log: () => {} }), SeedRefused);
  const m = metaFake(acct);
  const mids = await seedMeta(act, { fetch: m.f, token: "meta_secret", log: () => {} });
  const posts = m.calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 4);
  assert.ok(posts.every((c) => c.body.get("status") === "PAUSED" && c.url.host === "graph.facebook.com"));
  assert.ok(posts.every((c) => !/\/ads$|adcreatives/.test(c.url.pathname)), "no ads or creatives");
  assert.equal(mids["account:business"], "unreadable without business_management");
  assert.ok(!m.calls[0].url.searchParams.get("fields")!.includes("business"), "business field needs business_management");
  assert.ok(!readFileSync(".research-seed/meta-apply.json", "utf8").includes("meta_secret"));
  rmSync(".research-seed/meta-apply.json");
  const rerun = metaFake(acct, { campaigns: [{ id: "c1", name: "TTT Diwali Sarees (TEST)" }, { id: "c2", name: "TTT Kurta Retargeting (TEST)" }], adsets: [{ id: "s1", name: "TTT Sarees Gujarat (TEST)" }, { id: "s2", name: "TTT Kurta Visitors (TEST)" }] });
  await seedMeta(act, { fetch: rerun.f, token: "meta_secret", log: () => {} });
  assert.equal(rerun.calls.filter((c) => c.method === "POST").length, 0, "rerun adopts by name");
  pass("S06 Meta seeding writes only PAUSED campaigns/ad sets to the approved unused sandbox and adopts on rerun");
} finally {
  process.chdir("/");
  rmSync(work, { recursive: true, force: true });
}
console.log(`${passed}/6 seed checks passed`);
if (passed !== 6) process.exit(1);
