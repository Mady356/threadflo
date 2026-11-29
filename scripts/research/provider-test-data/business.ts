/**
 * Threadflo Test Textiles: one fictional retailer shared across the six cloud providers.
 * Everything here is invented. No real person, business, address, phone number, tax or government identifier.
 * Emails use the reserved `.invalid` TLD so no provider can deliver a notification.
 *
 * This file is test-data *creation* input. The research collector never reads it; it stays read-only.
 */
export const BUSINESS = {
  name: "Threadflo Test Textiles",
  currency: "INR",
  timezone: "Asia/Kolkata",
  // Deliberately no GSTIN/PAN: tax lines are configured as plain rates where the provider allows it.
  contactEmail: "owner@threadflo-test-textiles.invalid",
  trialDay: "2026-12-02",            // single collection day used by every first trial window
  trialDayExclusiveEnd: "2026-12-03",
} as const;

export interface Variant { sku: string; option?: string; price: string; cost: string; barcode?: string; stock: Record<string, number> }
export interface Product { key: string; title: string; supplierArticle: string | null; unit: string; taxRate: number; variants: Variant[]; note?: string }

export const LOCATIONS = [
  { key: "surat", name: "TTT Surat Warehouse", city: "Surat" },
  { key: "ahmedabad", name: "TTT Ahmedabad Store", city: "Ahmedabad" },
] as const;

export const PRODUCTS: Product[] = [
  { key: "kurta", title: "TTT Cotton Kurta", supplierArticle: "SUR-A-1101", unit: "pcs", taxRate: 5, variants: [
    { sku: "TTT-KUR-001-S", option: "S", price: "899.00", cost: "420.00", barcode: "TTT0000000011", stock: { surat: 12, ahmedabad: 4 } },
    { sku: "TTT-KUR-001-M", option: "M", price: "899.00", cost: "420.00", barcode: "TTT0000000012", stock: { surat: 15, ahmedabad: 5 } },
    { sku: "TTT-KUR-001-L", option: "L", price: "949.00", cost: "440.00", barcode: "TTT0000000013", stock: { surat: 8, ahmedabad: 0 } },
  ] },
  { key: "saree", title: "TTT Woven Silk-Blend Saree", supplierArticle: "BNS-77", unit: "pcs", taxRate: 12, variants: [
    { sku: "TTT-SAR-002-RED", option: "Red", price: "3499.00", cost: "1900.00", barcode: "TTT0000000021", stock: { surat: 6, ahmedabad: 2 } },
    { sku: "TTT-SAR-002-BLU", option: "Blue", price: "3499.00", cost: "1900.00", barcode: "TTT0000000022", stock: { surat: 3, ahmedabad: 3 } },
  ] },
  { key: "dupatta", title: "TTT Chiffon Dupatta", supplierArticle: "SUR-D-3003", unit: "pcs", taxRate: 5, variants: [
    { sku: "TTT-DUP-003", price: "499.00", cost: "180.00", barcode: "TTT0000000031", stock: { surat: 40, ahmedabad: 10 } },
  ] },
  { key: "fabric", title: "TTT Cotton Fabric (per metre)", supplierArticle: "MILL-CF-40", unit: "m", taxRate: 5, variants: [
    { sku: "TTT-FAB-004", price: "180.00", cost: "95.00", stock: { surat: 250, ahmedabad: 0 } },
  ] },
  // Deliberately missing supplier article code, and a barcode shared with the dupatta (ambiguous identifier).
  { key: "shirt", title: "TTT Linen Shirt", supplierArticle: null, unit: "pcs", taxRate: 5, note: "missing supplier article; duplicate barcode", variants: [
    { sku: "TTT-SHR-005-M", option: "M", price: "1299.00", cost: "610.00", barcode: "TTT0000000031", stock: { surat: 7, ahmedabad: 3 } },
    { sku: "TTT-SHR-005-L", option: "L", price: "1299.00", cost: "610.00", stock: { surat: 5, ahmedabad: 2 } },
  ] },
];

