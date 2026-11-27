import { createHash } from "node:crypto";
import { RAZORPAY_API, RAZORPAY_AUTH } from "../../lib/research/adapters/razorpay";
import { SHOPIFY_API, SHOPIFY_QUERIES, SHOPIFY_VERSION } from "../../lib/research/adapters/shopify";
import type { Transport } from "../../lib/research/http";
import { canonicalJson } from "../../lib/research/json";
import { syntheticPdf } from "../../lib/research/simulators";
import { feeInvoiceId, gid, lines, list, orderId, razorRows, rootNames, settlementDay, shopAccount, shopRows } from "./commerce-fixture-data";

export const shopHost = "cotton-house.myshopify-fixture.test";
export const otherShopHost = "silk-room.myshopify-fixture.test";
export const shopToken = "shpat_fixture_cotton-house";
export const razorpayToken = "rzp_fixture_cotton-house";
export const razorpayAccount = "acc_cotton_house";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({ status, bytes: Buffer.from(canonicalJson(body)), headers });
const gql = (data: unknown, errors?: unknown[]) => json({ data, errors }, 200, { "x-shopify-api-version": SHOPIFY_VERSION });
const scopes = ["read_orders", "read_locations", "read_markets", "read_publications", "read_products", "read_metaobjects", "read_inventory",
  "read_inventory_transfers", "read_draft_orders", "read_customers", "read_merchant_managed_fulfillment_orders", "read_discounts", "read_returns"];
const keys = Object.keys(rootNames).sort((a, b) => b.length - a.length);

export class CommerceFixtures {
  edited = false;
  wrongAccount = false;
  wrongHost = false;
  writeScope = false;
  expired = false;
  throttled = false;
  rateLimited = false;
  partial = false;
  repeatNested = false;
  badChecksum = false;
  readonly requests: { method?: string; path: string; operation?: string }[] = [];

  readonly transport: Transport = async (request) => {
    const url = new URL(request.url);
    const path = url.pathname;
    const body = request.body ? JSON.parse(request.body) : {};
    this.requests.push({ method: request.method, path, operation: body.operationName });
    if (url.hostname === RAZORPAY_AUTH && path === "/token" && body.code === "commerce-fixture")
      return json({ access_token: razorpayToken, scope: this.writeScope ? "read_write" : "read_only" });
    if (url.hostname === shopHost || url.hostname === otherShopHost) {
      const label = url.hostname.split(".")[0];
      if (path === "/admin/oauth/access_token" && body.code === "commerce-fixture")
        return json({ access_token: "shpat_fixture_" + label });
      if (this.expired || request.headers?.["x-shopify-access-token"] !== "shpat_fixture_" + label) return json({}, 401);
      if (path !== SHOPIFY_API || !Object.hasOwn(SHOPIFY_QUERIES, body.operationName) || SHOPIFY_QUERIES[body.operationName] !== body.query)
        return json({}, 404);
      if (body.operationName === "ShopIdentity") {
        return gql({
          shop: { id: url.hostname === shopHost && !this.wrongAccount ? shopAccount : gid("Shop", 111), name: "Synthetic " + label,
            myshopifyDomain: this.wrongHost ? otherShopHost : url.hostname },
          currentAppInstallation: { accessScopes: [...scopes, ...(this.writeScope ? ["write_unlisted_permission"] : [])].map((handle) => ({ handle })) },
        });
      }
      if (this.throttled) return gql(null, [{ extensions: { code: "THROTTLED" } }]);
      const op = String(body.operationName).slice("Shopify_".length);
      const key = keys.find((name) => op === name || op.startsWith(name + "_"));
      if (!key) return json({}, 404);
      if (key === "shop") return gql({ shop: { id: url.hostname === shopHost ? shopAccount : gid("Shop", 111), name: "Synthetic " + label, myshopifyDomain: url.hostname,
        currencyCode: "INR", taxesIncluded: false } });
      const variables = body.variables;
      if (op !== key) {
        const field = op.slice(key.length + 1);
        const nodes = key === "orders" && field === "lineItems" && variables.id === orderId ? lines : [];
        const page = list(nodes, 10, this.repeatNested ? null : variables.after);
        return gql({ node: { id: variables.id, [field]: page } });
      }
      const selection = url.hostname === shopHost ? shopRows(key, this.edited) : [];
      const root = list(selection, variables.first, variables.after);
      return gql({ [rootNames[key]]: root }, this.partial ? [{ extensions: { code: "ACCESS_DENIED" } }] : undefined);
    }
    if (url.hostname !== RAZORPAY_API) return json({}, 404);
    if (this.expired || request.headers?.authorization !== "Bearer " + razorpayToken) return json({}, 401);
    if (path === "/fixture/token/info")
      return json({ razorpay_account_id: this.wrongAccount ? "acc_wrong_merchant" : razorpayAccount, scope: this.writeScope ? "read_only read_write" : "read_only" });
    if (this.rateLimited) return json({}, 429, { "retry-after": "2" });
    if (path === "/fixture/fee-invoices/" + feeInvoiceId + "/original.pdf") {
      const original = syntheticPdf(feeInvoiceId);
      const checksum = this.badChecksum ? "0".repeat(64) : createHash("sha256").update(original).digest("hex");
      return { status: 200, bytes: original, headers: { "x-fixture-sha256": checksum } };
    }
    let rows = razorRows[path];
    if (!rows) return json({}, 404);
    const params = url.searchParams;
    if (path === "/v1/settlements/recon/combined" && ["year", "month", "day"].map((key) => params.get(key)).join("-") !== settlementDay) rows = [];
    if (params.has("from")) rows = rows.filter((row) => Number(row.created_at) >= Number(params.get("from")) && Number(row.created_at) <= Number(params.get("to")));
    const skip = Number(params.get("skip"));
    const items = rows.slice(skip, skip + Number(params.get("count")));
    return json({ entity: "collection", count: items.length, [path === "/v1/payment_links" ? "payment_links" : "items"]: items });
  };
}
