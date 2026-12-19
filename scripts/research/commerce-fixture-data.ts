import { RawNumber } from "../../lib/research/json";

export const gid = (type: string, id: string | number) => "gid://shopify/" + type + "/" + id;
export const shopAccount = gid("Shop", 110);
export const orderId = gid("Order", "90071992547409931337");
export const feeInvoiceId = "fixture_fee_nov";
export const feeInvoiceExport = "id,period,currency,fee,tax,total,settlement_id\nfixture_fee_nov,2026-11,INR,1598,288,1886,setl_batch\n";
export const cod = gid("Order", 102);
export const ambiguous = gid("Order", 103);
const customer = gid("Customer", 87);
const time = Math.floor(Date.now() / 86_400_000) * 86_400 - 86_400;
const originalAt = new Date(time * 1000).toISOString();
const changedAt = new Date((time + 21_600) * 1000).toISOString();
const money = (amount: string) => ({ amount, currencyCode: "INR" });
const bag = (amount: string) => ({ shopMoney: money(amount), presentmentMoney: money(amount) });
export function list(nodes: unknown[], first: number, after: string | null = null) {
  const offset = after ? Number(after.replace("cursor-", "")) : 0;
  const end = Math.min(offset + first, nodes.length);
  return { nodes: nodes.slice(offset, end), pageInfo: { hasNextPage: end < nodes.length, endCursor: end > offset ? "cursor-" + end : null } };
}
const child = (nodes: unknown[]) => list(nodes, 10);
const item = gid("InventoryItem", 21);
const loc1 = gid("Location", 1);
const loc2 = gid("Location", 2);
const image = { id: gid("Image", 71), url: "https://images.fixture.test/kurta.jpg" };
const variant = { id: gid("ProductVariant", 11), sku: "KURTA-01", price: "799.50",
  inventoryPolicy: "DENY", inventoryItem: { id: item, tracked: true }, image };
const product = { id: gid("Product", 7), title: "Cotton Studio kurta", description: "Merchant claim: handwoven cotton", updatedAt: originalAt,
  vendor: "Cotton Studio", variants: child([variant]), collections: child([{ id: gid("Collection", 1), title: "Kurtas" }]),
  media: child([{ id: gid("MediaImage", 1), mediaContentType: "IMAGE", image }]),
  metafields: child([{ id: gid("Metafield", 1), namespace: "textile", key: "material", type: "single_line_text_field", value: "cotton" }]) };
export const lines = Array.from({ length: 12 }, (_, i) => ({
  id: gid("LineItem", i + 1), title: i ? "Trim" : "Historic cotton kurta", sku: i ? "TRIM-01" : "OLD-KURTA",
  quantity: i ? 1 : 3, currentQuantity: i ? 1 : 2, variant: { id: variant.id },
  originalUnitPriceSet: bag(i ? "1.00" : "290.00"),
  discountAllocations: i ? [] : [{ allocatedAmountSet: bag("20.00"), discountApplication: { index: 0 } }],
}));
const fulfill1 = { id: gid("Fulfillment", 45), status: "SUCCESS", deliveredAt: changedAt,
  trackingInfo: [{ company: "Synthetic carrier", number: "TRACK-001" }] };
const fulfill2 = { id: gid("Fulfillment", 46), status: "SUCCESS", deliveredAt: null,
  trackingInfo: [{ company: "Synthetic carrier", number: "TRACK-002" }] };
const fulfilledLine = { id: gid("FulfillmentLineItem", 1), lineItem: { id: lines[0].id }, quantity: 1 };
const refund = { id: gid("Refund", 60), createdAt: changedAt, totalRefundedSet: bag("50.00") };
const order = (id: string, fields: Record<string, unknown>) => ({
  id, createdAt: originalAt, updatedAt: originalAt, lineItems: child([]), shippingLines: child([]), discountApplications: child([]), agreements: child([]),
  fulfillments: [], transactions: [], refunds: [], ...fields,
});
const mainOrder = order(orderId, {
  name: "#SYN-101", customer: { id: customer }, edited: false, displayFulfillmentStatus: "PARTIALLY_FULFILLED",
  paymentGatewayNames: ["Razorpay"], totalPriceSet: bag("950.00"), currentTotalPriceSet: bag("799.50"),
  lineItems: child(lines), shippingLines: child([{ id: gid("ShippingLine", 31), title: "Ground", originalPriceSet: bag("40.00"),
    discountedPriceSet: bag("30.00"), discountAllocations: [{ allocatedAmountSet: bag("10.00"), discountApplication: { index: 1 } }] }]),
  discountApplications: child([{ index: 0, code: "STUDIO" }, { index: 1, code: "SHIP" }]),
  fulfillments: [fulfill1, fulfill2],
  transactions: [
    { id: gid("OrderTransaction", 200), paymentId: "pay_first", kind: "AUTHORIZATION", status: "SUCCESS", gateway: "razorpay", amountSet: bag("650.00"), processedAt: originalAt },
    { id: gid("OrderTransaction", 201), paymentId: "pay_first", kind: "CAPTURE", parentTransaction: { id: gid("OrderTransaction", 200) }, status: "SUCCESS", gateway: "razorpay", amountSet: bag("500.00"), processedAt: originalAt },
    { id: gid("OrderTransaction", 202), paymentId: "pay_second", kind: "SALE", status: "SUCCESS", gateway: "razorpay", amountSet: bag("299.50"), processedAt: originalAt },
  ],
  refunds: [refund],
});

