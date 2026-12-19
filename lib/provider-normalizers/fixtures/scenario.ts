/**
 * SYNTHETIC commerce + payments + shipping scenario. Every value is invented. Nothing here is merchant
 * evidence and no figure describes a real business. Transports answer the real research adapters
 * (shopify.research, razorpay.research, synthetic.shiprocket) so collection runs through their code.
 * Golden numbers derived from this data are in golden-results.json and were prepared by hand.
 */
import { SHOPIFY_VERSION } from "../../research/adapters/shopify";
import { canonicalJson } from "../../research/json";
import { textBytes, type Transport } from "../../research/http";

export const BUSINESS = "biz_synthetic_01";
export const TENANT = "tenant_synthetic_01";
export const SHOP_A = { host: "synth-a.myshopify.com", id: "gid://shopify/Shop/9001", name: "Synthetic Saree House A" };
export const SHOP_B = { host: "synth-b.myshopify.com", id: "gid://shopify/Shop/9002", name: "Synthetic Saree House B" };
export const RAZORPAY_ACCOUNT = "acc_SynthA";
export const SHIPROCKET_A = "SYN-SR-A";
export const SHIPROCKET_B = "SYN-SR-B";

const gid = (type: string, id: string | number) => `gid://shopify/${type}/${id}`;
export const ORDER = { O1: gid("Order", 7001), O2: gid("Order", 7002), O3: gid("Order", 7003), O4: gid("Order", 7004), O5: gid("Order", 7005), O6: gid("Order", 7006) };
export const VARIANT = { V1: gid("ProductVariant", 1011), V2: gid("ProductVariant", 1012), V3: gid("ProductVariant", 1021), V4: gid("ProductVariant", 1031) };
const ITEM = { V1: gid("InventoryItem", 5011), V2: gid("InventoryItem", 5012), V3: gid("InventoryItem", 5021), V4: gid("InventoryItem", 5031) };
const LOC = { L1: gid("Location", 1), L2: gid("Location", 2) };

const inr = (amount: string) => ({ amount, currencyCode: "INR" });
const bag = (amount: string) => ({ shopMoney: inr(amount), presentmentMoney: inr(amount) });
const conn = (nodes: unknown[], hasNextPage = false, endCursor: string | null = null) => ({ pageInfo: { hasNextPage, endCursor }, nodes });

/** Mutable stage switches for the scenario's second collection pass. */
export type ScenarioStage = { o2Version: 1 | 2; stockContradiction: boolean };

function line(id: string, variant: string | null, sku: string | null, qty: number, current: number, unit: string, total: string, discounted: string, discount: string | null, tax: string) {
  return {
    id, name: sku ?? "Custom item", title: sku ?? "Gift wrap", variantTitle: null, vendor: "Synthetic", sku, quantity: qty, currentQuantity: current,
    variant: variant ? { id: variant } : null, product: null, lineItemGroup: null,
    originalUnitPriceSet: bag(unit), originalTotalSet: bag(total), discountedTotalSet: bag(discounted),
    discountAllocations: discount ? [{ allocatedAmountSet: bag(discount), discountApplication: { index: 0 } }] : [],
    taxLines: [{ title: "GST", rate: 0.18, priceSet: bag(tax) }],
  };
}

function order(id: string, name: string, at: string, updatedAt: string, f: Record<string, unknown>, lines: unknown[], linesHaveMore = false) {
  return {
    id, name, createdAt: at, updatedAt, processedAt: at, cancelledAt: null, cancelReason: null, edited: false,
    displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED", currencyCode: "INR", presentmentCurrencyCode: "INR",
    sourceName: "web", paymentGatewayNames: ["razorpay"], totalShippingPriceSet: bag("0.00"), totalDiscountsSet: bag("0.00"),
    transactions: [], refunds: [], fulfillments: [],
    lineItems: conn(lines.slice(0, 10), linesHaveMore || lines.length > 10, lines.length > 10 ? "lines-10" : null),
    agreements: conn([]), shippingLines: conn([]), discountApplications: conn([]),
    ...f,
  };
}

const giftLines = Array.from({ length: 11 }, (_, i) => line(gid("LineItem", 70061 + i), null, null, 1, 1, "10.00", "10.00", "10.00", null, "1.53"));

