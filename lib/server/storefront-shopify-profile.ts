/** Minimal, unregistered read-only Shopify evidence profile. No themes, orders, customers or writes. */
import { AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, type AdapterContext, type AdapterManifest } from "@/lib/research/contract";
import { persistedQueries } from "@/lib/research/graphql";
import { validateConnectionHost } from "@/lib/research/http";
import { isPlainObject, parseLossless } from "@/lib/research/json";
import { SHOPIFY_VERSION } from "@/lib/research/adapters/shopify";
import { moneyMinor } from "@/lib/intelligence/storefront-v2/objectives";

const API = `/admin/api/${SHOPIFY_VERSION}/graphql.json`;
export const STOREFRONT_SHOPIFY_QUERIES = {
  StorefrontIdentity: "query StorefrontIdentity { shop { id name myshopifyDomain currencyCode } currentAppInstallation { accessScopes { handle } } }",
  StorefrontProducts: `query StorefrontProducts($first: Int!, $after: String) {
    products(first: $first, after: $after, query: "status:active") { pageInfo { hasNextPage endCursor } nodes {
      id title handle description onlineStoreUrl updatedAt options { name values }
      featuredMedia { preview { image { url altText } } }
      variants(first: 20) { pageInfo { hasNextPage endCursor } nodes { id title price availableForSale updatedAt selectedOptions { name value } } }
      collections(first: 10) { pageInfo { hasNextPage endCursor } nodes { id title handle } }
    } }
  }`,
} as const;
export const STOREFRONT_SHOPIFY_PROFILE: AdapterManifest = {
  id: "shopify.storefront-evidence", displayName: "Shopify storefront product evidence", adapterVersion: "0.1.0", contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: false, kind: "api",
  auth: { method: "token", requiredPermissions: ["read_products"], forbiddenPermissions: ["write_products", "write_inventory", "write_themes", "write_orders", "write_customers", "write_pixels"], readOnlyCredentials: "yes", notes: "A separate exact-shop read-only grant is required. No order, customer, financial or theme access is requested." },
  connectionHost: { pattern: "{label}.myshopify.com", label: "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", description: "Exact merchant-authorized Shopify shop domain" },
  endpoints: [{ host: "{connection}", method: "POST", path: API, assertReadOnly: persistedQueries(STOREFRONT_SHOPIFY_QUERIES), maxBytes: 1024 * 1024 }],
  rateLimit: { requestsPerSecond: 2, maxRetries: 0, baseBackoffMs: 500 }, capabilities: { oauth: false, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
  datasets: [{ key: "storefront_products", label: "Active product candidates and exact variants", objectTypes: ["product", "variant"], identity: { field: "id", semantics: "Shopify GID scoped to the provider-confirmed shop; public browser identity requires a separately authorized URL mapping", scope: "account" }, pagination: { kind: "cursor", maxPageSize: 10, reportsTotal: false }, history: { available: false, note: "Current bounded source observations only" }, incremental: { supported: false, note: "Repeat bounded pages and preserve source updatedAt" }, deletion: { semantics: "unknown", note: "Absence is not deletion" }, listCompleteness: "partial", consistency: "none" }],
  sensitivePaths: ["description", "featuredMedia.preview.image.altText"], limitations: ["Unregistered profile; no live merchant or Shopify call was performed.", "Provider availability boolean is not Threadflo sellable stock. Numeric available/reserved inventory requires a separately approved inventory profile.", "Product descriptions and media do not establish merchant-confirmed measurements or material truth.", "Nested variants/collections are bounded and truncation is explicit; market-specific prices/publication must be verified separately."],
};
export type ShopifyStorefrontGrant = { id: string; purpose: "storefront_read"; businessId: string; entityId: string; shopHost: string; externalAccountId: string; expiresAt: string };
export type ShopifyStorefrontEvidence = {
  status: "available" | "partial" | "scope_missing"; apiVersion: string; capturedAt: string;
  account: { id: string; host: string; name: string; currency: string | null }; requiredScopes: string[]; grantedScopes: string[]; missingCapabilities: string[];
  products: Array<{ id: string; title: string; handle: string; url: string | null; description: string; sourceUpdatedAt: string | null;
    variants: Array<{ id: string; title: string; selectedOptions: Array<{ name: string; value: string }>; priceMinor: number | null; currency: string | null; availableForSale: boolean | null; availableToSell: null; reserved: null; measurements: null; sourceUpdatedAt: string | null }>; native: unknown }>;
  nextCursor: string | null; partialReasons: string[];
};
function record(value: unknown): Record<string, any> { if (!isPlainObject(value)) throw new InvalidProviderResponse("Shopify storefront profile returned an invalid object."); return value; }
function text(value: unknown): string { if (typeof value !== "string" || !value || value.length > 2000) throw new InvalidProviderResponse("Shopify storefront profile returned an invalid identity."); return value; }
function date(value: unknown): string | null { return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null; }

/** A host-owned guarded HttpClient is mandatory; this function does not fetch directly or read global credentials. */
export async function readShopifyStorefrontEvidence(input: { actor: { businessId: string; entityId: string }; grant: ShopifyStorefrontGrant; context: AdapterContext; first?: number; after?: string | null }): Promise<ShopifyStorefrontEvidence> {
  const { actor, grant, context } = input;
  const host = validateConnectionHost(STOREFRONT_SHOPIFY_PROFILE, context.connection.host);
  if (!host || grant.purpose !== "storefront_read" || !grant.id || grant.businessId !== actor.businessId || grant.entityId !== actor.entityId || context.connection.tenantId !== actor.businessId || grant.shopHost !== host || grant.externalAccountId !== context.connection.externalAccountId || Date.parse(grant.expiresAt) <= Date.now() || !Number.isFinite(Date.parse(grant.expiresAt))) throw new AuthorizationRequired("A current exact-business/store Shopify read-only grant is required.");
  if (!context.credentials.access_token || /[\r\n]/.test(context.credentials.access_token)) throw new AuthorizationRequired("Shopify read-only credential is unavailable.");
  const first = input.first ?? 5;
  if (!Number.isSafeInteger(first) || first < 1 || first > 10 || input.after && (input.after.length > 500 || /[\u0000-\u001f]/.test(input.after))) throw new InvalidProviderResponse("Shopify storefront page budget is invalid.");
  const query = async (operation: keyof typeof STOREFRONT_SHOPIFY_QUERIES, variables?: Record<string, string | number | null>) => {
    const body = JSON.stringify({ operationName: operation, query: STOREFRONT_SHOPIFY_QUERIES[operation], ...(variables ? { variables } : {}) });
    STOREFRONT_SHOPIFY_PROFILE.endpoints[0].assertReadOnly!(body);
    const response = await context.http({ method: "POST", url: `https://${host}${API}`, headers: { "x-shopify-access-token": context.credentials.access_token, "content-type": "application/json" }, body });
    if (response.status === 401 || response.status === 403) throw new AuthorizationRequired("Shopify storefront product access is unavailable.");
    if (response.status === 429) throw new RateLimited(1000);
    if (response.status !== 200 || response.bytes.byteLength > 1024 * 1024) throw new InvalidProviderResponse("Shopify storefront read failed or exceeded the response budget.");
    const payload = record(parseLossless(response.text));
    if (payload.errors?.length) throw new InvalidProviderResponse("Shopify storefront GraphQL returned errors; incomplete facts were not accepted.");
    return record(payload.data);
  };
  const identity = await query("StorefrontIdentity"), shop = record(identity.shop);
  if (text(shop.id) !== context.connection.externalAccountId || text(shop.myshopifyDomain) !== host) throw new AuthorizationRequired("Shopify provider identity differs from the authorized shop.");
  const scopes = record(identity.currentAppInstallation).accessScopes;
  if (!Array.isArray(scopes) || !scopes.every(s => isPlainObject(s) && typeof s.handle === "string")) throw new InvalidProviderResponse("Shopify granted scopes are unavailable.");
  const grantedScopes = scopes.map(s => s.handle as string);
  if (grantedScopes.some(scope => !scope.startsWith("read_"))) throw new AuthorizationRequired("The storefront evidence profile accepts read-only credentials only.");
  const base: ShopifyStorefrontEvidence = { status: "available", apiVersion: SHOPIFY_VERSION, capturedAt: new Date().toISOString(), account: { id: shop.id, host, name: text(shop.name), currency: typeof shop.currencyCode === "string" && /^[A-Z]{3}$/.test(shop.currencyCode) ? shop.currencyCode : null }, requiredScopes: ["read_products"], grantedScopes,
    missingCapabilities: ["Actual Threadflo sellable/reserved stock is not supplied by this profile.", "Merchant-confirmed measurements/materials are not established by product descriptions or photographs.", "Market-specific price and channel publication require explicit mapping/verification."], products: [], nextCursor: null, partialReasons: [] };
  if (!grantedScopes.includes("read_products")) return { ...base, status: "scope_missing", missingCapabilities: ["Grant read_products to read product/variant identities and prices; no order/customer/financial scope is needed.", ...base.missingCapabilities] };
  const result = await query("StorefrontProducts", { first, after: input.after ?? null }), connection = record(result.products);
  if (!Array.isArray(connection.nodes) || connection.nodes.length > first) throw new InvalidProviderResponse("Shopify product page exceeds the requested bound.");
  for (const raw of connection.nodes) {
    const product = record(raw), id = text(product.id);
    if (!/^gid:\/\/shopify\/Product\/\d+$/.test(id)) throw new InvalidProviderResponse("Shopify product identity is invalid.");
    const variants = record(product.variants), collections = record(product.collections);
    if (!Array.isArray(variants.nodes) || variants.nodes.length > 20) throw new InvalidProviderResponse("Shopify variant page exceeds the bounded profile.");
    if (variants.pageInfo?.hasNextPage) base.partialReasons.push(`Product ${id} has more variants than the bounded page; do not assume unseen variants match.`);
    if (collections.pageInfo?.hasNextPage) base.partialReasons.push(`Product ${id} collection membership is partial.`);
    if (!base.account.currency || !["INR", "USD", "EUR", "GBP"].includes(base.account.currency)) base.missingCapabilities.push("Exact minor-unit price normalization currently supports INR, USD, EUR and GBP only; other currency precision remains unavailable.");
    const normalizedVariants = variants.nodes.map((rawVariant: unknown) => {
      const variant = record(rawVariant), variantId = text(variant.id);
      if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variantId) || !Array.isArray(variant.selectedOptions) || variant.selectedOptions.length > 10) throw new InvalidProviderResponse("Shopify variant identity/options are invalid.");
      return { id: variantId, title: text(variant.title), selectedOptions: variant.selectedOptions.map((option: unknown) => { const entry = record(option); return { name: text(entry.name), value: text(entry.value) }; }), priceMinor: base.account.currency && ["INR", "USD", "EUR", "GBP"].includes(base.account.currency) && typeof variant.price === "string" ? moneyMinor(variant.price) : null, currency: base.account.currency, availableForSale: typeof variant.availableForSale === "boolean" ? variant.availableForSale : null, availableToSell: null, reserved: null, measurements: null, sourceUpdatedAt: date(variant.updatedAt) };
    });
    base.products.push({ id, title: text(product.title), handle: text(product.handle), url: typeof product.onlineStoreUrl === "string" ? product.onlineStoreUrl : null, description: typeof product.description === "string" ? product.description.slice(0, 16000) : "", sourceUpdatedAt: date(product.updatedAt), variants: normalizedVariants, native: product });
  }
  if (connection.pageInfo?.hasNextPage) { base.nextCursor = text(connection.pageInfo.endCursor); base.partialReasons.push("More product pages exist; this profile returns one bounded page."); }
  if (base.partialReasons.length) base.status = "partial";
  return base;
}