const unifiedOrderId = gid("Order", 7001);
const unifiedOrderName = "#1001";
const unifiedPaymentId = "pay_SYNab12cd34ef56";
const unifiedAmount = "4800.00";
const unifiedAmountMinor = 480000;
const unifiedProductId = gid("Product", 7001);
const unifiedVariant = {
  id: gid("ProductVariant", 7001), sku: "SAR-RED-01", price: "2400.00", updatedAt: originalAt,
  inventoryPolicy: "DENY", inventoryItem: { id: gid("InventoryItem", 7001), tracked: false },
};
const unifiedLine = { id: gid("LineItem", 7001), title: "Banarasi Silk Saree Red", sku: unifiedVariant.sku,
  quantity: 2, currentQuantity: 2, variant: { id: unifiedVariant.id }, originalUnitPriceSet: bag(unifiedVariant.price), discountAllocations: [] };
const unifiedFulfillment = { id: gid("Fulfillment", 7001), status: "SUCCESS", deliveredAt: changedAt,
  trackingInfo: [{ company: "Delhivery", number: "1234567890123" }] };
const unifiedShopRows: Record<string, unknown[]> = {
  products: [{ id: unifiedProductId, title: unifiedLine.title, updatedAt: originalAt,
    variants: child([unifiedVariant]), collections: child([]), media: child([]), metafields: child([]) }],
  variants: [{ ...unifiedVariant, product: { id: unifiedProductId }, barcodes: child([]), media: child([]),
    productVariantComponents: child([]), metafields: child([]) }],
  inventory: [{ ...unifiedVariant.inventoryItem, updatedAt: originalAt, inventoryLevels: child([]) }],
  orders: [order(unifiedOrderId, {
    name: unifiedOrderName, displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED", paymentGatewayNames: ["Razorpay"],
    updatedAt: changedAt, totalPriceSet: bag(unifiedAmount), currentTotalPriceSet: bag(unifiedAmount),
    lineItems: child([unifiedLine]), fulfillments: [unifiedFulfillment],
    transactions: [{ id: gid("OrderTransaction", 7001), paymentId: unifiedPaymentId, kind: "SALE", status: "SUCCESS", gateway: "razorpay",
      amountSet: bag(unifiedAmount), processedAt: originalAt }],
  })],
  order_fulfillments: [{ id: unifiedOrderId, updatedAt: changedAt, fulfillments: [{ ...unifiedFulfillment,
    location: { id: loc1 }, events: child([]),
    fulfillmentLineItems: child([{ id: gid("FulfillmentLineItem", 7001), quantity: 2, lineItem: { id: unifiedLine.id } }]),
  }] }],
};