/** In the accounting system the kurta M SKU is keyed without its last hyphen: an ambiguous cross-provider identifier. */
export const ACCOUNTING_SKU_OVERRIDES: Record<string, string> = { "TTT-KUR-001-M": "TTT-KUR-001M" };

export const CUSTOMERS = [
  { key: "C001", name: "Asha Fictional", email: "asha@customers.threadflo-test-textiles.invalid", city: "Surat" },
  { key: "C002", name: "Ravi Placeholder", email: "ravi@customers.threadflo-test-textiles.invalid", city: "Vadodara" },
  { key: "C003", name: "Meera Sample", email: "meera@customers.threadflo-test-textiles.invalid", city: "Pune" },
  // Same display name as C001 with a different email: an ambiguous customer.
  { key: "C004", name: "Asha Fictional", email: "asha.two@customers.threadflo-test-textiles.invalid", city: "Mumbai" },
] as const;

export const SUPPLIERS = [
  { key: "V001", name: "Surat Weaving Test Mill", email: "orders@supplier-one.threadflo-test-textiles.invalid" },
  { key: "V002", name: "Banaras Loom Test Co", email: "orders@supplier-two.threadflo-test-textiles.invalid" },
] as const;

export interface Line { sku: string | null; title?: string; qty: number; price?: string }
export interface Order {
  key: string; customer: string; lines: Line[]; discountCode?: { code: string; percent: number };
  payment: "paid" | "failed" | "cod"; refund?: { lines: { sku: string; qty: number }[]; shipping?: boolean };
  cancelled?: boolean; shipments: { location: string; lines: { sku: string; qty: number }[]; tracking: string | null }[];
  utm?: string; note?: string;
}

const SHIPPING = "99.00";
export const ORDERS: Order[] = [
  { key: "TTT-1001", customer: "C001", payment: "paid", lines: [{ sku: "TTT-KUR-001-M", qty: 2 }, { sku: "TTT-DUP-003", qty: 1 }],
    shipments: [{ location: "surat", lines: [{ sku: "TTT-KUR-001-M", qty: 2 }, { sku: "TTT-DUP-003", qty: 1 }], tracking: "TTTSTG0001" }], utm: "ttt_diwali_sarees" },
  { key: "TTT-1002", customer: "C002", payment: "paid", discountCode: { code: "TTTTEST10", percent: 10 }, lines: [{ sku: "TTT-SAR-002-RED", qty: 1 }],
    shipments: [{ location: "surat", lines: [{ sku: "TTT-SAR-002-RED", qty: 1 }], tracking: "TTTSTG0002" }], utm: "ttt_diwali_sarees" },
  { key: "TTT-1003", customer: "C003", payment: "paid", lines: [{ sku: "TTT-KUR-001-S", qty: 1 }, { sku: "TTT-SHR-005-M", qty: 1 }],
    refund: { lines: [{ sku: "TTT-SHR-005-M", qty: 1 }] }, note: "partial refund with credit note",
    shipments: [{ location: "ahmedabad", lines: [{ sku: "TTT-KUR-001-S", qty: 1 }, { sku: "TTT-SHR-005-M", qty: 1 }], tracking: "TTTSTG0003" }] },
  { key: "TTT-1004", customer: "C004", payment: "paid", cancelled: true, lines: [{ sku: "TTT-FAB-004", qty: 5 }],
    refund: { lines: [{ sku: "TTT-FAB-004", qty: 5 }], shipping: true }, note: "cancelled before fulfilment, full refund", shipments: [] },
  { key: "TTT-1005", customer: "C001", payment: "paid", lines: [{ sku: "TTT-SAR-002-BLU", qty: 1 }, { sku: "TTT-KUR-001-L", qty: 1 }, { sku: "TTT-DUP-003", qty: 2 }],
    note: "split shipment from two locations; second parcel has no tracking reference",
    shipments: [
      { location: "surat", lines: [{ sku: "TTT-KUR-001-L", qty: 1 }, { sku: "TTT-DUP-003", qty: 2 }], tracking: "TTTSTG0004" },
      { location: "ahmedabad", lines: [{ sku: "TTT-SAR-002-BLU", qty: 1 }], tracking: null },
    ], utm: "ttt_kurta_retargeting" },
  // Custom line with no SKU: a deliberately missing identifier.
  { key: "TTT-1006", customer: "C002", payment: "failed", lines: [{ sku: null, title: "Custom tailoring charge", qty: 1, price: "350.00" }],
    note: "payment failed; no invoice is expected", shipments: [] },
];

