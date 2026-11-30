import { RAZORPAY_API, RAZORPAY_AUTH } from "../../lib/research/adapters/razorpay";
import { SHOPIFY_API, SHOPIFY_QUERIES, SHOPIFY_VERSION } from "../../lib/research/adapters/shopify";
import type { Transport } from "../../lib/research/http";
import { canonicalJson, isPlainObject } from "../../lib/research/json";
import {
  commerceFixtureAppIds, commerceFixtureAppSecrets, commerceFixtureCode, fixtureShopHost as shopHost, secondFixtureShopHost as otherShopHost,
} from "./commerce-fixture-config";
import { fulfillmentEvents, gid, lines, list, orderId, razorRows, rootNames, settlementDay, shopAccount, shopRows, unifiedRazorRows } from "./commerce-fixture-data";

export { shopHost, otherShopHost };
export const shopToken = "shpat_fixture_cotton-house";
export const razorpayAccount = "acc_cotton_house";
const issuerMerchant = "fixture_merchant";
export function razorpayToken(scopes = ["read_only"], merchant = issuerMerchant, generation = 1) {
  const parts = [{ alg: "RS256", typ: "JWT" }, { aud: commerceFixtureAppIds.RESEARCH_RAZORPAY_CLIENT_ID, merchant_id: merchant, scopes, generation }];
  return parts.map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".") + ".fixtureSignature";
}
export const razorCredentials = { access_token: razorpayToken(), refresh_token: "rz_refresh_1", account_id: razorpayAccount,
  issuer_merchant: issuerMerchant, granted_scope: "read_only" };
export const shopCredentials = { access_token: shopToken, refresh_token: "shop_refresh_cotton-house-fixture_1", refresh_expires_at: "2099-01-01T00:00:00Z" };
export const shopScopes = ["read_orders", "read_locations", "read_markets", "read_publications", "read_products", "read_metaobjects", "read_inventory",
  "read_inventory_transfers", "read_draft_orders", "read_customers", "read_merchant_managed_fulfillment_orders", "read_discounts", "read_returns"];
export const isCommerceFixtureHost = (host: string) => [shopHost, otherShopHost, RAZORPAY_API, RAZORPAY_AUTH].includes(host);
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({ status, bytes: Buffer.from(canonicalJson(body)), headers });
const gql = (data: unknown, errors?: unknown[]) => json({ data, errors }, 200, { "x-shopify-api-version": SHOPIFY_VERSION });
const keys = Object.keys(rootNames).sort((a, b) => b.length - a.length);
const acceptedShopTokens = (label: string, generation: number) =>
  label === "cotton-house-fixture" && generation === 1 ? shopToken : "shpat_fixture_" + label + "_" + generation;
const shopLabels = new Set([shopHost, otherShopHost].map((host) => host.split(".")[0]));
const isGeneration = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

function nextGeneration(value: number) {
  if (!isGeneration(value + 1)) throw new Error("Commerce fixture token generations exhausted");
  return value + 1;
}

export interface CommerceFixtureSnapshot {
  version: 1;
  edited: boolean;
  shopGenerations: Record<string, number>;
  razorGeneration: number;
  razorRevoked: boolean;
}

export class CommerceFixtures {
  edited = false;
  wrongAccount = false;
  wrongHost = false;
  writeScope = false;
  allOrders = false;
  expired = false;
  throttled = false;
  rateLimited = false;
  partial = false;
  /** Install lacks read_customers: Shopify denies customer fields, as observed on the live dev store. */
  noCustomers = false;
  /** Shopify denies customer fields whenever they are requested. */
  customerDenied = false;
  repeatNested = false;
  malformedMoney = false;
  readonly revoked: string[] = [];
  private shopGenerations = new Map<string, number>();
  private razorGeneration = 1;
  private razorRevoked = false;
  private unifiedScenario = false;
  readonly requests: { method?: string; path: string; operation?: string; filter?: string; withCustomer?: boolean }[] = [];

  /** Call at worker startup to include the shared synthetic comparison records. */
  enableUnifiedScenario(): void {
    this.unifiedScenario = true;
  }

  /** Only durable synthetic source/grant state. Fault injection and request traces are process-local. */
  snapshot(): CommerceFixtureSnapshot {
    return {
      version: 1, edited: this.edited, shopGenerations: Object.fromEntries(this.shopGenerations),
      razorGeneration: this.razorGeneration, razorRevoked: this.razorRevoked,
    };
  }