export const rootNames: Record<string, string> = {
  shop: "shop", locations: "locations", publications: "publications", markets: "markets", products: "products",
  variants: "productVariants", collections: "collections", metaobjects: "metaobjects", inventory: "inventoryItems",
  transfers: "inventoryTransfers", orders: "orders", order_journeys: "orders", order_returns: "orders", order_fulfillments: "orders",
  drafts: "draftOrders", customers: "customers", abandoned_checkouts: "abandonedCheckouts", fulfillment_orders: "fulfillmentOrders", discounts: "discountNodes",
};
export const fulfillmentEvents = Array.from({ length: 12 }, (_, index) => ({
  id: gid("FulfillmentEvent", index + 1), status: index ? "IN_TRANSIT" : "DELIVERED", happenedAt: changedAt,
}));
export function shopRows(key: string, edited: boolean, unified: boolean): unknown[] {
  const data: Record<string, unknown[]> = {
    locations: [{ id: loc1, name: "Warehouse" }, { id: loc2, name: "Shop counter" }],
    publications: [{ id: gid("Publication", 1), channels: child([{ id: gid("Channel", 1), name: "POS", handle: "pos" }]) }],
    markets: [{ id: gid("Market", 1), name: "Domestic", conditions: { regionsCondition: { regions: child([{ id: gid("MarketRegionCountry", 1), name: "India", code: "IN" }]) } } }],
    products: [product, { ...product, id: gid("Product", 8), title: "Silk Room kurta", vendor: "Silk Room", variants: child([]) }],
    variants: [{ ...variant, updatedAt: originalAt, barcodes: child([{ type: "GTIN", value: "8901234567890" }]), media: product.media, product: { id: product.id }, productVariantComponents: child([]), metafields: child([]) },
      { ...variant, id: gid("ProductVariant", 12), barcodes: child([]), media: child([]), updatedAt: originalAt, sku: null, product: { id: gid("Product", 8) },
        productVariantComponents: child([{ id: gid("ProductVariantComponent", 1), quantity: 2, productVariant: { id: variant.id } }]), metafields: child([]) }],
    collections: [{ id: gid("Collection", 1), title: "Kurtas" }],
    metaobjects: [{ id: gid("Metaobject", 1), type: "textile_spec", handle: "cotton", fields: [{ key: "material", type: "single_line_text_field", value: "cotton" }] }],
    inventory: [{ id: item, tracked: true, updatedAt: originalAt, unitCost: money("125.00"), inventoryLevels: child([
      { id: gid("InventoryLevel", 1), location: { id: loc1 }, quantities: [{ name: "on_hand", quantity: 12 }, { name: "available", quantity: 7 }, { name: "committed", quantity: 3 }, { name: "reserved", quantity: 2 }] },
      { id: gid("InventoryLevel", 2), location: { id: loc2 }, quantities: [{ name: "on_hand", quantity: 4 }, { name: "available", quantity: 4 }, { name: "incoming", quantity: 6 }] },
    ]) }, { id: gid("InventoryItem", 22), tracked: false, updatedAt: originalAt, inventoryLevels: child([]) }],
    transfers: [{ id: gid("InventoryTransfer", 1), status: "IN_PROGRESS", totalQuantity: 6, receivedQuantity: 0, lineItems: child([{ id: gid("InventoryTransferLineItem", 1), inventoryItem: { id: item }, totalQuantity: 6 }]) }],
    orders: [edited ? { ...mainOrder, edited: true, updatedAt: changedAt, currentTotalPriceSet: bag("769.50") } : mainOrder,
      order(cod, { name: "#SYN-COD", customer: { id: customer }, paymentGatewayNames: ["Cash on Delivery (COD)"], displayFinancialStatus: "PENDING" }),
      order(ambiguous, { name: "#SYN-AMB", paymentGatewayNames: ["Razorpay"], totalPriceSet: bag("5.00") }),
      order(gid("Order", 104), { name: "#SYN-CANCEL", cancelledAt: changedAt, cancelReason: "CUSTOMER" })],
    order_journeys: [{ id: orderId, updatedAt: changedAt, customerJourneySummary: { ready: true, customerOrderIndex: 2, daysToConversion: 2,
      firstVisit: { occurredAt: originalAt, source: "instagram", landingPage: "https://shop.fixture.test/products/kurta", referrerUrl: "https://instagram.example.test/", utmParameters: { source: "instagram", medium: "paid", campaign: "kurta-launch" } },
      lastVisit: { occurredAt: changedAt, source: "direct", utmParameters: null } } },
      { id: cod, customerJourneySummary: { ready: false, firstVisit: null, lastVisit: null } }],
    order_returns: [{ id: orderId, updatedAt: changedAt,
      returns: child([{ id: gid("Return", 51), status: "OPEN", totalQuantity: 2,
        returnLineItems: child([{ id: gid("ReturnLineItem", 1), quantity: 2, fulfillmentLineItem: fulfilledLine }]), refunds: child([{ id: refund.id }]),
        exchangeLineItems: child([{ id: gid("ExchangeLineItem", 1), quantity: 1, processedQuantity: 0, variantId: variant.id, lineItems: [] }]),
        reverseFulfillmentOrders: child([{ id: gid("ReverseFulfillmentOrder", 1), status: "OPEN" }]) }]),
      refunds: [{ ...refund, refundLineItems: child([{ id: gid("RefundLineItem", 1), quantity: 1, restocked: false, restockType: "NO_RESTOCK", lineItem: { id: lines[0].id } }]) }] }],
    order_fulfillments: [{ id: orderId, updatedAt: changedAt, fulfillments: [{ ...fulfill1, location: { id: loc1 },
      events: child(fulfillmentEvents), fulfillmentLineItems: child([fulfilledLine]) },
      { ...fulfill2, location: { id: loc2 }, fulfillmentLineItems: child([]), events: child([]) }] }],
    drafts: [{ id: gid("DraftOrder", 1), status: "OPEN", lineItems: child([]) }],
    customers: [{ id: customer, numberOfOrders: "2", amountSpent: money("799.50"), tags: ["repeat-research"] }],
    abandoned_checkouts: [
      { id: gid("AbandonedCheckout", 1), customer: { id: customer }, completedAt: changedAt, lineItems: child([{ id: gid("AbandonedCheckoutLineItem", 1), quantity: 1, sku: variant.sku }]) },
      { id: gid("AbandonedCheckout", 2), customer: { id: customer }, completedAt: null, lineItems: child([]) },
    ],
    fulfillment_orders: [{ id: gid("FulfillmentOrder", 1), orderId, status: "IN_PROGRESS", assignedLocation: { location: { id: loc1 } },
      lineItems: child([{ id: gid("FulfillmentOrderLineItem", 1), totalQuantity: 3, remainingQuantity: 2, lineItem: { id: lines[0].id } }]) }],
    discounts: [
      { id: gid("DiscountCodeNode", 1), discount: { __typename: "DiscountCodeBasic", title: "Studio", status: "ACTIVE", codes: child([{ id: gid("DiscountRedeemCode", 1), code: "STUDIO" }]) } },
      { id: gid("DiscountAutomaticNode", 2), discount: { __typename: "DiscountAutomaticBasic", title: "Automatic launch", status: "ACTIVE" } },
    ],
  };
  const rows = data[key] ?? [];
  return unified ? rows.concat(unifiedShopRows[key] ?? []) : rows;
}