export const CAMPAIGNS = [
  { key: "ttt_diwali_sarees", name: "TTT Diwali Sarees (TEST)", objective: "OUTCOME_SALES", adset: "TTT Sarees Gujarat (TEST)", ad: "TTT Saree Carousel (TEST)" },
  { key: "ttt_kurta_retargeting", name: "TTT Kurta Retargeting (TEST)", objective: "OUTCOME_TRAFFIC", adset: "TTT Kurta Visitors (TEST)", ad: "TTT Kurta Single Image (TEST)" },
] as const;

const variants = new Map(PRODUCTS.flatMap((p) => p.variants.map((v) => [v.sku, { product: p, variant: v }] as const)));
export const variantFor = (sku: string) => {
  const v = variants.get(sku);
  if (!v) throw new Error(`unknown fictional SKU ${sku}`);
  return v;
};

const paise = (amount: string) => Math.round(Number(amount) * 100);
const rupees = (p: number) => (p / 100).toFixed(2);

/** Tax-inclusive line pricing (Indian retail convention). Discount applies to lines, not shipping. */
export function orderTotals(order: Order) {
  const lines = order.lines.map((l) => {
    const price = l.price ?? variantFor(l.sku!).variant.price;
    const gross = paise(price) * l.qty;
    const discount = order.discountCode ? Math.round(gross * order.discountCode.percent / 100) : 0;
    const rate = l.sku ? variantFor(l.sku).product.taxRate : 0;
    const net = gross - discount;
    const tax = Math.round(net - net / (1 + rate / 100));
    return { sku: l.sku, qty: l.qty, gross, discount, net, tax, rate };
  });
  const shipping = paise(SHIPPING);
  const total = lines.reduce((s, l) => s + l.net, 0) + shipping;
  const refunded = order.refund
    ? order.refund.lines.reduce((s, r) => s + lines.find((l) => l.sku === r.sku)!.net / lines.find((l) => l.sku === r.sku)!.qty * r.qty, 0) + (order.refund.shipping ? shipping : 0)
    : 0;
  return {
    lines: lines.map((l) => ({ ...l, gross: rupees(l.gross), discount: rupees(l.discount), net: rupees(l.net), tax: rupees(l.tax) })),
    shipping: rupees(shipping), discount: rupees(lines.reduce((s, l) => s + l.discount, 0)),
    tax: rupees(lines.reduce((s, l) => s + l.tax, 0)), total: rupees(total), refunded: rupees(Math.round(refunded)),
    totalPaise: total, refundedPaise: Math.round(refunded),
  };
}

/**
 * Expected-results manifest. Provider IDs are unknown until seeding; the seeder's apply log maps fictional keys to them.
 * `unsupported` lists scenarios a provider cannot represent in its test environment. They are never fabricated.
 */
