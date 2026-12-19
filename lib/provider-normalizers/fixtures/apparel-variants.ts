/**
 * SYNTHETIC apparel shop for variant mapping. Every value is invented; nothing describes a real business.
 * Shaped like the Shopify Admin GraphQL responses the shopify.research adapter reads, so collection runs through
 * the real adapter code. Pairs with the Threadflo catalogue in THREADFLO_CATALOGUE below.
 */
import { SHOPIFY_VERSION } from "../../research/adapters/shopify";
import { canonicalJson } from "../../research/json";
import { textBytes, type Transport } from "../../research/http";
import type { ThreadfloVariant } from "../variant-mapping";

export const BUSINESS = "biz_synthetic_apparel";
export const TENANT = "tenant_synthetic_apparel";
export const SHOP = { host: "synth-caps.myshopify.com", id: "gid://shopify/Shop/9301", name: "Synthetic Cap Studio" };

const gid = (type: string, id: string | number) => `gid://shopify/${type}/${id}`;
export const VARIANT = {
  TRAIL_OLIVE: gid("ProductVariant", 3011), TRAIL_RUST: gid("ProductVariant", 3012), TRAIL_SAND: gid("ProductVariant", 3013),
  RIDGE_OLIVE_M: gid("ProductVariant", 3021), RIDGE_OLIVE_L: gid("ProductVariant", 3022),
  BEANIE: gid("ProductVariant", 3031), TEE_TEAL: gid("ProductVariant", 3041), SOCKS: gid("ProductVariant", 3051),
};
const ITEM = Object.fromEntries(Object.entries(VARIANT).map(([k, v]) => [k, v.replace("ProductVariant", "InventoryItem")])) as Record<keyof typeof VARIANT, string>;
export const LOCATION = { ONLINE: gid("Location", 31), SHOP_FLOOR: gid("Location", 32) };
export const ORDER = { O1: gid("Order", 9101), O2: gid("Order", 9102), O3: gid("Order", 9103), O4: gid("Order", 9104) };

/** Threadflo side: designs (parent products) and their colourways. Ids are invented UUID-shaped strings. */
export const TF = {
  TRAIL: "00000000-0000-4000-8000-000000000101", TRAIL_OLIVE: "00000000-0000-4000-8000-000000000111", TRAIL_RUST: "00000000-0000-4000-8000-000000000112",
  TRAIL_SAND: "00000000-0000-4000-8000-000000000113", RIDGE: "00000000-0000-4000-8000-000000000201",
  RIDGE_OLIVE_M: "00000000-0000-4000-8000-000000000211", RIDGE_OLIVE_L: "00000000-0000-4000-8000-000000000212",
  BEANIE: "00000000-0000-4000-8000-000000000301", BEANIE_DEFAULT: "00000000-0000-4000-8000-000000000311",
  TEE: "00000000-0000-4000-8000-000000000401", TEE_TEAL_A: "00000000-0000-4000-8000-000000000411", TEE_TEAL_B: "00000000-0000-4000-8000-000000000412",
  SHOP_FLOOR: "00000000-0000-4000-8000-000000000901", ONLINE_GODOWN: "00000000-0000-4000-8000-000000000902",
};

export const THREADFLO_CATALOGUE: ThreadfloVariant[] = [
  { id: TF.TRAIL_OLIVE, designId: TF.TRAIL, design: "Trail Cap", colour: "Olive", size: null, sku: "TRAIL-OLV", archived: false },
  { id: TF.TRAIL_RUST, designId: TF.TRAIL, design: "Trail Cap", colour: "Rust", size: null, sku: "TRAIL-RST", archived: false },
  // Sand was archived in Threadflo; Shopify still lists it.
  { id: TF.TRAIL_SAND, designId: TF.TRAIL, design: "Trail Cap", colour: "Sand", size: null, sku: "TRAIL-SND", archived: true },
  { id: TF.RIDGE_OLIVE_M, designId: TF.RIDGE, design: "Ridge Cap", colour: "Olive", size: "M", sku: null, archived: false },
  { id: TF.RIDGE_OLIVE_L, designId: TF.RIDGE, design: "Ridge Cap", colour: "Olive", size: "L", sku: null, archived: false },
  // A design with a single colourway and no colour on the Shopify side.
  { id: TF.BEANIE_DEFAULT, designId: TF.BEANIE, design: "Beanie", colour: "Charcoal", size: null, sku: "BEANIE-01", archived: false },
  // Two Threadflo colourway records share the colour label "Teal": never guessed.
  { id: TF.TEE_TEAL_A, designId: TF.TEE, design: "Pocket Tee", colour: "Teal", size: null, sku: null, archived: false },
  { id: TF.TEE_TEAL_B, designId: TF.TEE, design: "Pocket Tee", colour: " teal", size: null, sku: null, archived: false },
];

export type ApparelStage = { o1Version: 1 | 2; stockContradiction: boolean };

const inr = (amount: string) => ({ amount, currencyCode: "INR" });
const bag = (amount: string) => ({ shopMoney: inr(amount), presentmentMoney: inr(amount) });
const conn = (nodes: unknown[], hasNextPage = false, endCursor: string | null = null) => ({ pageInfo: { hasNextPage, endCursor }, nodes });

