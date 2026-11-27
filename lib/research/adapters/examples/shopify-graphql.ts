/**
 * SYNTHETIC reference adapter: Shopify-style Admin GraphQL on a per-merchant host.
 * Demonstrates the contract shape Agent 3 needs; it talks only to the simulator and is never registered in production.
 *  - connection host {shop}.myshopify-synthetic.test, confirmed by the provider (shop.myshopifyDomain)
 *  - GraphQL POST restricted to declared persisted queries (no mutations, no ad-hoc documents)
 *  - OAuth token exchange on the shop host; write scopes refuse the connection
 */
import { AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, TransientProviderError, type AdapterContext, type ResearchAdapter } from "../../contract";
import { persistedQueries } from "../../graphql";
import { isPlainObject, parseLossless, type JsonValue } from "../../json";

export const SHOPIFY_DOMAIN = "myshopify-synthetic.test";
const API = "/admin/api/2026-01/graphql.json";

export const SHOPIFY_QUERIES = {
  Shop: `query Shop { shop { id name myshopifyDomain currencyCode } currentAppInstallation { accessScopes { handle } } }`,
  Orders: `query Orders($first: Int!, $after: String) { orders(first: $first, after: $after, sortKey: ID) { pageInfo { hasNextPage endCursor } nodes { id name createdAt updatedAt cancelledAt totalPriceSet { shopMoney { amount currencyCode } } customer { id email } lineItems(first: 50) { nodes { id sku quantity } } } } }`,
};

async function gql(ctx: AdapterContext, op: keyof typeof SHOPIFY_QUERIES, variables?: Record<string, JsonValue>) {
  const res = await ctx.http({ method: "POST", url: `https://${ctx.connection.host}${API}`, headers: { "x-shopify-access-token": ctx.credentials.access_token, "content-type": "application/json" }, body: JSON.stringify({ query: SHOPIFY_QUERIES[op], operationName: op, ...(variables ? { variables } : {}) }) });
  if (res.status === 401) throw new AuthorizationRequired();
  if (res.status === 429) throw new RateLimited(1000);
  if (res.status >= 500) throw new TransientProviderError(`shopify ${res.status}`);
  const body = parseLossless(res.text) as any;
  if (body?.errors?.some?.((e: any) => e?.extensions?.code === "THROTTLED")) throw new RateLimited(1000);
  if (res.status !== 200 || !isPlainObject(body?.data)) throw new InvalidProviderResponse("GraphQL response without data");
  return body.data as Record<string, any>;
}

export const syntheticShopifyGraphql: ResearchAdapter = {
  manifest: {
    id: "example.shopify-graphql",
    displayName: "Shopify-style GraphQL (SYNTHETIC reference)",
    adapterVersion: "0.1.0",
    contractVersion: RESEARCH_CONTRACT_VERSION,
    synthetic: true,
    kind: "api",
    auth: { method: "oauth2", requiredPermissions: ["read_orders"], forbiddenPermissions: ["write_orders", "write_products", "write_customers", "write_inventory"], readOnlyCredentials: "yes" },
    connectionHost: { pattern: `{label}.${SHOPIFY_DOMAIN}`, label: "^[a-z0-9][a-z0-9-]{0,59}$", description: "the shop's myshopify domain" },
    endpoints: [
      { host: "{connection}", method: "POST", path: API, assertReadOnly: persistedQueries(SHOPIFY_QUERIES) },
      { host: "{connection}", method: "POST", path: "/admin/oauth/access_token", purpose: "auth" },
    ],
    rateLimit: { requestsPerSecond: 1000, maxRetries: 3, baseBackoffMs: 5 },
    capabilities: { oauth: true, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: [{
      key: "orders", label: "Orders", objectTypes: ["order"],
      identity: { field: "id", semantics: "GraphQL global id gid://shopify/Order/<n>", scope: "account" },
      pagination: { kind: "cursor", maxPageSize: 250, reportsTotal: false },
      history: { available: true, note: "synthetic; real Shopify limits history without read_all_orders" },
      incremental: { supported: false, note: "reference adapter keeps to full scans" },
      deletion: { semantics: "unknown", note: "not modelled" },
      listCompleteness: "detail", consistency: "none",
    }],
    sensitivePaths: ["customer"],
    limitations: ["Synthetic reference only."],
  },
  async validate(ctx) {
    const d = await gql(ctx, "Shop");
    return {
      externalAccountId: String(d.shop.id), displayName: String(d.shop.name), accountHost: String(d.shop.myshopifyDomain),
      grantedPermissions: (d.currentAppInstallation?.accessScopes ?? []).map((s: any) => String(s.handle)),
    };
  },
  async fetchPage(ctx, req) {
    const d = await gql(ctx, "Orders", { first: req.pageSize, after: typeof req.cursor === "string" ? req.cursor : null });
    const c = d.orders;
    if (!c || !Array.isArray(c.nodes)) throw new InvalidProviderResponse("orders connection missing");
    return {
      records: c.nodes.map((n: any) => ({ objectType: "order", externalId: String(n.id), payload: n, completeness: "detail" as const, sourceUpdatedAt: n.updatedAt, state: n.cancelledAt ? "cancelled" as const : "present" as const })),
      nextCursor: c.pageInfo?.hasNextPage ? String(c.pageInfo.endCursor) : null,
    };
  },
  oauth: {
    authorizationUrl: ({ state, redirectUri, host }) => `https://${host}/admin/oauth/authorize?${new URLSearchParams({ client_id: "synthetic", scope: "read_orders", state, redirect_uri: redirectUri })}`,
    async exchangeCode({ code, http, host }) {
      const res = await http({ method: "POST", purpose: "auth", url: `https://${host}/admin/oauth/access_token`, body: JSON.stringify({ code }) });
      if (res.status !== 200) throw new AuthorizationRequired("code rejected");
      return { credentials: { access_token: JSON.parse(res.text).access_token } };
    },
  },
};