export function expectedResults() {
  const paid = ORDERS.filter((o) => o.payment === "paid");
  const invoiced = paid.filter((o) => !o.cancelled);
  const totals = Object.fromEntries(ORDERS.map((o) => [o.key, orderTotals(o)]));
  return {
    business: BUSINESS.name, trialDay: BUSINESS.trialDay,
    shopify: {
      products: PRODUCTS.length, variants: variants.size, locations: LOCATIONS.length, orders: ORDERS.length,
      cancelledOrders: ORDERS.filter((o) => o.cancelled).map((o) => o.key),
      refundedOrders: ORDERS.filter((o) => o.refund).map((o) => o.key),
      fulfillments: ORDERS.reduce((s, o) => s + o.shipments.length, 0),
      fulfillmentsWithoutTracking: ORDERS.flatMap((o) => o.shipments.filter((s) => !s.tracking).map(() => o.key)),
      linesWithoutSku: ORDERS.flatMap((o) => o.lines.filter((l) => !l.sku).map(() => o.key)),
      duplicateBarcodes: ["TTT0000000031"], productsMissingSupplierArticle: PRODUCTS.filter((p) => !p.supplierArticle).map((p) => p.key),
      firstTrialDataset: "orders", firstTrialExpectedRecords: ORDERS.length,
      unsupported: ["real payment capture (dev store uses manual/bogus gateway transactions)", "customer notifications (all suppressed)"],
    },
    zoho: {
      // Same fictional figures, entered in the organization's currency: USD for the US org (com), INR for an India org.
      currencyByDataCentre: { com: "USD", in: "INR" }, firstTrialAdapter: "zoho.books.com",
      customers: CUSTOMERS.length, vendors: SUPPLIERS.length, items: variants.size, invoices: invoiced.length,
      voidedInvoices: 0, creditNotes: invoiced.filter((o) => o.refund).length, customerPayments: invoiced.length,
      ambiguousSkus: ACCOUNTING_SKU_OVERRIDES, ambiguousCustomerNames: ["Asha Fictional"],
      firstTrialDataset: "invoices", firstTrialExpectedRecords: invoiced.length,
      invoiceTotals: Object.fromEntries(invoiced.map((o) => [o.key, totals[o.key].total])),
      unsupported: ["tax lines (no sales tax or GST is configured; invoice totals equal the fictional tax-inclusive prices)", "INR amounts in the US organization (its currency is USD)"],
    },
    razorpay: {
      orders: ORDERS.length, capturedPayments: paid.length, failedPayments: ORDERS.filter((o) => o.payment === "failed").length,
      refunds: ORDERS.filter((o) => o.refund).length,
      paymentAmountsPaise: Object.fromEntries(ORDERS.map((o) => [o.key, totals[o.key].totalPaise])),
      refundAmountsPaise: Object.fromEntries(ORDERS.filter((o) => o.refund).map((o) => [o.key, totals[o.key].refundedPaise])),
      firstTrialDataset: "payments", firstTrialExpectedRecords: ORDERS.length,
      unsupported: ["settlements and settlement reconciliation (test mode has no settlement activity)", "disputes"],
    },
    shiprocket: {
      orders: ORDERS.filter((o) => o.shipments.length).length, shipments: ORDERS.reduce((s, o) => s + o.shipments.length, 0),
      awbAssigned: 0, firstTrialDataset: "orders",
      unsupported: ["tracking scans, pickups, NDR and returns (require AWB assignment, i.e. a real booking)", "wallet and billing evidence"],
    },
    delhivery: {
      stagingAwbs: ORDERS.flatMap((o) => o.shipments.flatMap((s) => (s.tracking ? [s.tracking] : []))),
      firstTrialDataset: "known_awb_tracking",
      note: "Staging AWBs are issued by Delhivery on its staging host; TTTSTG references are placeholders mapped in the apply log.",
      unsupported: ["COD remittance, freight invoices and production shipment reports"],
    },
    meta: {
      campaigns: CAMPAIGNS.length, adsets: CAMPAIGNS.length, ads: CAMPAIGNS.length, status: "PAUSED",
      utmCampaigns: CAMPAIGNS.map((c) => c.key), insightsRows: 0, spend: "0.00",
      firstTrialDatasets: ["ad_account", "campaigns", "insights_account_daily"],
      unsupported: ["delivered Insights metrics and attribution (sandbox ad accounts never deliver; zero rows is the correct result)"],
    },
  };
}
