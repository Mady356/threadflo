import { SHOPIFY_TRIAL_SCOPES } from "../trial-rules";
import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, ResearchError,
  TransientProviderError, type AdapterContext, type DatasetDescriptor, type ResearchAdapter,
} from "../contract";
import { persistedQueries } from "../graphql";
import { validateConnectionHost } from "../http";
import { isPlainObject, parseLossless, type JsonValue } from "../json";
import { oauthToken, readShopifyScopes, SHOPIFY_TOKEN_PATH, shopifyClientId, shopifyTokenRequest, verifyShopifyCallback } from "./shopify-oauth";

export const SHOPIFY_VERSION = "2026-10";
export const SHOPIFY_API = `/admin/api/${SHOPIFY_VERSION}/graphql.json`;

const PAGE_SIZE = 10;
const CHILD_SIZE = 10;
const MAX_CHILD_PAGES = 20;
const MAX_CHILD_REQUESTS_PER_PAGE = 24;
const money = "{ shopMoney { amount currencyCode } presentmentMoney { amount currencyCode } }";
const pageInfo = "pageInfo { hasNextPage endCursor }";
// Shopify denies Order/DraftOrder/AbandonedCheckout.customer without read_customers; request it only when granted.
const customerId = "customer @include(if: $withCustomer) { id }";
const quantities = 'quantities(names: ["on_hand", "available", "committed", "reserved", "incoming", "damaged", "safety_stock", "quality_control"]) { name quantity }';
const lineFields = `id name title variantTitle vendor sku quantity currentQuantity variant { id } product { id }
  lineItemGroup { id } originalUnitPriceSet ${money} originalTotalSet ${money} discountedTotalSet ${money}
  discountAllocations { allocatedAmountSet ${money} discountApplication { index } }
  taxLines { title rate priceSet ${money} }`;
const transaction = `id paymentId parentTransaction { id } kind status gateway formattedGateway createdAt processedAt
  errorCode amountSet ${money} settlementCurrency settlementCurrencyRate`;
const variant = "id title sku price compareAtPrice inventoryPolicy selectedOptions { name value } inventoryItem { id tracked }";
const media = `id alt mediaContentType status preview { image { url altText } }
  ... on MediaImage { image { id url altText width height } originalSource { fileSize } }
  ... on Video { sources { url mimeType format height width } }
  ... on ExternalVideo { host originUrl }`;
const regionFields = "id name ... on MarketRegionCountry { code }";
const returnLineFields = "id quantity processedQuantity refundedQuantity ... on ReturnLineItem { fulfillmentLineItem { id lineItem { id } } }";
const exchangeFields = "id productId variantId quantity processedQuantity lineItems { id }";
const refundLineFields = "id quantity restockType restocked location { id } lineItem { id }";
const fulfillmentLineFields = "id quantity lineItem { id }";
const eventFields = "id status happenedAt estimatedDeliveryAt";
const renderConnection = (name: string, fields: string, after = "") =>
  `${name}(first: ${CHILD_SIZE}${after}) { ${pageInfo} nodes { ${fields} } }`;
const regions = (after = "") => `conditions { regionsCondition { ${renderConnection("regions", regionFields, after)} } }`;
type EmbeddedGroup = { group: string; type: string; connection: boolean; children: Record<string, string> };
const groups: Partial<Record<string, EmbeddedGroup[]>> = {
  order_returns: [
    { group: "returns", connection: true, type: "Return", children: {
      returnLineItems: returnLineFields, exchangeLineItems: exchangeFields, refunds: "id",
      reverseFulfillmentOrders: "id status",
    } },
    { group: "refunds", connection: false, type: "Refund", children: { refundLineItems: refundLineFields } },
  ],
  order_fulfillments: [
    { group: "fulfillments", connection: false, type: "Fulfillment", children: {
      fulfillmentLineItems: fulfillmentLineFields, events: eventFields,
    } },
  ],
};
const renderEmbedded = (key: string, group: string) =>
  Object.entries(groups[key]!.find((d) => d.group === group)!.children).map(([name, fields]) => renderConnection(name, fields)).join(" ");