function line(id: number, variant: string, sku: string | null, qty: number, current: number, unit: string, title: string, variantTitle: string) {
  const total = (Number(unit) * qty).toFixed(2);
  return {
    id: gid("LineItem", id), name: title, title, variantTitle, vendor: "Synthetic", sku, quantity: qty, currentQuantity: current,
    variant: { id: variant }, product: null, lineItemGroup: null,
    originalUnitPriceSet: bag(unit), originalTotalSet: bag(total), discountedTotalSet: bag(total), discountAllocations: [],
    taxLines: [{ title: "GST", rate: 0.05, priceSet: bag((Number(total) * 5 / 105).toFixed(2)) }],
  };
}

function order(id: string, name: string, at: string, updatedAt: string, total: string, current: string, lines: unknown[], f: Record<string, unknown> = {}) {
  return {
    id, name, createdAt: at, updatedAt, processedAt: at, cancelledAt: null, cancelReason: null, edited: false,
    displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED", currencyCode: "INR", presentmentCurrencyCode: "INR",
    sourceName: "web", paymentGatewayNames: ["razorpay"], totalShippingPriceSet: bag("0.00"), totalDiscountsSet: bag("0.00"),
    totalPriceSet: bag(total), currentTotalPriceSet: bag(current), totalTaxSet: bag((Number(total) * 5 / 105).toFixed(2)),
    transactions: [], refunds: [], fulfillments: [], lineItems: conn(lines), agreements: conn([]), shippingLines: conn([]), discountApplications: conn([]),
    ...f,
  };
}