export function shopRows(shop: "A" | "B", stage: ScenarioStage) {
  if (shop === "B") {
    // Same native order GID as shop A's #1001. Distinct account, distinct identity. Invented on purpose.
    return {
      orders: [order(ORDER.O1, "#1001", "2026-11-04T05:00:00Z", "2026-11-04T05:30:00Z", { totalPriceSet: bag("999.00"), currentTotalPriceSet: bag("999.00"), totalTaxSet: bag("152.39") },
        [line(gid("LineItem", 90011), null, "B-ONLY", 1, 1, "999.00", "999.00", "999.00", null, "152.39")])],
      products: [], inventoryItems: [], locations: [{ id: gid("Location", 91), name: "B warehouse", isActive: true, fulfillsOnlineOrders: true, isFulfillmentService: false, fulfillmentService: null }],
    };
  }
  const o2 = stage.o2Version === 1
    ? order(ORDER.O2, "#1002", "2026-11-05T05:00:00Z", "2026-11-05T06:00:00Z", { totalPriceSet: bag("1200.00"), currentTotalPriceSet: bag("1200.00"), totalTaxSet: bag("183.05") },
      [line(gid("LineItem", 70021), VARIANT.V3, "KUR-01", 1, 1, "1200.00", "1200.00", "1200.00", null, "183.05")])
    : order(ORDER.O2, "#1002", "2026-11-05T05:00:00Z", "2026-11-08T09:00:00Z", {
      displayFinancialStatus: "PARTIALLY_REFUNDED", totalPriceSet: bag("1200.00"), currentTotalPriceSet: bag("700.00"), totalTaxSet: bag("183.05"),
      refunds: [{ id: gid("Refund", 8001), createdAt: "2026-11-08T09:00:00Z", totalRefundedSet: bag("500.00") }],
    }, [line(gid("LineItem", 70021), VARIANT.V3, "KUR-01", 1, 1, "1200.00", "1200.00", "1200.00", null, "183.05")]);
  const orders = [
    order(ORDER.O1, "#1001", "2026-11-03T05:00:00Z", "2026-11-03T06:00:00Z", { totalPriceSet: bag("4600.00"), currentTotalPriceSet: bag("4600.00"), totalTaxSet: bag("701.69"), totalDiscountsSet: bag("200.00") },
      [line(gid("LineItem", 70011), VARIANT.V1, "SAR-RED", 2, 2, "2400.00", "4800.00", "4600.00", "200.00", "701.69")]),
    o2,
    order(ORDER.O3, "#1003", "2026-11-10T05:00:00Z", "2026-11-10T05:00:00Z", { displayFinancialStatus: "PENDING", paymentGatewayNames: ["Cash on Delivery (COD)"], totalPriceSet: bag("2400.00"), currentTotalPriceSet: bag("2400.00"), totalTaxSet: bag("366.10") },
      [line(gid("LineItem", 70031), VARIANT.V1, "SAR-RED", 1, 1, "2400.00", "2400.00", "2400.00", null, "366.10")]),
    order(ORDER.O4, "#1004", "2026-11-12T05:00:00Z", "2026-11-13T08:00:00Z", {
      displayFinancialStatus: "REFUNDED", displayFulfillmentStatus: "UNFULFILLED", cancelledAt: "2026-11-13T08:00:00Z", cancelReason: "CUSTOMER",
      totalPriceSet: bag("900.00"), currentTotalPriceSet: bag("0.00"), totalTaxSet: bag("137.29"),
      refunds: [{ id: gid("Refund", 8002), createdAt: "2026-11-13T08:00:00Z", totalRefundedSet: bag("900.00") }],
    }, [line(gid("LineItem", 70041), VARIANT.V4, "SAR-RED", 1, 0, "900.00", "900.00", "900.00", null, "137.29")]),
    order(ORDER.O5, "#1005", "2026-11-15T05:00:00Z", "2026-11-15T05:00:00Z", { displayFinancialStatus: "PENDING", paymentGatewayNames: ["Cash on Delivery (COD)"], totalPriceSet: bag("2400.00"), currentTotalPriceSet: bag("2400.00"), totalTaxSet: bag("366.10") },
      [line(gid("LineItem", 70051), VARIANT.V2, "SAR-BLU", 1, 1, "2400.00", "2400.00", "2400.00", null, "366.10")]),
    order(ORDER.O6, "#1006", "2026-11-18T05:00:00Z", "2026-11-18T05:00:00Z", { totalPriceSet: bag("1310.00"), currentTotalPriceSet: bag("1310.00"), totalTaxSet: bag("199.82") },
      [line(gid("LineItem", 70060), VARIANT.V3, "KUR-01", 1, 1, "1200.00", "1200.00", "1200.00", null, "183.05"), ...giftLines]),
  ];
  const variant = (id: string, title: string, sku: string, price: string, item: string, tracked: boolean) => ({
    id, title, sku, price, compareAtPrice: null, inventoryPolicy: "DENY", selectedOptions: [{ name: "Title", value: title }], inventoryItem: { id: item, tracked },
  });
  const product = (id: string, title: string, variants: unknown[], media: unknown[] = []) => ({
    id, title, handle: title.toLowerCase().replaceAll(" ", "-"), description: "Synthetic", descriptionHtml: "<p>Synthetic</p>", vendor: "Synthetic", productType: "Apparel",
    category: null, tags: [], status: "ACTIVE", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-15T00:00:00Z", options: [],
    variants: conn(variants), collections: conn([]), media: conn(media), metafields: conn([]),
  });
  const level = (id: string, loc: string, updatedAt: string, q: Record<string, number>) => ({
    id, location: { id: loc }, updatedAt, quantities: Object.entries(q).map(([name, quantity]) => ({ name, quantity })),
  });
  const item = (id: string, sku: string, tracked: boolean, levels: unknown[]) => ({
    id, sku, tracked, requiresShipping: true, unitCost: null, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-11-20T10:00:00Z", inventoryLevels: conn(levels),
  });
  return {
    orders,
    products: [
      product(gid("Product", 101), "Silk saree", [variant(VARIANT.V1, "Red", "SAR-RED", "2400.00", ITEM.V1, true), variant(VARIANT.V2, "Blue", "SAR-BLU", "2400.00", ITEM.V2, true)],
        [{ id: gid("MediaImage", 1), alt: "Synthetic", mediaContentType: "IMAGE", status: "READY", preview: null, image: { id: gid("ImageSource", 1), url: "https://cdn.synthetic.test/saree-red.jpg", altText: null, width: 800, height: 1200 }, originalSource: null }]),
      product(gid("Product", 102), "Cotton kurta", [variant(VARIANT.V3, "Default", "KUR-01", "1200.00", ITEM.V3, true)]),
      // Duplicate merchant SKU on a different product. A hint for review, never an identity.
      product(gid("Product", 103), "Dupatta", [variant(VARIANT.V4, "Default", "SAR-RED", "900.00", ITEM.V4, false)]),
    ],
    inventoryItems: [
      item(ITEM.V1, "SAR-RED", true, [
        level(gid("InventoryLevel", 50111), LOC.L1, "2026-11-20T10:00:00Z", { available: stage.stockContradiction ? 9 : 10, on_hand: 12, committed: 2 }),
        level(gid("InventoryLevel", 50112), LOC.L2, "2026-11-20T10:00:00Z", { available: 3, on_hand: 3, committed: 0 }),
      ]),
      item(ITEM.V2, "SAR-BLU", true, [level(gid("InventoryLevel", 50121), LOC.L1, "2026-11-20T10:00:00Z", { available: 0, on_hand: 0, committed: 0 })]),
      item(ITEM.V3, "KUR-01", true, [level(gid("InventoryLevel", 50211), LOC.L1, "2026-11-20T10:00:00Z", { available: 40, on_hand: 40, committed: 0 })]),
      item(ITEM.V4, "SAR-RED", false, []),
    ],
    locations: [
      { id: LOC.L1, name: "Warehouse", isActive: true, fulfillsOnlineOrders: true, isFulfillmentService: false, fulfillmentService: null },
      { id: LOC.L2, name: "Store", isActive: true, fulfillsOnlineOrders: false, isFulfillmentService: false, fulfillmentService: null },
    ],
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({ status, headers, bytes: textBytes(canonicalJson(body)) });

export function shopifyTransport(stage: ScenarioStage, log: string[] = []): Transport {
  return async (req) => {
    const url = new URL(req.url);
    const shop = url.hostname === SHOP_A.host ? "A" : url.hostname === SHOP_B.host ? "B" : null;
    if (!shop || req.method !== "POST") throw new Error("synthetic Shopify transport refuses this request");
    const body = JSON.parse(req.body ?? "{}");
    const op: string = body.operationName;
    log.push(`${shop}:${op}`);
    const headers = { "x-shopify-api-version": SHOPIFY_VERSION };
    const meta = shop === "A" ? SHOP_A : SHOP_B;
    if (op === "ShopIdentity") {
      return json({ data: { shop: { id: meta.id, name: meta.name, myshopifyDomain: meta.host },
        currentAppInstallation: { accessScopes: ["read_orders", "read_products", "read_inventory", "read_locations"].map((handle) => ({ handle })) } } }, 200, headers);
    }
    const rows = shopRows(shop, stage);
    const roots: Record<string, [string, unknown[]]> = {
      Shopify_orders: ["orders", rows.orders], Shopify_products: ["products", rows.products],
      Shopify_inventory: ["inventoryItems", rows.inventoryItems], Shopify_locations: ["locations", rows.locations],
    };
    if (op === "Shopify_orders_lineItems") {
      // Second page of an order's line items, served through the adapter's nested-connection query.
      const order = rows.orders.find((o) => o.id === body.variables.id)!;
      const all = order.id === ORDER.O6 ? [line(gid("LineItem", 70060), VARIANT.V3, "KUR-01", 1, 1, "1200.00", "1200.00", "1200.00", null, "183.05"), ...giftLines] : [];
      return json({ data: { node: { id: order.id, lineItems: conn(all.slice(10), false, null) } } }, 200, headers);
    }
    const root = roots[op];
    if (!root) throw new Error(`synthetic Shopify transport has no ${op}`);
    const offset = body.variables.after ? Number(String(body.variables.after).replace("c-", "")) : 0;
    const first = body.variables.first as number;
    const page = root[1].slice(offset, offset + first);
    const end = offset + page.length;
    return json({ data: { [root[0]]: conn(page, end < root[1].length, end < root[1].length ? `c-${end}` : null) } }, 200, headers);
  };
}

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

export const razorpayRows = {
  payments: [
    { id: "pay_A1", entity: "payment", amount: 300000, currency: "INR", status: "captured", order_id: "order_RA1", invoice_id: null, method: "upi", amount_refunded: 0, refund_status: null, captured: true, fee: 7080, tax: 1080, error_code: null, error_source: null, error_step: null, error_reason: null, created_at: at("2026-11-03T05:01:00Z"), notes: { shopify_order_id: ORDER.O1 } },
    { id: "pay_A2", entity: "payment", amount: 160000, currency: "INR", status: "captured", order_id: "order_RA1", invoice_id: null, method: "card", amount_refunded: 0, refund_status: null, captured: true, fee: 3776, tax: 576, error_code: null, error_source: null, error_step: null, error_reason: null, created_at: at("2026-11-03T05:02:00Z"), notes: { shopify_order_id: ORDER.O1 } },
    { id: "pay_B1", entity: "payment", amount: 120000, currency: "INR", status: "captured", order_id: "order_RB1", invoice_id: null, method: "upi", amount_refunded: 50000, refund_status: "partial", captured: true, fee: 2832, tax: 432, error_code: null, error_source: null, error_step: null, error_reason: null, created_at: at("2026-11-05T05:01:00Z"), notes: { shopify_order_id: ORDER.O2 } },
    { id: "pay_C1", entity: "payment", amount: 240000, currency: "INR", status: "failed", order_id: "order_RC1", invoice_id: null, method: "card", amount_refunded: 0, refund_status: null, captured: false, fee: null, tax: null, error_code: "BAD_REQUEST_ERROR", error_source: "bank", error_step: "payment_authorization", error_reason: "payment_failed", created_at: at("2026-11-10T05:01:00Z"), notes: { shopify_order_id: ORDER.O3 } },
    { id: "pay_D1", entity: "payment", amount: 90000, currency: "INR", status: "refunded", order_id: "order_RD1", invoice_id: null, method: "upi", amount_refunded: 90000, refund_status: "full", captured: true, fee: 2124, tax: 324, error_code: null, error_source: null, error_step: null, error_reason: null, created_at: at("2026-11-12T05:01:00Z"), notes: { shopify_order_id: ORDER.O4 } },
    { id: "pay_E1", entity: "payment", amount: 50000, currency: "INR", status: "captured", order_id: null, invoice_id: null, method: "upi", amount_refunded: 0, refund_status: null, captured: true, fee: 1180, tax: 180, error_code: null, error_source: null, error_step: null, error_reason: null, created_at: at("2026-11-16T05:01:00Z") },
    { id: "pay_G1", entity: "payment", amount: 99900, currency: "INR", status: "authorized", order_id: null, invoice_id: null, method: "card", amount_refunded: 0, refund_status: null, captured: false, fee: null, tax: null, error_code: null, error_source: null, error_step: null, error_reason: null, created_at: at("2026-11-04T05:01:00Z"), notes: { shopify_order_id: ORDER.O1 } },
  ],
  refunds: [
    { id: "rfnd_B1", entity: "refund", amount: 50000, currency: "INR", payment_id: "pay_B1", receipt: null, created_at: at("2026-11-08T09:05:00Z"), status: "processed", batch_id: null, speed_requested: "normal", speed_processed: "normal" },
    { id: "rfnd_D1", entity: "refund", amount: 90000, currency: "INR", payment_id: "pay_D1", receipt: null, created_at: at("2026-11-13T08:05:00Z"), status: "processed", batch_id: null, speed_requested: "normal", speed_processed: "normal" },
  ],
  settlements: [
    { id: "setl_1", entity: "settlement", amount: 516312, currency: "INR", status: "processed", fees: 13688, tax: 2088, utr: "SYNUTR0001", created_at: at("2026-11-10T12:00:00Z") },
    { id: "setl_2", entity: "settlement", amount: 48000, currency: "INR", status: "processed", fees: 1180, tax: 180, utr: "SYNUTR0002", created_at: at("2026-11-20T12:00:00Z") },
  ],
  recon: {
    "2026-11-10": [
      ["setl_1", "payment", "pay_A1", 300000, 0, 300000, 7080, 1080],
      ["setl_1", "payment", "pay_A2", 160000, 0, 160000, 3776, 576],
      ["setl_1", "payment", "pay_B1", 120000, 0, 120000, 2832, 432],
      ["setl_1", "refund", "rfnd_B1", 50000, 50000, 0, 0, 0],
    ],
    "2026-11-20": [["setl_2", "payment", "pay_E1", 50000, 0, 50000, 1180, 180]],
  } as Record<string, Array<[string, string, string, number, number, number, number, number]>>,
};

export function razorpayTransport(log: string[] = []): Transport {
  return async (req) => {
    const url = new URL(req.url);
    if (url.hostname !== "api.razorpay.com" || req.method !== "GET") throw new Error("synthetic Razorpay transport refuses this request");
    log.push(url.pathname);
    const count = Number(url.searchParams.get("count")), skip = Number(url.searchParams.get("skip"));
    const window = (rows: Array<{ created_at: number }>) => {
      const from = Number(url.searchParams.get("from") ?? 0), to = Number(url.searchParams.get("to") ?? Number.MAX_SAFE_INTEGER);
      return rows.filter((r) => r.created_at >= from && r.created_at <= to);
    };
    let items: unknown[];
    if (url.pathname === "/v1/payments") items = window(razorpayRows.payments);
    else if (url.pathname === "/v1/refunds") items = window(razorpayRows.refunds);
    else if (url.pathname === "/v1/settlements") items = window(razorpayRows.settlements);
    else if (url.pathname === "/v1/settlements/recon/combined") {
      const day = `${url.searchParams.get("year")}-${url.searchParams.get("month")}-${url.searchParams.get("day")}`;
      items = (razorpayRows.recon[day] ?? []).map(([settlement, type, entity, amount, debit, credit, fee, tax]) => ({
        entity_id: entity, type, amount, currency: "INR", debit, credit, fee, tax, on_hold: false, settled: true,
        created_at: at(`${day}T06:00:00Z`), settled_at: at(`${day}T12:00:00Z`), posted_at: null, credit_type: "default",
        settlement_id: settlement, settlement_utr: `SYNUTR-${settlement}`, order_id: null, order_receipt: null, invoice_id: null,
        payment_id: type === "payment" ? entity : "pay_B1", refund_id: type === "refund" ? entity : null, dispute_id: null, method: "upi",
      }));
    } else throw new Error(`synthetic Razorpay transport has no ${url.pathname}`);
    return json({ entity: "collection", count: Math.min(count, items.length - skip), items: items.slice(skip, skip + count) });
  };
}

export function shiprocketRows(account: "A" | "B") {
  const company_id = account === "A" ? SHIPROCKET_A : SHIPROCKET_B;
  if (account === "B") {
    // Shiprocket order 5001 again, in a different company: a different identity.
    const shipment = { id: "7101", company_id, order_id: "5001", awb: "SYNAWB7101", courier: "DTDC", courier_id: 6, status: "DELIVERED", payment_method: "Prepaid", channel_order_id: "SYN-B-ORDER-1", freight_charges: "70.00", products: [{ sku: "B-ONLY", quantity: 1 }] };
    return { orders: [{ id: "5001", company_id, channel_order_id: "SYN-B-ORDER-1", payment_method: "Prepaid", total: "999.00", sub_total: "999.00", status: "DELIVERED", shipments: [shipment] }], shipments: [shipment], tracking: {} as Record<string, unknown> };
  }
  const s = (id: string, order: string, courier: string, status: string, pay: string, channelOrder: string, extra: Record<string, unknown> = {}) =>
    ({ id, company_id, order_id: order, awb: `SYNAWB${id}`, courier, courier_id: courier === "Blue Dart" ? 1 : 10, status, payment_method: pay, channel_order_id: channelOrder, products: [{ sku: "SYN", quantity: 1 }], ...extra });
  const shipments = [
    s("6001", "5001", "Delhivery Surface", "DELIVERED", "Prepaid", ORDER.O1, { freight_charges: "80.00", delivered_date: "2026-11-06 14:00:00" }),
    s("6002", "5001", "Blue Dart", "DELIVERED", "Prepaid", ORDER.O1, { freight_charges: "95.00", delivered_date: "2026-11-07 11:00:00" }),
    s("6003", "5002", "Delhivery Surface", "IN TRANSIT", "Prepaid", ORDER.O2, { freight_charges: "80.00" }),
    s("6004", "5003", "Blue Dart", "DELIVERED", "COD", ORDER.O3, { cod_amount: "2400.00", cod_charges: "40.00", delivered_date: "2026-11-13 16:00:00" }),
    s("6005", "5004", "Delhivery Surface", "CANCELED", "Prepaid", ORDER.O4),
    s("6006", "5005", "Delhivery Surface", "RTO DELIVERED", "COD", ORDER.O5, { is_rto: true, cod_amount: "2400.00", freight_charges: "80.00", rto_charges: "60.00" }),
  ];
  const orders = [
    { id: "5001", company_id, channel_order_id: ORDER.O1, payment_method: "Prepaid", total: "4600.00", sub_total: "4600.00", status: "DELIVERED", shipments: shipments.slice(0, 2) },
    { id: "5002", company_id, channel_order_id: ORDER.O2, payment_method: "Prepaid", total: "1200.00", sub_total: "1200.00", status: "IN TRANSIT", shipments: [shipments[2]] },
    { id: "5003", company_id, channel_order_id: ORDER.O3, payment_method: "COD", total: "2400.00", sub_total: "2400.00", status: "DELIVERED", shipments: [shipments[3]] },
    { id: "5004", company_id, channel_order_id: ORDER.O4, payment_method: "Prepaid", total: "900.00", sub_total: "900.00", status: "CANCELED", shipments: [shipments[4]] },
    { id: "5005", company_id, channel_order_id: ORDER.O5, payment_method: "COD", total: "2400.00", sub_total: "2400.00", status: "RTO DELIVERED", shipments: [shipments[5]] },
  ];
  const scans = (id: string, list: Array<[string, string, string]>) => ({ tracking_data: { track_status: 1, shipment_status: 7, shipment_track: [{ id, shipment_id: id, awb_code: `SYNAWB${id}`, current_status: list.at(-1)![1] }],
    shipment_track_activities: list.map(([date, status, activity]) => ({ date, status, activity, location: "Synthetic hub", "sr-status": status })) } });
  const tracking: Record<string, unknown> = {
    "6001": scans("6001", [["2026-11-04 10:00:00", "PICKED UP", "Picked up"], ["2026-11-06 14:00:00", "DELIVERED", "Delivered"]]),
    "6002": scans("6002", [["2026-11-05 10:00:00", "PICKED UP", "Picked up"], ["2026-11-07 11:00:00", "DELIVERED", "Delivered"]]),
    "6003": scans("6003", [["2026-11-06 10:00:00", "PICKED UP", "Picked up"], ["2026-11-07 10:00:00", "IN TRANSIT", "In transit"]]),
    "6004": scans("6004", [["2026-11-11 10:00:00", "PICKED UP", "Picked up"], ["2026-11-12 18:00:00", "UNDELIVERED", "Customer unavailable (courier claim)"], ["2026-11-13 16:00:00", "DELIVERED", "Delivered"]]),
    "6005": { tracking_data: { track_status: 0, error: "Tracking not available" } },
    "6006": scans("6006", [["2026-11-16 10:00:00", "PICKED UP", "Picked up"], ["2026-11-17 18:00:00", "UNDELIVERED", "Customer refused (courier claim)"], ["2026-11-18 09:00:00", "RTO INITIATED", "Return initiated"], ["2026-11-21 12:00:00", "RTO DELIVERED", "Returned to origin"]]),
  };
  return { orders, shipments, tracking };
}

export function shiprocketTransport(log: string[] = []): Transport {
  return async (req) => {
    const url = new URL(req.url);
    if (url.hostname !== "shiprocket.synthetic.test" || req.method !== "GET") throw new Error("synthetic Shiprocket transport refuses this request");
    const token = req.headers?.authorization?.replace(/^Bearer /, "") ?? "";
    const rows = shiprocketRows(token.endsWith("B") ? "B" : "A");
    const path = url.pathname.replace(/^\/v1\/external/, "");
    log.push(path);
    const track = /^\/courier\/track\/shipment\/(\d+)$/.exec(path);
    if (track) return rows.tracking[track[1]] ? json(rows.tracking[track[1]]) : json({ message: "Not found" }, 404);
    const list = path === "/orders" ? rows.orders : path === "/shipments" ? rows.shipments : null;
    if (!list) throw new Error(`synthetic Shiprocket transport has no ${path}`);
    const page = Number(url.searchParams.get("page") ?? "1"), size = Number(url.searchParams.get("per_page") ?? "15");
    const data = list.slice((page - 1) * size, page * size);
    return json({ data, meta: { pagination: { total: list.length, count: data.length, per_page: size, current_page: page, total_pages: Math.max(1, Math.ceil(list.length / size)) } } });
  };
}

/** Reviewer decisions for the scenario. Labelled synthetic; a person makes these in production. */
export const SYNTHETIC_HUMAN_DECISIONS = [
  { relation: "pays_for" as const, from: { provider: "razorpay", account: RAZORPAY_ACCOUNT, objectType: "payment", id: "pay_A1" }, to: { provider: "shopify", account: SHOP_A.id, objectType: "order", id: ORDER.O1 } },
  { relation: "pays_for" as const, from: { provider: "razorpay", account: RAZORPAY_ACCOUNT, objectType: "payment", id: "pay_A2" }, to: { provider: "shopify", account: SHOP_A.id, objectType: "order", id: ORDER.O1 } },
  { relation: "pays_for" as const, from: { provider: "razorpay", account: RAZORPAY_ACCOUNT, objectType: "payment", id: "pay_B1" }, to: { provider: "shopify", account: SHOP_A.id, objectType: "order", id: ORDER.O2 } },
  { relation: "pays_for" as const, from: { provider: "razorpay", account: RAZORPAY_ACCOUNT, objectType: "payment", id: "pay_D1" }, to: { provider: "shopify", account: SHOP_A.id, objectType: "order", id: ORDER.O4 } },
  ...[["6001", ORDER.O1], ["6002", ORDER.O1], ["6003", ORDER.O2], ["6004", ORDER.O3], ["6005", ORDER.O4], ["6006", ORDER.O5]].map(([shipment, order]) => ({
    relation: "fulfils" as const, from: { provider: "shiprocket", account: SHIPROCKET_A, objectType: "shipment", id: shipment }, to: { provider: "shopify", account: SHOP_A.id, objectType: "order", id: order },
  })),
].map((d) => ({ ...d, actorId: "synthetic-reviewer", at: "2026-11-25T00:00:00Z" }));