interface Selection {
  root: string;
  type: string;
  objectType: string;
  scope: string[];
  fields: string;
  children?: Record<string, string>;
  singleton?: boolean;
  ordersHistory?: boolean;
  partial?: boolean;
  window?: { sort?: "UPDATED_AT" };
  maxPageSize?: number;
}

const datasets = {
  shop: { root: "shop", type: "Shop", objectType: "shop", scope: [], singleton: true,
    fields: "id name myshopifyDomain currencyCode enabledPresentmentCurrencies ianaTimezone taxesIncluded taxShipping" },
  locations: { root: "locations", type: "Location", objectType: "location", scope: ["read_locations"],
    fields: "id name isActive fulfillsOnlineOrders isFulfillmentService fulfillmentService { id serviceName }" },
  publications: { root: "publications", type: "Publication", objectType: "publication", scope: ["read_publications"],
    fields: "id supportsFuturePublishing autoPublish", children: { channels: "id name handle" } },
  markets: { root: "markets", type: "Market", objectType: "market", scope: ["read_markets"],
    fields: `id name handle status currencySettings { baseCurrency { currencyCode } localCurrencies } ${regions()}` },
  products: { root: "products", type: "Product", objectType: "product", scope: ["read_products"], window: { sort: "UPDATED_AT" },
    fields: "id title handle description descriptionHtml vendor productType category { id fullName } tags status createdAt updatedAt options { id name values }",
    children: {
      variants: variant,
      collections: "id title handle",
      media,
      metafields: "id namespace key type value",
    } },
  variants: { root: "productVariants", type: "ProductVariant", objectType: "variant", scope: ["read_products"], window: {},
    fields: `${variant} createdAt updatedAt product { id }`,
    children: { barcodes: "type value", media, productVariantComponents: "id quantity productVariant { id product { id } }", metafields: "id namespace key type value" } },
  collections: { root: "collections", type: "Collection", objectType: "collection", scope: ["read_products"],
    fields: "id handle title description updatedAt image { id url altText }" },
  metaobjects: { root: "metaobjects", type: "Metaobject", objectType: "metaobject", scope: ["read_metaobjects"],
    fields: "id type handle updatedAt fields { key type value }" },
  inventory: { root: "inventoryItems", type: "InventoryItem", objectType: "inventory_item", scope: ["read_inventory"], window: {},
    fields: "id sku tracked requiresShipping unitCost { amount currencyCode } createdAt updatedAt",
    children: { inventoryLevels: `id location { id } updatedAt ${quantities}` } },
  transfers: { root: "inventoryTransfers", type: "InventoryTransfer", objectType: "inventory_transfer", scope: ["read_inventory_transfers"],
    fields: "id name status totalQuantity receivedQuantity",
    children: { lineItems: "id inventoryItem { id } totalQuantity" } },
  orders: { root: "orders", type: "Order", objectType: "order", scope: ["read_orders"], ordersHistory: true, partial: true, window: { sort: "UPDATED_AT" }, maxPageSize: 4,
    fields: `id name createdAt updatedAt processedAt cancelledAt cancelReason edited displayFinancialStatus displayFulfillmentStatus
      currencyCode presentmentCurrencyCode sourceName ${customerId} paymentGatewayNames
      totalPriceSet ${money} currentTotalPriceSet ${money} totalTaxSet ${money} totalShippingPriceSet ${money}
      totalDiscountsSet ${money} transactions(first: 25) { ${transaction} }
      refunds { id createdAt totalRefundedSet ${money} }
      fulfillments(first: 25) { id createdAt updatedAt status deliveredAt trackingInfo(first: 10) { company number } }`,
    children: { lineItems: lineFields, agreements: "id happenedAt reason __typename",
      shippingLines: `id title originalPriceSet ${money} discountedPriceSet ${money} discountAllocations { allocatedAmountSet ${money} discountApplication { index } }`,
      discountApplications: "index allocationMethod targetSelection targetType value { ... on MoneyV2 { amount currencyCode } ... on PricingPercentageValue { percentage } } ... on DiscountCodeApplication { code }",
    } },
  order_returns: { root: "orders", type: "Order", objectType: "order_return_observation", scope: ["read_orders", "read_returns"], ordersHistory: true, partial: true, maxPageSize: 1,
    fields: `id updatedAt refunds { id createdAt updatedAt totalRefundedSet ${money} ${renderEmbedded("order_returns", "refunds")} }`,
    children: { returns: `id name status createdAt closedAt totalQuantity ${renderEmbedded("order_returns", "returns")}` } },
  order_fulfillments: { root: "orders", type: "Order", objectType: "order_fulfillment_observation", scope: ["read_orders"], ordersHistory: true, partial: true, maxPageSize: 1,
    fields: `id updatedAt fulfillments(first: 10) { id status deliveredAt createdAt updatedAt location { id } trackingInfo(first: 10) { company number }
      ${renderEmbedded("order_fulfillments", "fulfillments")} }` },
  order_journeys: { root: "orders", type: "Order", objectType: "order_journey", scope: ["read_orders"], ordersHistory: true,
    fields: `id updatedAt customerJourneySummary { ready customerOrderIndex daysToConversion
      firstVisit { occurredAt source sourceType landingPage referrerUrl utmParameters { source medium campaign content term } }
      lastVisit { occurredAt source sourceType landingPage referrerUrl utmParameters { source medium campaign content term } } }` },
  drafts: { root: "draftOrders", type: "DraftOrder", objectType: "draft_order", scope: ["read_draft_orders"],
    fields: `id name status createdAt updatedAt completedAt order { id } ${customerId} totalPriceSet ${money}`,
    children: { lineItems: "id title sku quantity variant { id }" } },
  customers: { root: "customers", type: "Customer", objectType: "customer", scope: ["read_customers"],
    fields: "id createdAt updatedAt numberOfOrders amountSpent { amount currencyCode } tags" },
  abandoned_checkouts: { root: "abandonedCheckouts", type: "AbandonedCheckout", objectType: "abandoned_checkout", scope: ["read_orders"],
    fields: `id name createdAt updatedAt completedAt ${customerId}`,
    children: { lineItems: "id title sku quantity variant { id }" } },
  fulfillment_orders: { root: "fulfillmentOrders", type: "FulfillmentOrder", objectType: "fulfillment_order",
    scope: ["read_merchant_managed_fulfillment_orders"], fields: "id status requestStatus orderId assignedLocation { location { id } }",
    children: { lineItems: "id totalQuantity remainingQuantity lineItem { id }" } },
  discounts: { root: "discountNodes", type: "DiscountNode", objectType: "discount", scope: ["read_discounts"], partial: true,
    fields: `id discount { __typename
      ... on DiscountCodeBasic { title status startsAt endsAt codes(first: 10) { nodes { id code } pageInfo { hasNextPage endCursor } } }
      ... on DiscountAutomaticBasic { title status startsAt endsAt }
      ... on DiscountCodeFreeShipping { title status startsAt endsAt }
      ... on DiscountCodeBxgy { title status startsAt endsAt }
      ... on DiscountAutomaticBxgy { title status startsAt endsAt } }` },
} satisfies Record<string, Selection>;

