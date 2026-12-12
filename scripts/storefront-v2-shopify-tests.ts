import assert from "node:assert/strict";
import { createGuardedHttp, textBytes } from "../lib/research/http";
import type { AdapterContext } from "../lib/research/contract";
import { readShopifyStorefrontEvidence, STOREFRONT_SHOPIFY_PROFILE, STOREFRONT_SHOPIFY_QUERIES, type ShopifyStorefrontGrant } from "../lib/server/storefront-shopify-profile";

async function main() {
  let passed = 0;
  const test = async (name: string, run: () => unknown | Promise<unknown>) => { await run(); passed++; console.log(`PASS ${name}`); };
  const host = "synthetic-catalog.myshopify.com", accountId = "gid://shopify/Shop/7", actor = { businessId: "test-business", entityId: "test-store" };
  const grant: ShopifyStorefrontGrant = { id: "synthetic-read-grant", purpose: "storefront_read", ...actor, shopHost: host, externalAccountId: accountId, expiresAt: new Date(Date.now() + 3600000).toISOString() };
  const identity = (scopes = ["read_products"], currency = "INR", actualHost = host) => ({ data: { shop: { id: accountId, name: "Synthetic shop", myshopifyDomain: actualHost, currencyCode: currency }, currentAppInstallation: { accessScopes: scopes.map(handle => ({ handle })) } } });
  const product = () => ({ data: { products: { pageInfo: { hasNextPage: false, endCursor: null as string | null }, nodes: [{ id: "gid://shopify/Product/12", title: "Synthetic vessel", handle: "vessel", description: "A product description; not verified material or measurements.", onlineStoreUrl: "https://public-synthetic.example/products/vessel", updatedAt: "2026-12-10T10:00:00.000Z", variants: { pageInfo: { hasNextPage: false, endCursor: null as string | null }, nodes: [
    { id: "gid://shopify/ProductVariant/13", title: "Ink", selectedOptions: [{ name: "Finish", value: "Ink" }], price: "1399.99", availableForSale: false, updatedAt: "2026-12-10T10:00:00.000Z" },
    { id: "gid://shopify/ProductVariant/14", title: "Chalk", selectedOptions: [{ name: "Finish", value: "Chalk" }], price: "1499.99", availableForSale: true, updatedAt: "2026-12-10T10:00:00.000Z" },
  ] }, collections: { pageInfo: { hasNextPage: false }, nodes: [] } }] } } });
  function context(respond: (operation: string) => unknown) {
    const requests: string[] = [];
    const http = createGuardedHttp(STOREFRONT_SHOPIFY_PROFILE, async request => { assert.equal(new URL(request.url).hostname, host); const sent = JSON.parse(request.body!); requests.push(sent.operationName); return { status: 200, headers: { "content-type": "application/json" }, bytes: textBytes(JSON.stringify(respond(sent.operationName))) }; }, { connectionHost: host });
    const ctx: AdapterContext = { connection: { id: "synthetic-connection", tenantId: actor.businessId, externalAccountId: accountId, host }, credentials: { access_token: "synthetic-not-a-real-token" }, http };
    return { ctx, requests };
  }
  await test("Minimal Shopify scope/profile never requests orders, customers, financials, themes or arbitrary GraphQL", () => {
    assert.deepEqual(STOREFRONT_SHOPIFY_PROFILE.auth.requiredPermissions, ["read_products"]);
    assert.ok(!/\b(?:orders|customers|transactions|theme|inventoryLevels)\s*\(/.test(STOREFRONT_SHOPIFY_QUERIES.StorefrontProducts));
    assert.throws(() => STOREFRONT_SHOPIFY_PROFILE.endpoints[0].assertReadOnly!(JSON.stringify({ query: "mutation { productDelete(input:{id:\"x\"}) { deletedProductId } }" })));
    assert.throws(() => STOREFRONT_SHOPIFY_PROFILE.endpoints[0].assertReadOnly!(JSON.stringify({ query: "query Customer { customers(first:1) { nodes { id } } }" })));
  });
  await test("Missing read_products is explicit and makes no product call", async () => {
    const { ctx, requests } = context(() => identity([]));
    const result = await readShopifyStorefrontEvidence({ actor, grant, context: ctx });
    assert.equal(result.status, "scope_missing"); assert.equal(result.products.length, 0); assert.equal(requests.length, 1); assert.ok(result.missingCapabilities.some(value => value.includes("read_products")));
  });
  await test("Exact native variant prices/options/availability preserve missing stock and measurement truth", async () => {
    const { ctx, requests } = context(op => op === "StorefrontIdentity" ? identity() : product());
    const result = await readShopifyStorefrontEvidence({ actor, grant, context: ctx });
    assert.deepEqual(requests, ["StorefrontIdentity", "StorefrontProducts"]); assert.equal(result.products[0].variants[0].priceMinor, 139999); assert.equal(result.products[0].variants[1].priceMinor, 149999); assert.equal(result.products[0].variants[0].availableForSale, false); assert.equal(result.products[0].variants[1].availableForSale, true);
    assert.equal(result.products[0].variants[0].availableToSell, null); assert.equal(result.products[0].variants[0].reserved, null); assert.equal(result.products[0].variants[0].measurements, null); assert.ok(result.products[0].native);
  });
  await test("Cross-business/store/account/host and expired grants are refused before any HTTP", async () => {
    const { ctx, requests } = context(() => identity());
    for (const change of [{ businessId: "another-business" }, { entityId: "another-store" }, { shopHost: "elsewhere.myshopify.com" }, { externalAccountId: "gid://shopify/Shop/99" }, { expiresAt: "2020-01-01T00:00:00.000Z" }]) await assert.rejects(readShopifyStorefrontEvidence({ actor, grant: { ...grant, ...change }, context: ctx }), /grant/);
    assert.equal(requests.length, 0);
  });
  await test("Provider-confirmed identity mismatch and write-capable scope are refused", async () => {
    const changed = context(() => identity(["read_products"], "INR", "different.myshopify.com"));
    await assert.rejects(readShopifyStorefrontEvidence({ actor, grant, context: changed.ctx }), /identity/); assert.equal(changed.requests.length, 1);
    const writable = context(() => identity(["read_products", "write_themes"]));
    await assert.rejects(readShopifyStorefrontEvidence({ actor, grant, context: writable.ctx }), /read-only/); assert.equal(writable.requests.length, 1);
  });
  await test("Nested/root truncation stays partial and unknown currency precision is unavailable", async () => {
    const { ctx } = context(op => { if (op === "StorefrontIdentity") return identity(["read_products"], "JPY"); const raw = product(); raw.data.products.pageInfo = { hasNextPage: true, endCursor: "cursor-next" }; raw.data.products.nodes[0].variants.pageInfo.hasNextPage = true; return raw; });
    const result = await readShopifyStorefrontEvidence({ actor, grant, context: ctx });
    assert.equal(result.status, "partial"); assert.equal(result.nextCursor, "cursor-next"); assert.equal(result.products[0].variants[0].priceMinor, null); assert.ok(result.partialReasons.length >= 2); assert.ok(result.missingCapabilities.some(value => value.includes("precision")));
  });
  await test("GraphQL partial errors never silently supply complete product facts", async () => {
    const { ctx } = context(op => op === "StorefrontIdentity" ? identity() : { ...product(), errors: [{ message: "synthetic partial field denial" }] });
    await assert.rejects(readShopifyStorefrontEvidence({ actor, grant, context: ctx }), /incomplete facts/);
    const bounded = context(() => identity()); await assert.rejects(readShopifyStorefrontEvidence({ actor, grant, context: bounded.ctx, first: 11 }), /budget/); assert.equal(bounded.requests.length, 0);
  });
  console.log(`${passed}/${passed} minimal Shopify evidence profile groups passed. All HTTP responses synthetic; live Shopify calls 0.`);
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
