/**
 * SYNTHETIC adapter: a commerce-like provider used to prove the research foundation.
 * OAuth2 + cursor pagination + nested orders/products + updated_since incremental + tombstones + invoice documents.
 * It talks only to the in-process simulator host below and is never a real provider.
 */
import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, TransientProviderError,
  type AdapterContext, type HttpResponse, type ResearchAdapter, type SourceRecordInput,
} from "../contract";
import { isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";

export const STOREFRONT_HOST = "api.synthetic-storefront.test";
const BASE = `https://${STOREFRONT_HOST}/v2`;

function check(res: HttpResponse) {
  if (res.status === 401) throw new AuthorizationRequired();
  if (res.status === 429) throw new RateLimited(Number(res.headers["retry-after"] ?? "1") * 1000);
  if (res.status >= 500) throw new TransientProviderError(`storefront ${res.status}`);
  if (res.status !== 200) throw new InvalidProviderResponse(`storefront returned ${res.status}`);
  const body = parseLossless(res.text);
  if (!isPlainObject(body)) throw new InvalidProviderResponse("storefront body is not an object");
  return body as Record<string, JsonValue>;
}

const get = (ctx: AdapterContext, path: string) =>
  ctx.http({ url: `${BASE}${path}`, headers: { authorization: `Bearer ${ctx.credentials.access_token}`, accept: "application/json" } }).then(check);

const DATASETS = { orders: "order", products: "product", customers: "customer" } as const;

function toRecord(dataset: keyof typeof DATASETS, raw: Record<string, JsonValue>, completeness: SourceRecordInput["completeness"]): SourceRecordInput {
  const deleted = raw.deleted === true;
  return {
    objectType: DATASETS[dataset],
    externalId: raw.id instanceof RawNumber ? raw.id.source : String(raw.id),
    payload: raw,
    completeness: deleted ? "partial" : completeness,
    state: deleted ? "deleted" : raw.cancelled_at ? "cancelled" : "present",
    sourceCreatedAt: typeof raw.created_at === "string" ? raw.created_at : undefined,
    sourceUpdatedAt: typeof raw.updated_at === "string" ? raw.updated_at : undefined,
  };
}

export const syntheticStorefront: ResearchAdapter = {
  manifest: {
    id: "synthetic.storefront",
    displayName: "Synthetic Storefront (simulated commerce)",
    adapterVersion: "1.0.0",
    contractVersion: RESEARCH_CONTRACT_VERSION,
    synthetic: true,
    kind: "api",
    auth: { method: "oauth2", requiredPermissions: ["read_orders", "read_products", "read_customers"], readOnlyCredentials: "yes" },
    endpoints: [
      { host: STOREFRONT_HOST, method: "GET", path: "/v2/shop" },
      ...(["orders", "products", "customers"] as const).flatMap((d) => [
        { host: STOREFRONT_HOST, method: "GET" as const, path: `/v2/${d}`, query: ["limit", "page_info", "updated_since", "updated_until"] },
        { host: STOREFRONT_HOST, method: "GET" as const, path: `/v2/${d}/{id}` },
      ]),
      { host: STOREFRONT_HOST, method: "GET", path: "/v2/orders/{id}/invoice.pdf", purpose: "document", maxBytes: 25 * 1024 * 1024 },
      { host: STOREFRONT_HOST, method: "POST", path: "/oauth/token", purpose: "auth" },
      { host: STOREFRONT_HOST, method: "POST", path: "/oauth/revoke", purpose: "auth" },
    ],
    rateLimit: { requestsPerSecond: 1000, maxRetries: 3, baseBackoffMs: 10 },
    capabilities: { oauth: true, fetchRecord: true, documents: true, health: true, revoke: true, discoverDatasets: false },
    datasets: (["orders", "products", "customers"] as const).map((key) => ({
      key,
      label: key[0].toUpperCase() + key.slice(1),
      objectTypes: [DATASETS[key]],
      identity: { field: "id", semantics: "numeric id, unique per shop; may exceed 2^53", scope: "account" as const },
      pagination: { kind: "cursor" as const, maxPageSize: 250, reportsTotal: true },
      history: { available: true, note: "all history visible to the granted scope" },
      incremental: { supported: true as const, kind: "updated_since" as const, deletions: "tombstones" as const, note: "updated_since returns changed and deleted objects" },
      deletion: { semantics: "tombstone" as const, note: "deleted objects appear in incremental reads as {id, deleted: true}" },
      listCompleteness: key === "orders" ? ("summary" as const) : ("detail" as const),
      consistency: "none" as const,
      documents: key === "orders",
    })),
    sensitivePaths: ["customer", "shipping_address", "billing_address", "email", "phone"],
    limitations: ["Synthetic simulator only.", "List pages for orders omit line item tax lines (summary); use fetchRecord for detail.", "No snapshot consistency across pages."],
  },

  async validate(ctx) {
    const shop = await get(ctx, "/shop");
    return {
      externalAccountId: shop.id instanceof RawNumber ? shop.id.source : String(shop.id),
      displayName: String(shop.name),
      grantedPermissions: Array.isArray(shop.scopes) ? shop.scopes.map(String) : [],
      metadata: { currency: shop.currency ?? null, timezone: shop.timezone ?? null },
    };
  },

  async fetchPage(ctx, req) {
    const ds = req.dataset as keyof typeof DATASETS;
    if (!(ds in DATASETS)) throw new InvalidProviderResponse(`unknown dataset ${req.dataset}`);
    const q = new URLSearchParams({ limit: String(req.pageSize) });
    if (req.cursor) q.set("page_info", String(req.cursor));
    if (req.since) q.set("updated_since", req.since);
    if (req.until) q.set("updated_until", req.until);
    const body = await get(ctx, `/${ds}?${q}`);
    const items = body[ds];
    if (!Array.isArray(items)) throw new InvalidProviderResponse(`storefront page missing ${ds}[]`);
    const records = items.map((raw) => {
      if (!isPlainObject(raw) || raw.id === undefined) throw new InvalidProviderResponse("storefront object without id");
      return toRecord(ds, raw as Record<string, JsonValue>, this.manifest.datasets.find((d) => d.key === ds)!.listCompleteness);
    });
    const next = typeof body.next_page_info === "string" ? body.next_page_info : null;
    return {
      records,
      nextCursor: next,
      expectedTotal: typeof body.count === "number" ? body.count : undefined,
      hasMore: body.has_more === true,
      truncated: body.truncated === true,
      apiVersion: typeof body.api_version === "string" ? body.api_version : undefined,
      syncToken: typeof body.server_time === "string" ? body.server_time : undefined,
    };
  },

  async fetchRecord(ctx, dataset, externalId) {
    if (!/^\d+$/.test(externalId)) throw new InvalidProviderResponse("storefront ids are numeric");
    if (!(dataset in DATASETS)) throw new InvalidProviderResponse(`unknown dataset ${dataset}`);
    const res = await ctx.http({ url: `${BASE}/${dataset}/${externalId}`, headers: { authorization: `Bearer ${ctx.credentials.access_token}` } });
    if (res.status === 404) return null;
    const body = check(res);
    return toRecord(dataset as keyof typeof DATASETS, body.object as Record<string, JsonValue>, "detail");
  },

  async fetchDocument(ctx, ref) {
    const res = await ctx.http({ url: `${BASE}/${ref.dataset}/${ref.externalId}/invoice.pdf`, headers: { authorization: `Bearer ${ctx.credentials.access_token}` } });
    if (res.status === 404) return null;
    if (res.status !== 200) check(res);
    const sum = res.headers["x-content-sha256"];
    return { filename: `invoice-${ref.externalId}.pdf`, mediaType: "application/pdf", bytes: res.bytes, ...(sum ? { checksum: { algorithm: "sha256" as const, value: sum } } : {}) };
  },

  async health(ctx) {
    await get(ctx, "/shop");
    return { ok: true, detail: "shop endpoint reachable" };
  },

  async refreshCredentials(ctx) {
    if (!ctx.credentials.refresh_token) throw new AuthorizationRequired("no refresh token");
    const res = await ctx.http({ method: "POST", purpose: "auth", url: `https://${STOREFRONT_HOST}/oauth/token`, body: JSON.stringify({ grant_type: "refresh_token", refresh_token: ctx.credentials.refresh_token }) });
    if (res.status !== 200) throw new AuthorizationRequired("refresh rejected");
    const t = JSON.parse(res.text);
    return { credentials: { access_token: t.access_token, refresh_token: t.refresh_token ?? ctx.credentials.refresh_token }, expiresAt: t.expires_at };
  },

  async revoke(ctx) {
    await ctx.http({ method: "POST", purpose: "auth", url: `https://${STOREFRONT_HOST}/oauth/revoke`, body: JSON.stringify({ token: ctx.credentials.access_token }) });
  },

  oauth: {
    authorizationUrl: ({ state, redirectUri, codeChallenge }) =>
      `https://${STOREFRONT_HOST}/oauth/authorize?${new URLSearchParams({ client_id: "synthetic", scope: "read_orders read_products read_customers", state, redirect_uri: redirectUri, code_challenge: codeChallenge, code_challenge_method: "S256" })}`,
    async exchangeCode({ code, redirectUri, codeVerifier, http }) {
      const res = await http({ method: "POST", purpose: "auth", url: `https://${STOREFRONT_HOST}/oauth/token`, body: JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier }) });
      if (res.status !== 200) throw new AuthorizationRequired("authorization code rejected");
      const t = JSON.parse(res.text);
      return { credentials: { access_token: t.access_token, refresh_token: t.refresh_token }, expiresAt: t.expires_at };
    },
  },
};