const recordSelection = (def: Selection) => [
  def.fields,
  ...Object.entries(def.children ?? {}).map(([name, fields]) => renderConnection(name, fields)),
].join(" ");

const SCOPE_LIST = [...new Set(Object.values(datasets).flatMap((d) => d.scope))];
const identityQuery = "query ShopIdentity { shop { id name myshopifyDomain } currentAppInstallation { accessScopes { handle } } }";
const queries: Record<string, string> = { ShopIdentity: identityQuery };
for (const [key, def] of Object.entries<Selection>(datasets)) {
  const op = `Shopify_${key}`;
  if (def.singleton) {
    queries[op] = `query ${op} { ${def.root} { ${def.fields} } }`;
    continue;
  }
  const filter = def.window ? ", query: $filter" + (def.window.sort ? ", sortKey: " + def.window.sort : "") : "";
  const required = def.root === "metaobjects" ? ", type: $type" : filter;
  const extra = (def.root === "metaobjects" ? ", $type: String!" : def.window ? ", $filter: String" : "")
    + (recordSelection(def).includes("$withCustomer") ? ", $withCustomer: Boolean!" : "");
  queries[op] = `query ${op}($first: Int!, $after: String${extra}) {
    ${def.root}(first: $first, after: $after${required}) { ${pageInfo} nodes { ${recordSelection(def)} } }
  }`;
  const addChild = (name: string, type: string, selection: string) => {
    const nested = `${op}_${name}`;
    queries[nested] = `query ${nested}($id: ID!, $after: String!) { node(id: $id) { id ... on ${type} { ${selection} } } }`;
  };
  for (const [child, fields] of Object.entries(def.children ?? {}))
    addChild(child, def.type, renderConnection(child, fields, ", after: $after"));
  for (const group of groups[key] ?? []) {
    for (const [child, fields] of Object.entries(group.children))
      addChild(`${group.group}_${child}`, group.type, renderConnection(child, fields, ", after: $after"));
  }
  if (key === "markets") addChild("regions", def.type, regions(", after: $after"));
}
export const SHOPIFY_QUERIES = Object.freeze(queries);

