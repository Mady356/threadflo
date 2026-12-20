/** Read-only guards for the Shopify and Razorpay merchant connections. No network, no database. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { assertReadOnlyScopes, normaliseShop, verifyCallback } from "../lib/integrations/providers/shopify";
import { assertReadOnly } from "../lib/integrations/providers/razorpay";

const code = (fn: () => unknown) => { try { fn(); return "ok"; } catch (e) { return (e as { code?: string }).code ?? "threw"; } };

// Shop address: the forms an owner is likely to type or paste.
assert.equal(normaliseShop("Example-Caps"), "example-caps.myshopify.com");
assert.equal(normaliseShop(" https://example-caps.myshopify.com/admin/products "), "example-caps.myshopify.com");
assert.equal(normaliseShop("https://admin.shopify.com/store/example-caps/orders"), "example-caps.myshopify.com");
for (const bad of ["", "example.com", "evil.myshopify.com.attacker.io", "a b.myshopify.com", "-x.myshopify.com"])
  assert.equal(code(() => normaliseShop(bad)), "shop_invalid", bad);

// Scopes: read scopes only, and products must be among them.
assert.deepEqual(assertReadOnlyScopes("read_products, read_orders,read_products"), ["read_products", "read_orders"]);
assert.equal(code(() => assertReadOnlyScopes("read_products,write_products")), "extra_permissions");
assert.equal(code(() => assertReadOnlyScopes("read_orders")), "scope_missing");
assert.equal(code(() => assertReadOnlyScopes("")), "scope_missing");
assert.equal(code(() => assertReadOnlyScopes(undefined)), "scope_missing");

// Callback signature: Shopify's HMAC over the sorted query, bound to the shop and fresh.
const secret = "test-secret", shop = "example-caps.myshopify.com", now = 1_800_000_000_000;
const sign = (entries: Record<string, string>) => {
  const q = new URLSearchParams(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)));
  q.set("hmac", createHmac("sha256", secret).update(q.toString().replaceAll("+", "%20")).digest("hex"));
  return q;
};
const base = { code: "abc", shop, state: "s1", timestamp: String(now / 1000), host: "YWRtaW4" };
verifyCallback(sign(base), shop, secret, now);
assert.equal(code(() => verifyCallback(sign(base), "other.myshopify.com", secret, now)), "invalid_callback", "other shop");
assert.equal(code(() => verifyCallback(sign(base), shop, "wrong", now)), "invalid_callback", "wrong secret");
assert.equal(code(() => verifyCallback(sign(base), shop, secret, now + 5 * 60_000)), "invalid_callback", "stale");
const tampered = sign(base); tampered.set("code", "stolen");
assert.equal(code(() => verifyCallback(tampered, shop, secret, now)), "invalid_callback", "tampered code");
const doubled = sign(base); doubled.append("shop", shop);
assert.equal(code(() => verifyCallback(doubled, shop, secret, now)), "invalid_callback", "duplicate key");

// Razorpay: exactly read_only, in either shape the provider returns.
assertReadOnly("read_only"); assertReadOnly(["read_only"]);
for (const bad of ["read_write", "read_only read_write", ["read_only", "read_write"], [], undefined])
  assert.equal(code(() => assertReadOnly(bad)), "extra_permissions");

console.log("PASS provider connections: shop address forms, read-only scopes, signed fresh shop-bound callback, exact Razorpay read_only");