export const settlementDay = new Date(time * 1000).toISOString().slice(0, 10);
const rzpOrder = "order_primary";
const settlement = "setl_batch";
const pay = (id: string, amount: number, extra: Record<string, unknown>) => ({ id, entity: "payment", currency: "INR", amount, created_at: time, ...extra });
const payments = [
  pay("pay_fail_a", 95000, { status: "failed", captured: false, order_id: rzpOrder, error_code: "BAD_REQUEST_ERROR", method: "upi" }),
  pay("pay_fail_b", 95000, { status: "failed", captured: false, order_id: rzpOrder, method: "card" }),
  pay("pay_first", 50000, { status: "captured", captured: true, order_id: rzpOrder, method: "upi", amount_refunded: 5000, fee: 1180, tax: 180,
    card: { number: "4111111111111111", cvv: "999" }, vpa: "omit@example.test", notes: { shopify_order_id: orderId, arbitrary: "omit" } }),
  pay("pay_second", 29950, { status: "captured", captured: true, order_id: rzpOrder, method: "card", fee: 706, tax: 108 }),
  pay("pay_direct", 25000, { status: "captured", captured: true, invoice_id: "inv_offline", method: "upi" }),
  pay("pay_amb_a", 500, { status: "authorized", captured: false, order_id: "order_amb_a" }),
  pay("pay_amb_b", 500, { status: "authorized", captured: false, order_id: "order_amb_b" }),
  pay("pay_yen", 1250, { currency: "JPY", status: "captured", captured: true }),
  pay("pay_dinar", 12340, { currency: "KWD", status: "captured", captured: true }),
];
const entry = (type: string, entity_id: string, credit: number, debit: number, fee = 0, tax = 0) => ({
  type, entity_id, currency: "INR", amount: credit || debit, credit: type === "payment" ? credit - fee : credit, debit, fee, tax,
  settlement_id: settlement, settlement_utr: "SYNTHUTR001", created_at: time, settled: true,
});
export const razorRows: Record<string, Record<string, unknown>[]> = {
  "/v1/orders": [
    { id: rzpOrder, receipt: "#SYN-101", amount: 95000, amount_paid: 79950, amount_due: 15050, currency: "INR", attempts: 4, created_at: time, status: "attempted" },
    { id: "order_amb_a", receipt: "#SYN-AMB", amount: 500, currency: "INR", created_at: time },
    { id: "order_amb_b", receipt: "#SYN-AMB", amount: 500, currency: "INR", created_at: time },
    { id: new RawNumber("90071992547409931337"), currency: "INR", amount: 99, created_at: time },
  ],
  "/v1/payments": payments,
  "/v1/refunds": [
    { id: "rfnd_partial_a", payment_id: "pay_first", amount: 3000, currency: "INR", status: "processed", created_at: time },
    { id: "rfnd_partial_b", payment_id: "pay_first", amount: 2000, currency: "INR", status: "processed", created_at: time },
    { id: "rfnd_pending", payment_id: "pay_second", amount: 100, currency: "INR", status: "pending", created_at: time },
    { id: "rfnd_failed", payment_id: "pay_second", amount: 50, currency: "INR", status: "failed", created_at: time },
  ],
  "/v1/disputes": [{ id: "disp_hold", payment_id: "pay_second", amount: 500, amount_deducted: 0, status: "open", phase: "chargeback", currency: "INR", created_at: time }],
  "/v1/settlements": [{ id: settlement, amount: 73164, currency: "INR", status: "processed", fees: 1886, tax: 288, utr: "SYNTHUTR001", created_at: time }],
  "/v1/settlements/recon/combined": [
    entry("payment", "pay_first", 50000, 0, 1180, 180), entry("payment", "pay_second", 29950, 0, 706, 108),
    entry("refund", "rfnd_partial_a", 0, 3000), entry("refund", "rfnd_partial_b", 0, 2000), entry("adjustment", "adj_fee_reversal", 100, 0),
  ],
  "/v1/payment_links": [{ id: "plink_counter", reference_id: "SYNTH-COUNTER-3", amount: 29950, amount_paid: 29950, currency: "INR", status: "paid", payments: [{ payment_id: "pay_second", plink_id: "plink_counter", amount: 29950, status: "captured" }] }],
  "/v1/payments/qr_codes": [{ id: "qr_counter", type: "upi_qr", usage: "multiple_use", status: "active", payments_amount_received: 25000, payments_count_received: 1, created_at: time }],
  "/v1/payments/qr_codes/qr_counter/payments": payments.filter((row) => row.id === "pay_direct"),
  "/v1/invoices": [{ id: "inv_offline", payment_id: "pay_direct", status: "paid", amount: 25000, currency: "INR" }],
  "/v1/subscriptions": [{ id: "sub_membership", plan_id: "plan_monthly", status: "active", paid_count: 2, created_at: time }],
};