type JsonObject = Record<string, JsonValue>;
function utcMillis(value: string | undefined): number {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(value))
    throw new InvalidProviderResponse("Shopify update windows require UTC dates or timestamps");
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value.slice(0, 10))
    throw new InvalidProviderResponse("Invalid Shopify date");
  return time;
}
function object(value: unknown): JsonObject {
  if (!isPlainObject(value)) throw new InvalidProviderResponse("Shopify expected an object");
  return value as JsonObject;
}
function requiredText(value: unknown): string {
  if (typeof value !== "string" || !value) throw new InvalidProviderResponse("Shopify expected a nonempty string");
  return value;
}
function shopHost(host: string | null): string {
  const validated = validateConnectionHost(shopify.manifest, host);
  if (!validated) throw new AuthorizationRequired("Missing Shopify shop host");
  return validated;
}
async function graphql(ctx: AdapterContext, op: string, variables?: JsonObject) {
  const result = await ctx.http({
    method: "POST", url: `https://${shopHost(ctx.connection.host)}${SHOPIFY_API}`,
    headers: { "x-shopify-access-token": oauthToken(ctx.credentials.access_token), "content-type": "application/json",
      ...(variables?.filter ? { "shopify-search-query-debug": "1" } : {}) },
    body: JSON.stringify({ operationName: op, query: SHOPIFY_QUERIES[op], variables }),
  });
  if (result.status === 401 || (result.status === 403 && op === "ShopIdentity")) throw new AuthorizationRequired();
  if (result.status === 403) throw new ResearchError("Shopify denied the requested dataset", "dataset_access_denied", 403);
  const retry = Number(result.headers["retry-after"]);
  if (result.status === 429) throw new RateLimited(Number.isFinite(retry) && retry > 0 ? Math.min(60, retry) * 1000 : 1000);
  if (result.status >= 500) throw new TransientProviderError(`Shopify HTTP ${result.status}`);
  if (result.status !== 200 || result.headers["x-shopify-api-version"] !== SHOPIFY_VERSION)
    throw new InvalidProviderResponse("Unexpected Shopify response status or API version");
  const body = object(parseLossless(result.text));
  if (variables?.filter && isPlainObject(body.extensions) && Array.isArray(body.extensions.search) &&
      body.extensions.search.some((search) => isPlainObject(search) && Array.isArray(search.warnings) && search.warnings.length))
    throw new InvalidProviderResponse("Shopify reported warnings applying its update filter");
  const errors = body.errors ?? [];
  if (!Array.isArray(errors)) throw new InvalidProviderResponse("Invalid Shopify GraphQL errors field");
  const codes = errors.map((e) => {
    const extensions = object(e).extensions;
    return extensions ? object(extensions).code : null;
  });
  if (codes.includes("THROTTLED")) throw new RateLimited(1000);
  if (codes.includes("INTERNAL_SERVER_ERROR")) throw new TransientProviderError("Shopify GraphQL internal error");
  const accessDenied = codes.includes("ACCESS_DENIED");
  // Codes and index-free paths only: Shopify error messages may echo data.
  const errorSummary = [...new Set(errors.map((e, i) => {
    const path = object(e).path;
    return `${typeof codes[i] === "string" ? codes[i] : "UNCODED"} at ${Array.isArray(path) ? path.map((p) => typeof p === "number" ? "[]" : String(p)).join(".") : "?"}`;
  }))].join("; ").slice(0, 1000);
  if (accessDenied && !isPlainObject(body.data)) {
    if (op === "ShopIdentity") throw new AuthorizationRequired();
    throw new ResearchError("Shopify denied the requested dataset", "dataset_access_denied", 403);
  }
  if (!isPlainObject(body.data)) throw new InvalidProviderResponse("Shopify GraphQL returned no usable data");
  return { data: object(body.data), partial: errors.length > 0, accessDenied, errorSummary };
}