  restore(state: unknown): void {
    if (!isPlainObject(state) || state.version !== 1 || typeof state.edited !== "boolean" ||
        !isPlainObject(state.shopGenerations) || !isGeneration(state.razorGeneration) || typeof state.razorRevoked !== "boolean")
      throw new Error("Invalid commerce fixture snapshot");
    const shopGenerations = new Map<string, number>();
    for (const [label, generation] of Object.entries(state.shopGenerations)) {
      if (!shopLabels.has(label) || !isGeneration(generation)) throw new Error("Invalid Shopify fixture generation");
      shopGenerations.set(label, generation);
    }
    if (state.razorGeneration < this.razorGeneration ||
        [...this.shopGenerations].some(([label, generation]) => (shopGenerations.get(label) ?? 1) < generation))
      throw new Error("Commerce fixture snapshot would roll back token generations");

    this.razorRevoked = state.razorRevoked || (state.razorGeneration === this.razorGeneration && this.razorRevoked);
    this.razorGeneration = state.razorGeneration;
    this.shopGenerations = shopGenerations;
    this.edited = state.edited;
  }

  readonly transport: Transport = async (request) => {
    const url = new URL(request.url);
    const path = url.pathname;
    const body = request.body ? JSON.parse(request.body) : {};
    this.requests.push({ method: request.method, path, operation: body.operationName, filter: body.variables?.filter, withCustomer: body.variables?.withCustomer });
    if (url.hostname === RAZORPAY_AUTH) {
      if (body.client_id !== commerceFixtureAppIds.RESEARCH_RAZORPAY_CLIENT_ID || body.client_secret !== commerceFixtureAppSecrets.RESEARCH_RAZORPAY_CLIENT_SECRET)
        return json({}, 401);
      if (path === "/revoke") {
        const accessToken = razorpayToken(["read_only"], issuerMerchant, this.razorGeneration);
        const refreshToken = "rz_refresh_" + this.razorGeneration;
        if (!((body.token_type_hint === "access_token" && body.token === accessToken) ||
            (body.token_type_hint === "refresh_token" && body.token === refreshToken))) return json({}, 401);
        // Revocation invalidates the pair. Either token can still acknowledge a repeated revoke of this grant.
        this.razorRevoked = true;
        this.revoked.push(body.token_type_hint);
        return json({ message: "Token Revoked" });
      }
      if (path !== "/token") return json({}, 404);
      const refreshing = body.grant_type === "refresh_token";
      if (refreshing) {
        if (this.expired || this.razorRevoked || body.refresh_token !== "rz_refresh_" + this.razorGeneration) return json({}, 401);
        this.razorGeneration = nextGeneration(this.razorGeneration);
      } else if (body.code !== commerceFixtureCode || body.grant_type !== "authorization_code" || body.mode !== "test" || !body.redirect_uri) {
        return json({}, 401);
      } else if (this.razorRevoked && !this.writeScope && !this.wrongAccount) {
        this.razorGeneration = nextGeneration(this.razorGeneration);
        this.razorRevoked = false;
      }
      return json({
        token_type: "Bearer", expires_in: 7862400, refresh_token: "rz_refresh_" + this.razorGeneration,
        access_token: razorpayToken(this.writeScope ? ["read_write"] : ["read_only"], this.wrongAccount ? "other_issuer" : issuerMerchant, this.razorGeneration),
        ...(refreshing ? {} : { razorpay_account_id: this.wrongAccount ? "acc_wrong_merchant" : razorpayAccount }),
      });
    }
    if (url.hostname === shopHost || url.hostname === otherShopHost) {
      const label = url.hostname.split(".")[0];
      const scopes = [...shopScopes.filter((s) => !this.noCustomers || s !== "read_customers"), ...(this.writeScope ? ["write_unlisted_permission"] : []), ...(this.allOrders ? ["read_all_orders"] : [])];
      let generation = this.shopGenerations.get(label) ?? 1;
      if (path === "/admin/oauth/access_token") {
        if (body.client_id !== commerceFixtureAppIds.RESEARCH_SHOPIFY_CLIENT_ID || body.client_secret !== commerceFixtureAppSecrets.RESEARCH_SHOPIFY_CLIENT_SECRET)
          return json({}, 401);
        if (body.grant_type === "refresh_token") {
          if (this.expired || body.refresh_token !== "shop_refresh_" + label + "_" + generation) return json({}, 401);
          generation = nextGeneration(generation);
          this.shopGenerations.set(label, generation);
        } else if (body.code !== commerceFixtureCode || body.expiring !== 1) return json({}, 401);
        return json({ access_token: acceptedShopTokens(label, generation), refresh_token: "shop_refresh_" + label + "_" + generation,
          scope: scopes.join(","), expires_in: 3600, refresh_token_expires_in: 7776000 });
      }
      if (this.expired || request.headers?.["x-shopify-access-token"] !== acceptedShopTokens(label, generation)) return json({}, 401);
      if (path !== SHOPIFY_API || !Object.hasOwn(SHOPIFY_QUERIES, body.operationName) || SHOPIFY_QUERIES[body.operationName] !== body.query)
        return json({}, 404);
      const account = url.hostname === shopHost && !this.wrongAccount ? shopAccount : gid("Shop", 111);
      if (body.operationName === "ShopIdentity") return gql({
        shop: { id: account, name: "Synthetic " + label, myshopifyDomain: this.wrongHost ? otherShopHost : url.hostname },
        currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) },
      });
      if (this.throttled) return gql(null, [{ extensions: { code: "THROTTLED" } }]);
      const op = String(body.operationName).slice("Shopify_".length);
      const key = keys.find((name) => op === name || op.startsWith(name + "_"));
      if (!key) return json({}, 404);
      if (key === "shop") return gql({ shop: { id: account, name: "Synthetic " + label, myshopifyDomain: url.hostname,
        currencyCode: "INR", taxesIncluded: false } });
      const variables = body.variables;
      if (key === "metaobjects" && variables.type !== "textile_spec") return gql({ metaobjects: list([], variables.first) });
      if (op !== key) {
        const field = op.slice(key.length + 1);
        const rows = key === "orders" && field === "lineItems" && variables.id === orderId ? lines
          : key === "order_fulfillments" && field === "fulfillments_events" ? fulfillmentEvents : [];
        return gql({ node: { id: variables.id, [field.split("_").at(-1)!]: list(rows, 10, this.repeatNested ? null : variables.after) } });
      }
      let selection = (url.hostname === shopHost ? shopRows(key, this.edited, this.unifiedScenario) : []) as { updatedAt?: string }[];
      if (variables.filter) {
        const [start, end] = ([...variables.filter.matchAll(/'([^']+)'/g)] as RegExpMatchArray[]).map((match) => match[1]);
        selection = selection.filter((row) => row.updatedAt && row.updatedAt >= start && row.updatedAt < end);
      }
      if (variables.withCustomer === false) selection = selection.map((row) => { const { customer: _omit, ...rest } = row as Record<string, unknown>; return rest; });
      const root = list(selection, variables.first, variables.after);
      const denied = (this.noCustomers || this.customerDenied) && variables.withCustomer === true
        ? [{ message: "Access denied for customer field.", extensions: { code: "ACCESS_DENIED" }, path: [rootNames[key], "nodes", 0, "customer"] }] : [];
      const errors = [...denied, ...(this.partial ? [{ extensions: { code: "ACCESS_DENIED" } }] : [])];
      return gql({ [rootNames[key]]: root }, errors.length ? errors : undefined);
    }
    if (url.hostname !== RAZORPAY_API) return json({}, 404);
    if (this.expired || this.razorRevoked || request.headers?.authorization !== "Bearer " + razorpayToken(["read_only"], issuerMerchant, this.razorGeneration)) return json({}, 401);
    if (this.rateLimited) return json({}, 429, { "retry-after": "2" });
    let rows = razorRows[path];
    if (!rows) return json({}, 404);
    if (this.unifiedScenario) rows = rows.concat(unifiedRazorRows(path, this.edited));
    const params = url.searchParams;
    if (path === "/v1/settlements/recon/combined" && ["year", "month", "day"].map((key) => params.get(key)).join("-") !== settlementDay) rows = [];
    if (params.has("from")) rows = rows.filter((row) => Number(row.created_at) >= Number(params.get("from")) && Number(row.created_at) <= Number(params.get("to")));
    if (this.malformedMoney && path === "/v1/payments") rows = rows.map((row) => ({ ...row, amount: 500.25 }));
    if (path === "/v1/payment_links") return json({ payment_links: rows });
    const skip = Number(params.get("skip"));
    const items = rows.slice(skip, skip + Number(params.get("count")));
    return json({ entity: "collection", count: items.length, items });
  };
}
