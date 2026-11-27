import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, ResearchError,
  TransientProviderError, type AdapterContext, type DatasetDescriptor, type ResearchAdapter,
} from "../contract";
import { persistedQueries } from "../graphql";
import { validateConnectionHost } from "../http";
import { isPlainObject, parseLossless, type JsonValue } from "../json";

export const SHOPIFY_VERSION = "2026-10";
export const SHOPIFY_API = `/admin/api/${SHOPIFY_VERSION}/graphql.json`;
const OAUTH = "/admin/oauth/access_token";
const PAGE_SIZE = 10;
const CHILD_SIZE = 10;
const MAX_CHILD_PAGES = 20;
const money = "{ shopMoney { amount currencyCode } presentmentMoney { amount currencyCode } }";
const pageInfo = "pageInfo { hasNextPage endCursor }";
const quantities = 'quantities(names: ["on_hand", "available", "committed", "reserved", "incoming", "damaged", "safety_stock", "quality_control"]) { name quantity }';
const lineFields = `id name title variantTitle vendor sku quantity currentQuantity variant { id } product { id }
  lineItemGroup { id } originalUnitPriceSet ${money} originalTotalSet ${money} discountedTotalSet ${money}
  discountAllocations { allocatedAmountSet ${money} discountApplication { index } }
  taxLines { title rate priceSet ${money} }`;
const transaction = `id paymentId parentTransaction { id } kind status gateway formattedGateway createdAt processedAt
  errorCode amountSet ${money} settlementCurrency settlementCurrencyRate`;
const variant = "id title sku barcode price compareAtPrice inventoryPolicy selectedOptions { name value } image { id url altText } inventoryItem { id tracked }";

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
}