async function identity(ctx: AdapterContext) {
  const { data, partial } = await graphql(ctx, "ShopIdentity");
  if (partial) throw new AuthorizationRequired("Shopify identity or scope response is incomplete");
  const shop = object(data.shop);
  const externalAccountId = requiredText(shop.id);
  const accountHost = requiredText(shop.myshopifyDomain).toLowerCase();
  const scopes = object(data.currentAppInstallation).accessScopes;
  if (!Array.isArray(scopes) || !/^gid:\/\/shopify\/Shop\/\d+$/.test(externalAccountId))
    throw new InvalidProviderResponse("Shopify identity or scopes are invalid");
  const grantedPermissions = readShopifyScopes(scopes.map((scope) => requiredText(object(scope).handle)));
  if (accountHost !== shopHost(ctx.connection.host)) throw new ResearchError("Shopify provider reported a different shop host", "host_mismatch", 409);
  if (!["pending", "contract", externalAccountId].includes(ctx.connection.externalAccountId))
    throw new AuthorizationRequired("Shopify token belongs to a different shop account");
  return { externalAccountId, accountHost, displayName: requiredText(shop.name), grantedPermissions };
}

function connection(value: unknown, limit: number) {
  const conn = object(value);
  const info = object(conn.pageInfo);
  if (!Array.isArray(conn.nodes) || conn.nodes.length > limit || typeof info.hasNextPage !== "boolean")
    throw new InvalidProviderResponse("Invalid Shopify connection");
  return { nodes: conn.nodes, pageInfo: info, next: info.hasNextPage ? requiredText(info.endCursor) : null };
}

function regionParent(node: JsonObject): JsonObject | null {
  const conditions = node.conditions;
  if (!isPlainObject(conditions) || !isPlainObject(conditions.regionsCondition)) return null;
  return object(conditions.regionsCondition);
}

async function collectChild(ctx: AdapterContext, operation: string, id: string, parent: JsonObject, key: string,
  rootPartial: boolean, budget: { remaining: number }, parentAt: (node: JsonObject) => JsonObject | null = (node) => node) {
  if (!isPlainObject(parent[key]) && rootPartial) return true;
  let page = connection(parent[key], CHILD_SIZE);
  const nodes = [...page.nodes];
  const visited = new Set<string>();
  let incomplete = rootPartial;
  while (page.next !== null && !rootPartial) {
    if (visited.size >= MAX_CHILD_PAGES - 1 || budget.remaining === 0 || ctx.signal?.aborted) { incomplete = true; break; }
    budget.remaining--;
    visited.add(page.next);
    const next = await graphql(ctx, operation, { id, after: page.next });
    const node = next.data.node;
    const target = isPlainObject(node) && node.id === id ? parentAt(object(node)) : null;
    if (!target || !isPlainObject(target[key])) { incomplete = true; break; }
    const candidate = connection(target[key], CHILD_SIZE);
    if (candidate.next && visited.has(candidate.next)) { incomplete = true; break; }
    page = candidate;
    nodes.push(...page.nodes);
    if (next.partial) { incomplete = true; break; }
  }
  parent[key] = { nodes, pageInfo: page.pageInfo };
  return incomplete;
}