const unifiedRazorOrder = "order_SYNab12cd34ef56";
const unifiedReceipt = "SHOPIFY " + unifiedOrderName;
const unifiedOrderNote = { shopify_order_id: unifiedOrderId };
const unifiedRazorOrderFields = { entity: "order", amount: unifiedAmountMinor, currency: "INR", created_at: time };
const unifiedRefund = { id: "rfnd_SYNab12cd34ef56", entity: "refund", payment_id: unifiedPaymentId,
  amount: 5000, currency: "INR", status: "processed", created_at: time + 21_600 };
const unifiedRazorBase: Record<string, Record<string, unknown>[]> = {
  "/v1/orders": [
    { ...unifiedRazorOrderFields, id: unifiedRazorOrder, receipt: unifiedReceipt, status: "paid",
      amount_paid: unifiedAmountMinor, amount_due: 0, attempts: 1, notes: unifiedOrderNote },
    // Distinct provider receipts with the same merchant GID hint and amount.
    { ...unifiedRazorOrderFields, id: "order_SYNduplicate01", receipt: unifiedReceipt + " RETRY", status: "created",
      amount_paid: 0, amount_due: unifiedAmountMinor, attempts: 0, notes: unifiedOrderNote },
  ],
  "/v1/payments": [
    pay(unifiedPaymentId, unifiedAmountMinor, { status: "captured", captured: true, order_id: unifiedRazorOrder,
      method: "upi", notes: unifiedOrderNote, amount_refunded: 0, refund_status: null }),
    pay("pay_SYNstandalone01", unifiedAmountMinor, { status: "captured", captured: true, order_id: null, method: "upi" }),
  ],
};

export function unifiedRazorRows(path: string, edited: boolean): Record<string, unknown>[] {
  const rows = unifiedRazorBase[path] ?? [];
  if (edited && path === "/v1/refunds") return [unifiedRefund];
  if (edited && path === "/v1/payments") return rows.map((row) => row.id === unifiedPaymentId
    ? { ...row, amount_refunded: unifiedRefund.amount, refund_status: "partial" }
    : row);
  return rows;
}