const datasets = {
  shop: { root: "shop", type: "Shop", objectType: "shop", scope: [], singleton: true,
    fields: "id name myshopifyDomain currencyCode enabledPresentmentCurrencies ianaTimezone taxesIncluded taxShipping" },
  locations: { root: "locations", type: "Location", objectType: "location", scope: ["read_locations"],
    fields: "id name isActive fulfillsOnlineOrders isFulfillmentService fulfillmentService { id serviceName }" },
  publications: { root: "publications", type: "Publication", objectType: "publication", scope: ["read_publications"],
    fields: "id supportsFuturePublishing autoPublish", children: { channels: "id name handle" } },
  markets: { root: "markets", type: "Market", objectType: "market", scope: ["read_markets"],
    fields: "id name handle status currencySettings { baseCurrency { currencyCode } localCurrencies }",
    children: { regions: "id name ... on MarketRegionCountry { code }" } },
  products: { root: "products", type: "Product", objectType: "product", scope: ["read_products"],
    fields: "id title handle description descriptionHtml vendor productType category { id fullName } tags status createdAt updatedAt options { id name values }",
    children: {
      variants: variant,
      collections: "id title handle",
      media: "id alt mediaContentType status preview { image { url altText } } ... on MediaImage { image { id url altText width height } }",
      metafields: "id namespace key type value",
    } },
  variants: { root: "productVariants", type: "ProductVariant", objectType: "variant", scope: ["read_products"],
    fields: `${variant} product { id } `,
    children: { productVariantComponents: "id quantity productVariant { id product { id } }", metafields: "id namespace key type value" } },
  collections: { root: "collections", type: "Collection", objectType: "collection", scope: ["read_products"],
    fields: "id handle title description updatedAt image { id url altText }" },
  metaobjects: { root: "metaobjects", type: "Metaobject", objectType: "metaobject", scope: ["read_metaobjects"],
    fields: "id type handle updatedAt fields { key type value }" },
  inventory: { root: "inventoryItems", type: "InventoryItem", objectType: "inventory_item", scope: ["read_inventory"],
    fields: "id sku tracked requiresShipping unitCost { amount currencyCode } createdAt updatedAt",
    children: { inventoryLevels: `id location { id } updatedAt ${quantities}` } },
  transfers: { root: "inventoryTransfers", type: "InventoryTransfer", objectType: "inventory_transfer", scope: ["read_inventory_transfers"],
    fields: "id name status totalQuantity receivedQuantity",
    children: { lineItems: "id inventoryItem { id } totalQuantity" } },
  orders: { root: "orders", type: "Order", objectType: "order", scope: ["read_orders"], ordersHistory: true, partial: true,
    fields: `id name createdAt updatedAt processedAt cancelledAt cancelReason edited displayFinancialStatus displayFulfillmentStatus
      currencyCode presentmentCurrencyCode sourceName customer { id } paymentGatewayNames
      totalPriceSet ${money} currentTotalPriceSet ${money} totalTaxSet ${money} totalShippingPriceSet ${money}
      totalDiscountsSet ${money} transactions(first: 25) { ${transaction} }
      refunds { id createdAt totalRefundedSet ${money} }
      fulfillments(first: 25) { id createdAt updatedAt status deliveredAt trackingInfo(first: 10) { company number } }`,
    children: { lineItems: lineFields,
      shippingLines: `id title originalPriceSet ${money} discountedPriceSet ${money} discountAllocations { allocatedAmountSet ${money} discountApplication { index } }`,
      discountApplications: "index allocationMethod targetSelection targetType value { ... on MoneyV2 { amount currencyCode } ... on PricingPercentageValue { percentage } } ... on DiscountCodeApplication { code }",
    } },
  order_returns: { root: "orders", type: "Order", objectType: "order_return_observation", scope: ["read_orders", "read_returns"], ordersHistory: true, partial: true,
    fields: `id updatedAt refunds { id createdAt totalRefundedSet ${money} refundLineItems(first: 10) { ${pageInfo}
      nodes { id quantity restockType restocked location { id } lineItem { id } } } }`,
    children: { returns: `id name status createdAt closedAt totalQuantity returnLineItems(first: 10) { ${pageInfo}
      nodes { id quantity ... on ReturnLineItem { fulfillmentLineItem { id lineItem { id } } } } }
      refunds(first: 10) { ${pageInfo} nodes { id } }
      exchangeLineItems(first: 10) { ${pageInfo} nodes { id productId variantId quantity processedQuantity lineItems { id } } }
      reverseFulfillmentOrders(first: 10) { ${pageInfo} nodes { id status } }` } },
  order_fulfillments: { root: "orders", type: "Order", objectType: "order_fulfillment_observation", scope: ["read_orders"], ordersHistory: true, partial: true,
    fields: `id updatedAt fulfillments(first: 25) { id status deliveredAt createdAt updatedAt location { id } trackingInfo(first: 10) { company number }
      events(first: 10) { ${pageInfo} nodes { id status happenedAt estimatedDeliveryAt } }
      fulfillmentLineItems(first: 10) { ${pageInfo} nodes { id quantity lineItem { id } } } }` },
  order_journeys: { root: "orders", type: "Order", objectType: "order_journey", scope: ["read_orders"], ordersHistory: true,
    fields: `id updatedAt customerJourneySummary { ready customerOrderIndex daysToConversion
      firstVisit { occurredAt source sourceType landingPage referrerUrl utmParameters { source medium campaign content term } }
      lastVisit { occurredAt source sourceType landingPage referrerUrl utmParameters { source medium campaign content term } } }` },
  drafts: { root: "draftOrders", type: "DraftOrder", objectType: "draft_order", scope: ["read_draft_orders"],
    fields: `id name status createdAt updatedAt completedAt order { id } customer { id } totalPriceSet ${money}`,
    children: { lineItems: "id title sku quantity variant { id }" } },
  customers: { root: "customers", type: "Customer", objectType: "customer", scope: ["read_customers"],
    fields: "id createdAt updatedAt numberOfOrders amountSpent { amount currencyCode } tags" },
  abandoned_checkouts: { root: "abandonedCheckouts", type: "AbandonedCheckout", objectType: "abandoned_checkout", scope: ["read_orders"],
    fields: "id name createdAt updatedAt completedAt customer { id }",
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
  ...Object.entries(def.children ?? {}).map(([name, fields]) => `${name}(first: ${CHILD_SIZE}) { ${pageInfo} nodes { ${fields} } }`),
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
  const required = def.root === "metaobjects" ? ", type: $type" : "";
  const extra = def.root === "metaobjects" ? ", $type: String!" : "";
  queries[op] = `query ${op}($first: Int!, $after: String${extra}) {
    ${def.root}(first: $first, after: $after${required}) { ${pageInfo} nodes { ${recordSelection(def)} } }
  }`;
  for (const [child, fields] of Object.entries(def.children ?? {})) {
    const nested = `${op}_${child}`;
    queries[nested] = `query ${nested}($id: ID!, $after: String!) {
      node(id: $id) { id ... on ${def.type} {
        ${child}(first: ${CHILD_SIZE}, after: $after) { ${pageInfo} nodes { ${fields} } }
      } }
    }`;
  }
}
export const SHOPIFY_QUERIES = Object.freeze(queries);

type JsonObject = Record<string, JsonValue>;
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
function token(value: unknown): string {
  if (typeof value !== "string" || !/^shpat_fixture_[a-z0-9_-]+$/.test(value)) throw new AuthorizationRequired("Shopify fixture token required");
  return value;
}
async function graphql(ctx: AdapterContext, op: string, variables?: JsonObject) {
  const result = await ctx.http({
    method: "POST", url: `https://${shopHost(ctx.connection.host)}${SHOPIFY_API}`,
    headers: { "x-shopify-access-token": token(ctx.credentials.access_token), "content-type": "application/json" },
    body: JSON.stringify({ operationName: op, query: SHOPIFY_QUERIES[op], variables }),
  });
  if (result.status === 401 || result.status === 403) throw new AuthorizationRequired();
  const retry = Number(result.headers["retry-after"]);
  if (result.status === 429) throw new RateLimited(Number.isFinite(retry) && retry > 0 ? Math.min(60, retry) * 1000 : 1000);
  if (result.status >= 500) throw new TransientProviderError(`Shopify HTTP ${result.status}`);
  if (result.status !== 200 || result.headers["x-shopify-api-version"] !== SHOPIFY_VERSION)
    throw new InvalidProviderResponse("Unexpected Shopify response status or API version");
  const body = object(parseLossless(result.text));
  const errors = body.errors ?? [];
  if (!Array.isArray(errors)) throw new InvalidProviderResponse("Invalid Shopify GraphQL errors field");
  const codes = errors.map((e) => {
    const extensions = object(e).extensions;
    return extensions ? object(extensions).code : null;
  });
  if (codes.includes("THROTTLED")) throw new RateLimited(1000);
  if (codes.includes("INTERNAL_SERVER_ERROR")) throw new TransientProviderError("Shopify GraphQL internal error");
  if (codes.includes("ACCESS_DENIED") && !isPlainObject(body.data)) throw new AuthorizationRequired();
  if (!isPlainObject(body.data)) throw new InvalidProviderResponse("Shopify GraphQL returned no usable data");
  return { data: object(body.data), partial: errors.length > 0 };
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
  const grantedPermissions = scopes.map((scope) => requiredText(object(scope).handle));
  if (grantedPermissions.some((scope) => !/^read_[a-z0-9_]+$/.test(scope)))
    throw new ResearchError("Shopify grant is not exclusively read-only", "write_permission_refused", 403);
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

async function hydrate(ctx: AdapterContext, op: string, def: Selection, node: JsonObject, rootPartial: boolean) {
  let incomplete = rootPartial;
  const id = requiredText(node.id);
  for (const child of Object.keys(def.children ?? {})) {
    if (rootPartial && !isPlainObject(node[child])) continue;
    let page = connection(node[child], CHILD_SIZE);
    const nodes = [...page.nodes];
    const visited = new Set<string>();
    while (page.next !== null && !rootPartial) {
      if (visited.size >= MAX_CHILD_PAGES - 1 || visited.has(page.next)) {
        incomplete = true;
        break;
      }
      visited.add(page.next);
      const next = await graphql(ctx, `${op}_${child}`, { id, after: page.next });
      if (next.partial) incomplete = true;
      if (!isPlainObject(next.data.node) || next.data.node.id !== id || !isPlainObject(next.data.node[child])) {
        incomplete = true;
        break;
      }
      const nextPage = connection(next.data.node[child], CHILD_SIZE);
      if (nextPage.next !== null && visited.has(nextPage.next)) {
        incomplete = true;
        break;
      }
      page = nextPage;
      nodes.push(...page.nodes);
      if (next.partial) break;
    }
    node[child] = { nodes, pageInfo: page.pageInfo };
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
  pagination: { kind: d.singleton ? "none" : "cursor", maxPageSize: d.singleton ? 1 : PAGE_SIZE, reportsTotal: false },
  history: { available: Boolean(d.ordersHistory), note: d.ordersHistory ? "Orders default to 60 days. Older orders require approved read_all_orders." : "Current accessible observations, no historical replay guarantee." },
  incremental: { supported: false, note: "Run another full scan to observe versions. No discovery of unseen intermediate changes." },
  deletion: { semantics: key === "orders" ? "status_field" : "unknown", note: "Absence never proves deletion." },
  consistency: "none", listCompleteness: d.partial ? "partial" : "summary",
}));

export const shopify: ResearchAdapter = {
  manifest: {
    id: "synthetic.shopify-research", displayName: "Shopify commerce research (synthetic)", adapterVersion: "0.1.0",
    contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: true, kind: "api",
    auth: { method: "oauth2", requiredPermissions: SCOPE_LIST,
      forbiddenPermissions: ["write_orders", "write_products", "write_customers", "write_inventory", "write_discounts", "write_returns", "write_draft_orders"],
      readOnlyCredentials: "yes", notes: "Fixture OAuth only. Each dataset also checks its exact read scopes." },
    connectionHost: { pattern: "{label}.myshopify-fixture.test", label: "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", description: "Synthetic mirror of the merchant myshopify.com domain" },
    endpoints: [
      { host: "{connection}", method: "POST", path: SHOPIFY_API, assertReadOnly: persistedQueries(SHOPIFY_QUERIES) },
      { host: "{connection}", method: "POST", path: OAUTH, purpose: "auth" },
    ],
    capabilities: { oauth: true, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: descriptors, rateLimit: { requestsPerSecond: 1000, maxRetries: 2, baseBackoffMs: 5 },
    sensitivePaths: ["customer", "tags", "description", "descriptionHtml", "media.nodes[].alt", "media.nodes[].preview.image.altText", "media.nodes[].image.altText", "image.altText", "variants.nodes[].image.altText", "metafields.nodes[].value", "fields[].value",
      "customerJourneySummary", "fulfillments[].trackingInfo", "discount.codes", "discountApplications.nodes[].code"],
    limitations: [
      "Fixture-only OAuth and transport. Provider responses and merchant entitlements remain unverified.",
      "Selected fields and bounded nested reads. Orders include capped transaction and fulfillment arrays; discount variants are selective.",
      "Metaobjects are restricted to the synthetic textile_spec type. Bulk job creation, billing, and storefront tracking are outside this adapter.",
    ],
  },
  async validate(ctx) {
    const account = await identity(ctx);
    if (!account.grantedPermissions.includes("read_orders")) throw new AuthorizationRequired("Shopify read_orders is required");
    return account;
  },
  async fetchPage(ctx, req) {
    const def: Selection | undefined = Object.hasOwn(datasets, req.dataset) ? datasets[req.dataset as keyof typeof datasets] : undefined;
    if (!def || req.mode !== "full") throw new InvalidProviderResponse("Unsupported Shopify dataset or collection mode");
    if (req.cursor !== null && (typeof req.cursor !== "string" || !req.cursor || req.cursor.length > 4096 || def.singleton))
      throw new InvalidProviderResponse("Invalid Shopify cursor");
    if (!Number.isSafeInteger(req.pageSize) || req.pageSize < 1) throw new InvalidProviderResponse("Invalid Shopify page size");
    const account = await identity(ctx);
    if (def.scope.some((scope) => !account.grantedPermissions.includes(scope)))
      throw new AuthorizationRequired("Shopify dataset permission is missing");
    const first = Math.min(PAGE_SIZE, req.pageSize);
    const op = `Shopify_${req.dataset}`;
    const variables: JsonObject = { first, after: req.cursor };
    if (def.root === "metaobjects") variables.type = "textile_spec";
    const { data, partial } = await graphql(ctx, op, def.singleton ? undefined : variables);
    if (partial && data[def.root] == null)
      throw new InvalidProviderResponse("Shopify GraphQL did not return the requested root");
    const root = def.singleton ? { nodes: [data[def.root]], next: null } : connection(data[def.root], first);
    let truncated = partial;
    const records = [];
    for (const raw of root.nodes) {
      if (raw === null && partial) continue;
      const node = object(raw);
      if (partial && typeof node.id !== "string") continue;
      if (def.singleton && node.id !== account.externalAccountId) throw new InvalidProviderResponse("Shopify shop record disagrees with the confirmed account");
      const incomplete = await hydrate(ctx, op, def, node, partial) || Boolean(def.partial && hasUncollectedChildren(node));
      truncated ||= incomplete;
      records.push({
        objectType: def.objectType, externalId: requiredText(node.id), payload: node,
        completeness: incomplete || def.partial ? "partial" as const : "summary" as const,
        sourceCreatedAt: typeof node.createdAt === "string" ? node.createdAt : undefined,
        sourceUpdatedAt: typeof node.updatedAt === "string" ? node.updatedAt : undefined,
        state: node.cancelledAt ? "cancelled" as const : "present" as const,
        provenance: { operation: op, partialResponse: incomplete, nestedConnectionsAssembled: Boolean(def.children),
          historyRestricted: Boolean(def.ordersHistory && !account.grantedPermissions.includes("read_all_orders")) },
      });
    }
    return { records, nextCursor: root.next, apiVersion: SHOPIFY_VERSION, ...(truncated ? { truncated: true } : {}) };
  },
  oauth: {
    authorizationUrl({ host, state, redirectUri, codeChallenge }) {
      const params = new URLSearchParams({ client_id: "threadflo-shopify-fixture", scope: SCOPE_LIST.join(","), state,
        redirect_uri: redirectUri, code_challenge: codeChallenge, code_challenge_method: "S256" });
      return `https://${shopHost(host)}/admin/oauth/authorize?${params}`;
    },
    async exchangeCode({ host, code, http, codeVerifier }) {
      const response = await http({ method: "POST", purpose: "auth", url: `https://${shopHost(host)}${OAUTH}`,
        headers: { "content-type": "application/json" }, body: JSON.stringify({ code, code_verifier: codeVerifier }) });
      if (response.status !== 200) throw new AuthorizationRequired("Shopify fixture code rejected");
      return { credentials: { access_token: token(object(parseLossless(response.text)).access_token) } };
    },
  },
};