async function hydrate(ctx: AdapterContext, key: string, def: Selection, node: JsonObject, rootPartial: boolean, budget: { remaining: number }) {
  let incomplete = rootPartial;
  const op = `Shopify_${key}`;
  const id = requiredText(node.id);
  for (const child of Object.keys(def.children ?? {})) {
    if (await collectChild(ctx, `${op}_${child}`, id, node, child, rootPartial, budget)) incomplete = true;
  }
  const market = key === "markets" ? regionParent(node) : null;
  if (market && await collectChild(ctx, `${op}_regions`, id, market, "regions", rootPartial, budget, regionParent)) incomplete = true;
  for (const group of groups[key] ?? []) {
    const raw = node[group.group];
    const children = group.connection && isPlainObject(raw) ? raw.nodes : raw;
    if (!Array.isArray(children)) { incomplete = true; continue; }
    for (const entry of children) {
      if (!isPlainObject(entry) || typeof entry.id !== "string") { incomplete = true; continue; }
      const parent = object(entry);
      for (const child of Object.keys(group.children)) {
        if (await collectChild(ctx, `${op}_${group.group}_${child}`, entry.id, parent, child, rootPartial, budget)) incomplete = true;
      }
    }
  }
  return incomplete;
}

function hasUncollectedChildren(value: JsonValue): boolean {
  if (Array.isArray(value)) return value.some(hasUncollectedChildren);
  if (!isPlainObject(value)) return false;
  const info = value.pageInfo;
  return (isPlainObject(info) && info.hasNextPage === true) || Object.values(value).some(hasUncollectedChildren);
}

const descriptors = Object.entries<Selection>(datasets).map(([key, d]): DatasetDescriptor => ({
  key, label: key.replaceAll("_", " ").replace(/^./, (s) => s.toUpperCase()), objectTypes: [d.objectType],
  identity: { field: "id", scope: "account", semantics: "Opaque Shopify GID, scoped to the confirmed shop" },
  pagination: { kind: d.singleton ? "none" : "cursor", maxPageSize: d.singleton ? 1 : d.maxPageSize ?? PAGE_SIZE, reportsTotal: false },
  history: { available: Boolean(d.ordersHistory), note: d.ordersHistory ? "Orders default to 60 days. Older orders require approved read_all_orders." : "Current accessible observations, no historical replay guarantee." },
  incremental: d.window
    ? { supported: true, kind: "updated_since", deletions: "not_exposed", note: "Root updated_at filter with ten-minute overlap; child changes are not guaranteed to advance the parent." }
    : { supported: false, note: "Repeat full scans. No discovery of unseen intermediate changes." },
  deletion: { semantics: key === "orders" ? "status_field" : "unknown", note: "Absence never proves deletion." },
  consistency: "none", listCompleteness: d.partial ? "partial" : "summary",
}));