export function apparelRows(stage: ApparelStage) {
  // O1: 2 Trail Olive and 1 Rust. In version 2 the customer returned one Olive and Shopify refunded it.
  const o1 = stage.o1Version === 1
    ? order(ORDER.O1, "#2001", "2026-12-02T05:00:00Z", "2026-12-02T05:00:00Z", "1497.00", "1497.00",
      [line(91011, VARIANT.TRAIL_OLIVE, "TRAIL-OLV", 2, 2, "499.00", "Trail Cap", "Olive"), line(91012, VARIANT.TRAIL_RUST, "TRAIL-RST", 1, 1, "499.00", "Trail Cap", "Rust")])
    : order(ORDER.O1, "#2001", "2026-12-02T05:00:00Z", "2026-12-05T09:00:00Z", "1497.00", "998.00",
      [line(91011, VARIANT.TRAIL_OLIVE, "TRAIL-OLV", 2, 1, "499.00", "Trail Cap", "Olive"), line(91012, VARIANT.TRAIL_RUST, "TRAIL-RST", 1, 1, "499.00", "Trail Cap", "Rust")],
      { displayFinancialStatus: "PARTIALLY_REFUNDED", refunds: [{ id: gid("Refund", 9201), createdAt: "2026-12-05T09:00:00Z", totalRefundedSet: bag("499.00") }] });
  const orders = [
    o1,
    order(ORDER.O2, "#2002", "2026-12-03T05:00:00Z", "2026-12-03T05:00:00Z", "1647.00", "1647.00",
      [line(91021, VARIANT.RIDGE_OLIVE_M, "RIDGE-OLV-M", 1, 1, "549.00", "Ridge Cap", "Olive / M"), line(91022, VARIANT.RIDGE_OLIVE_L, "RIDGE-OLV-L", 2, 2, "549.00", "Ridge Cap", "Olive / L")]),
    order(ORDER.O3, "#2003", "2026-12-04T05:00:00Z", "2026-12-04T05:00:00Z", "399.00", "399.00", [line(91031, VARIANT.BEANIE, "BEANIE-01", 1, 1, "399.00", "Beanie", "Default Title")]),
    // A sale of a Shopify-only product Threadflo does not stock.
    order(ORDER.O4, "#2004", "2026-12-04T06:00:00Z", "2026-12-04T06:00:00Z", "199.00", "199.00", [line(91041, VARIANT.SOCKS, "SOCK-01", 1, 1, "199.00", "Sports socks", "Default Title")]),
  ];
  const variant = (id: string, item: string, sku: string | null, price: string, options: Array<[string, string]>) => ({
    id, title: options.map(o => o[1]).join(" / "), sku, price, compareAtPrice: null, inventoryPolicy: "DENY",
    selectedOptions: options.map(([name, value]) => ({ name, value })), inventoryItem: { id: item, tracked: true },
  });
  const product = (id: number, title: string, variants: unknown[]) => ({
    id: gid("Product", id), title, handle: title.toLowerCase().replaceAll(" ", "-"), description: "Synthetic", descriptionHtml: "<p>Synthetic</p>", vendor: "Synthetic", productType: "Headwear",
    category: null, tags: [], status: "ACTIVE", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-15T00:00:00Z", options: [],
    variants: conn(variants), collections: conn([]), media: conn([]), metafields: conn([]),
  });
  const level = (id: number, loc: string, q: Record<string, number>) => ({
    id: gid("InventoryLevel", id), location: { id: loc }, updatedAt: "2026-12-06T10:00:00Z", quantities: Object.entries(q).map(([name, quantity]) => ({ name, quantity })),
  });
  const item = (id: string, sku: string | null, levels: unknown[]) => ({
    id, sku, tracked: true, requiresShipping: true, unitCost: null, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-12-06T10:00:00Z", inventoryLevels: conn(levels),
  });
  return {
    orders,
    products: [
      product(301, "Trail Cap", [
        variant(VARIANT.TRAIL_OLIVE, ITEM.TRAIL_OLIVE, "TRAIL-OLV", "499.00", [["Color", "Olive"]]),
        variant(VARIANT.TRAIL_RUST, ITEM.TRAIL_RUST, "TRAIL-RST", "499.00", [["Colour", "rust "]]),
        variant(VARIANT.TRAIL_SAND, ITEM.TRAIL_SAND, "TRAIL-SND", "499.00", [["Color", "Sand"]]),
      ]),
      // No SKUs here: the mapping comes from design and option names only.
      product(302, "Ridge Cap", [
        variant(VARIANT.RIDGE_OLIVE_M, ITEM.RIDGE_OLIVE_M, "RIDGE-OLV-M", "549.00", [["Color", "Olive"], ["Size", "M"]]),
        variant(VARIANT.RIDGE_OLIVE_L, ITEM.RIDGE_OLIVE_L, "RIDGE-OLV-L", "549.00", [["Color", "Olive"], ["Size", "L"]]),
      ]),
      product(303, "Beanie", [variant(VARIANT.BEANIE, ITEM.BEANIE, "BEANIE-01", "399.00", [["Title", "Default Title"]])]),
      product(304, "Pocket Tee", [variant(VARIANT.TEE_TEAL, ITEM.TEE_TEAL, null, "699.00", [["Color", "Teal"]])]),
      product(305, "Sports socks", [variant(VARIANT.SOCKS, ITEM.SOCKS, "SOCK-01", "199.00", [["Title", "Default Title"]])]),
    ],
    inventoryItems: [
      item(ITEM.TRAIL_OLIVE, "TRAIL-OLV", [level(93011, LOCATION.ONLINE, { available: stage.stockContradiction ? 5 : 6, on_hand: 6 }), level(93012, LOCATION.SHOP_FLOOR, { available: 4, on_hand: 4 })]),
      item(ITEM.TRAIL_RUST, "TRAIL-RST", [level(93021, LOCATION.ONLINE, { available: 3, on_hand: 3 })]),
      item(ITEM.RIDGE_OLIVE_M, "RIDGE-OLV-M", [level(93031, LOCATION.ONLINE, { available: 2, on_hand: 2 })]),
      item(ITEM.RIDGE_OLIVE_L, "RIDGE-OLV-L", [level(93041, LOCATION.ONLINE, { available: 1, on_hand: 1 })]),
      item(ITEM.BEANIE, "BEANIE-01", [level(93051, LOCATION.ONLINE, { available: 10, on_hand: 10 })]),
    ],
    locations: [
      { id: LOCATION.ONLINE, name: "Online godown", isActive: true, fulfillsOnlineOrders: true, isFulfillmentService: false, fulfillmentService: null },
      { id: LOCATION.SHOP_FLOOR, name: "Shop floor", isActive: true, fulfillsOnlineOrders: false, isFulfillmentService: false, fulfillmentService: null },
    ],
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({ status, headers, bytes: textBytes(canonicalJson(body)) });

export function apparelTransport(stage: ApparelStage): Transport {
  return async (req) => {
    const url = new URL(req.url);
    if (url.hostname !== SHOP.host || req.method !== "POST") throw new Error("synthetic Shopify transport refuses this request");
    const body = JSON.parse(req.body ?? "{}");
    const op: string = body.operationName;
    const headers = { "x-shopify-api-version": SHOPIFY_VERSION };
    if (op === "ShopIdentity") {
      return json({ data: { shop: { id: SHOP.id, name: SHOP.name, myshopifyDomain: SHOP.host },
        currentAppInstallation: { accessScopes: ["read_orders", "read_products", "read_inventory", "read_locations"].map((handle) => ({ handle })) } } }, 200, headers);
    }
    const rows = apparelRows(stage);
    const roots: Record<string, [string, unknown[]]> = {
      Shopify_orders: ["orders", rows.orders], Shopify_products: ["products", rows.products],
      Shopify_inventory: ["inventoryItems", rows.inventoryItems], Shopify_locations: ["locations", rows.locations],
    };
    const root = roots[op];
    if (!root) throw new Error(`synthetic Shopify transport has no ${op}`);
    const offset = body.variables.after ? Number(String(body.variables.after).replace("c-", "")) : 0;
    const page = root[1].slice(offset, offset + (body.variables.first as number));
    const end = offset + page.length;
    return json({ data: { [root[0]]: conn(page, end < root[1].length, end < root[1].length ? `c-${end}` : null) } }, 200, headers);
  };
}