export const shopify: ResearchAdapter = {
  manifest: {
    id: "shopify.research", displayName: "Shopify commerce research", adapterVersion: "0.2.0",
    contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: false, kind: "api",
    auth: { method: "oauth2", requiredPermissions: SCOPE_LIST,
      forbiddenPermissions: ["write_orders", "write_products", "write_customers", "write_inventory", "write_discounts", "write_returns", "write_draft_orders"],
      readOnlyCredentials: "yes", notes: "Standalone app authorization. Each dataset checks its specific read scopes." },
    connectionHost: { pattern: "{label}.myshopify.com", label: "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", description: "Merchant myshopify.com domain" },
    endpoints: [
      { host: "{connection}", method: "POST", path: SHOPIFY_API, assertReadOnly: persistedQueries(SHOPIFY_QUERIES) },
      { host: "{connection}", method: "POST", path: SHOPIFY_TOKEN_PATH, purpose: "auth" },
    ],
    capabilities: { oauth: true, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: descriptors, rateLimit: { requestsPerSecond: 4, maxRetries: 2, baseBackoffMs: 500 },
    sensitivePaths: ["customer", "tags", "description", "descriptionHtml", "media.nodes[].alt", "media.nodes[].preview.image.altText", "media.nodes[].image.altText", "image.altText", "metafields.nodes[].value", "fields[].value",
      "customerJourneySummary", "fulfillments[].trackingInfo", "discount.codes", "discountApplications.nodes[].code"],
    limitations: [
      "Merchant entitlements and provider behavior remain unverified. Fixture mode blocks egress.",
      "Selected fields and bounded nested reads. Transactions, fulfillments and tracking arrays have no cursors; discount variants are selective.",
      "Metaobject reads require an operator-approved type. Bulk job creation, billing, and storefront tracking are outside this adapter.",
    ],
  },
  async validate(ctx) {
    const account = await identity(ctx);
    if (!account.grantedPermissions.includes("read_orders")) throw new AuthorizationRequired("Shopify read_orders is required");
    return account;
  },
  async fetchPage(ctx, req) {
    const def: Selection | undefined = Object.hasOwn(datasets, req.dataset) ? datasets[req.dataset as keyof typeof datasets] : undefined;
    if (!def || (req.mode !== "full" && !def.window)) throw new InvalidProviderResponse("Unsupported Shopify dataset or collection mode");
    const position = def.window && req.cursor !== null ? object(req.cursor) : null;
    const after = position ? position.after : req.cursor;
    if (after !== null && (typeof after !== "string" || !after || after.length > 4096 || def.singleton))
      throw new InvalidProviderResponse("Invalid Shopify cursor");
    if (!Number.isSafeInteger(req.pageSize) || req.pageSize < 1) throw new InvalidProviderResponse("Invalid Shopify page size");
    const account = await identity(ctx);
    if (def.scope.some((scope) => !account.grantedPermissions.includes(scope)))
      throw new AuthorizationRequired("Shopify dataset permission is missing");
    const day = 86_400_000;
    const overlap = 10 * 60_000;
    const acceptedUntil = req.until ? utcMillis(req.until) : null;
    const end = position ? utcMillis(requiredText(position.end)) : (req.mode === "full" ? Date.now() : acceptedUntil ?? Date.now());
    if (req.mode !== "full" && acceptedUntil !== null && acceptedUntil !== end) throw new InvalidProviderResponse("Shopify window changed during paging");
    const since = req.mode === "full" ? null : utcMillis(req.since);
    if (since !== null && (since >= end || end > Date.now() + overlap))
      throw new InvalidProviderResponse("Invalid Shopify update window");
    const start = since === null ? null : (req.mode === "incremental" ? since - overlap : since);
    if (start !== null && def.ordersHistory && start < Date.now() - day * 60 && !account.grantedPermissions.includes("read_all_orders"))
      throw new ResearchError("Shopify older order research requires approved read_all_orders", "history_scope_required", 403);
    const first = Math.min(def.maxPageSize ?? PAGE_SIZE, req.pageSize);
    const op = `Shopify_${req.dataset}`;
    const variables: JsonObject = { first, after };
    if (def.window) variables.filter = start === null ? null :
      `updated_at:>='${new Date(start).toISOString()}' updated_at:<'${new Date(end).toISOString()}'`;
    const customerWithheld = SHOPIFY_QUERIES[op].includes("$withCustomer") && !account.grantedPermissions.includes("read_customers");
    if (SHOPIFY_QUERIES[op].includes("$withCustomer")) variables.withCustomer = !customerWithheld;
    if (def.root === "metaobjects") {
      const type = process.env.RESEARCH_SHOPIFY_METAOBJECT_TYPE;
      if (!type || !/^(?:\$app:)?[a-z0-9][a-z0-9_-]{0,62}$/.test(type))
        throw new ResearchError("An approved Shopify metaobject type is required", "dataset_not_configured", 422);
      variables.type = type;
    }
    const { data, partial, accessDenied, errorSummary } = await graphql(ctx, op, def.singleton ? undefined : variables);
    if (partial && data[def.root] == null) {
      if (accessDenied) throw new ResearchError("Shopify denied the requested dataset", "dataset_access_denied", 403);
      throw new InvalidProviderResponse("Shopify GraphQL did not return the requested root");
    }
    const root = def.singleton ? { nodes: [data[def.root]], next: null } : connection(data[def.root], first);
    let truncated = partial;
    const records = [];
    const budget = { remaining: MAX_CHILD_REQUESTS_PER_PAGE };
    for (const raw of root.nodes) {
      if (raw === null && partial) continue;
      const node = object(raw);
      if (partial && typeof node.id !== "string") continue;
      if (def.singleton && node.id !== account.externalAccountId) throw new InvalidProviderResponse("Shopify shop record disagrees with the confirmed account");
      if (start !== null) {
        if (partial && typeof node.updatedAt !== "string") continue;
        const updated = utcMillis(requiredText(node.updatedAt));
        if (updated < start || updated >= end) throw new InvalidProviderResponse("Shopify returned a record outside its requested update window");
      }
      const incomplete = await hydrate(ctx, req.dataset, def, node, partial, budget) || Boolean(def.partial && hasUncollectedChildren(node));
      truncated ||= incomplete;
      records.push({
        objectType: def.objectType, externalId: requiredText(node.id), payload: node,
        completeness: incomplete || def.partial ? "partial" as const : "summary" as const,
        sourceCreatedAt: typeof node.createdAt === "string" ? node.createdAt : undefined,
        sourceUpdatedAt: typeof node.updatedAt === "string" ? node.updatedAt : undefined,
        state: node.cancelledAt ? "cancelled" as const : "present" as const,
        provenance: { operation: op, partialResponse: incomplete, ...(customerWithheld ? { customerWithheld: true } : {}), nestedConnectionsAssembled: Boolean(def.children),
          historyRestricted: Boolean(def.ordersHistory && !account.grantedPermissions.includes("read_all_orders")) },
      });
    }
    const syncToken = def.window ? new Date(end).toISOString() : undefined;
    const nextCursor = def.window && root.next ? { after: root.next, end: syncToken! } : root.next;
    return { records, nextCursor, apiVersion: SHOPIFY_VERSION,
      ...(truncated ? { truncated: true, ...(errorSummary ? { truncatedReason: `Shopify GraphQL errors: ${errorSummary}` } : {}) } : {}),
      ...(root.next === null && req.mode !== "range" && syncToken ? { syncToken } : {}),
    };
  },
  async refreshCredentials(ctx) {
    if (!ctx.credentials.refresh_expires_at || Date.parse(ctx.credentials.refresh_expires_at) <= Date.now())
      throw new AuthorizationRequired("Shopify offline refresh grant expired");
    const refreshed = await shopifyTokenRequest(ctx.http, shopHost(ctx.connection.host), {
      grant_type: "refresh_token", refresh_token: oauthToken(ctx.credentials.refresh_token),
    });
    await identity({ ...ctx, credentials: refreshed.credentials });
    return refreshed;
  },
  oauth: {
    callbackKind: "shopify",
    authorizationUrl({ host, state, redirectUri, trialStage }) {
      // A live trial requests only the reviewed first-trial scopes; customer and all-orders access need separate review.
      const scope = trialStage ? SHOPIFY_TRIAL_SCOPES : [...SCOPE_LIST, ...(process.env.RESEARCH_SHOPIFY_ALL_ORDERS === "1" ? ["read_all_orders"] : [])];
      const params = new URLSearchParams({ client_id: shopifyClientId(), scope: scope.join(","), state, redirect_uri: redirectUri });
      return `https://${shopHost(host)}/admin/oauth/authorize?${params}`;
    },
    async exchangeCode({ host, code, callback, http }) {
      const domain = shopHost(host);
      verifyShopifyCallback(callback?.kind === "shopify" ? callback.signedQuery : undefined, code, domain);
      return shopifyTokenRequest(http, domain, { code, expiring: 1 });
    },
  },
};
