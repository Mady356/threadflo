/**
 * Invented logistics evidence for INT-RESEARCH-06. No merchant or provider data.
 * These are file-export fixtures, NOT a claim that any provider exposes these
 * financial fields through an API. Provider adapters have separate wire fixtures.
 */
import { createHash } from "node:crypto";

export type Provider = "shiprocket" | "delhivery";
export type FinancialScope = { tenant: string; provider: Provider; account: string };
export const shiprocketFinancialScope: FinancialScope = { tenant: "merchant-a", provider: "shiprocket", account: "sr-a" };
export const delhiveryFinancialScope: FinancialScope = { tenant: "merchant-a", provider: "delhivery", account: "dl-a" };
export type ShipmentRef = { tenant: string; provider: Provider; account: string; id: string };
export const refKey = (r: ShipmentRef) => JSON.stringify([r.tenant, r.provider, r.account, r.id]);
export interface Shipment extends ShipmentRef {
  orderId: string; awb: string | null; carrier: string; channel: string; channelAccount: string;
  channelOrderId: string; parcelId: string; direction: "forward" | "rto" | "customer_return" | "replacement";
  original?: ShipmentRef; replaces?: ShipmentRef; region: string; service: string;
  status: "delivered" | "rto_delivered" | "return_delivered" | "in_transit" | "lost" | "cancelled";
  payment: "prepaid" | "cod"; declaredValue: string; declaredKg: string;
  dimensionsCm: [string, string, string]; products: { sourceProductId: string; sku: string; quantity: number }[];
}
const sr = (id: string): ShipmentRef => ({ tenant: "merchant-a", provider: "shiprocket", account: "sr-a", id });
const dl = (id: string): ShipmentRef => ({ tenant: "merchant-a", provider: "delhivery", account: "dl-a", id });
function shipment(id: string, override: Partial<Shipment> = {}): Shipment {
  return {
    ...sr(id), orderId: `order-${id}`, awb: `SYN-AWB-${id}`, carrier: "Delhivery",
    channel: "shopify", channelAccount: "synthetic-a.myshopify.com", channelOrderId: `gid://shopify/Order/${id}`,
    parcelId: `parcel-${id}`, direction: "forward", region: "Karnataka", service: "surface",
    status: "delivered", payment: "prepaid", declaredValue: "1500.00", declaredKg: "0.50",
    dimensionsCm: ["20.00", "15.00", "10.00"], products: [{ sourceProductId: "syn-variant-01", sku: "SYN-KURTA-01", quantity: 1 }], ...override,
  };
}
export const shipments: Shipment[] = [
  shipment("s1", { orderId: "order-split", channelOrderId: "gid://shopify/Order/9007199254740993123", payment: "cod" }),
  shipment("s2", { orderId: "order-split", channelOrderId: "gid://shopify/Order/9007199254740993123", carrier: "DTDC", status: "in_transit" }),
  shipment("s3", { status: "rto_delivered", payment: "cod", region: "Maharashtra" }),
  shipment("s3-rto", { direction: "rto", original: sr("s3"), status: "rto_delivered", region: "Maharashtra", payment: "cod" }),
  shipment("s4"),
  shipment("s4-return", { direction: "customer_return", original: sr("s4"), status: "return_delivered" }),
  shipment("s4-replacement", { direction: "replacement", original: sr("s4"), replaces: sr("s4"), status: "in_transit" }),
  shipment("s5", { carrier: "Blue Dart", region: "Delhi", service: "express", declaredKg: "1.00", declaredValue: "4000.00" }),
  shipment("s6", { carrier: "Xpressbees", region: "Maharashtra", status: "lost" }),
  shipment("s7", { carrier: "Delhivery", region: "Delhi", service: "express", status: "cancelled", awb: null }),
  shipment("d1", { ...dl("d1"), awb: "SYN-AWB-s1", orderId: "direct-order-01", parcelId: "direct-parcel-01", payment: "cod" }),
  shipment("d2", { ...dl("d2"), awb: "SYN-AWB-direct-02", orderId: "direct-order-02", channel: "pos", channelAccount: "synthetic-pos-a", region: "Delhi", service: "express" }),
  // These same-AWB rows are deliberately ambiguous; no link is adopted.
  shipment("amb1", { awb: "SYN-REUSED-AWB", status: "in_transit" }),
  shipment("amb2", { awb: "SYN-REUSED-AWB", status: "in_transit" }),
  shipment("amb-d", { ...dl("amb-d"), awb: "SYN-REUSED-AWB", status: "in_transit" }),
  // IDs, AWB and channel reference reused by a different merchant are isolated.
  shipment("s1", { tenant: "merchant-b", account: "sr-b", payment: "cod" }),
];

export interface Event {
  shipment: ShipmentRef; nativeCode: string; nativeStatus: string; eventAt: string;
  retrievedAt: string; observation: string; category: string; region: string; correctionOf?: string;
}
function event(id: string, code: string, category: string, at: string, observation: string, extra: Partial<Event> = {}): Event {
  return { shipment: sr(id), nativeCode: code, nativeStatus: category, category, eventAt: `2026-11-${at}:00.000Z`, retrievedAt: "2026-11-20T12:00:00.000Z", observation, region: "Karnataka", ...extra };
}
export const events: Event[] = [
  event("s1", "6", "picked_up", "01T08:00", "scan-01"),
  event("s1", "17", "out_for_delivery", "03T08:00", "scan-03"),
  event("s1", "18", "in_transit", "02T08:00", "scan-02-late"), // deliberately out of order
  event("s1", "17", "out_for_delivery", "03T08:00", "scan-03-repeat"),
  event("s1", "7", "delivered", "03T10:00", "scan-04"),
  event("s1", "7", "delivered", "03T11:00", "scan-04-correction", { correctionOf: "scan-04" }),
  event("s2", "6", "picked_up", "01T08:00", "scan-s2-pickup"),
  event("s3", "6", "picked_up", "01T08:00", "scan-s3-pickup"),
  event("s3", "20", "ndr", "03T08:00", "scan-s3-ndr"),
  event("s3", "12", "rto_initiated", "04T08:00", "scan-s3-rto"),
  event("s3-rto", "10", "rto_delivered", "07T08:00", "scan-s3-rto-done"),
  event("s4", "6", "picked_up", "01T08:00", "scan-s4-pickup"),
  event("s4", "7", "delivered", "04T08:00", "scan-s4-delivered"),
  event("s4-return", "6", "reverse_picked_up", "10T08:00", "scan-s4-reverse-pickup"),
  event("s4-return", "7", "return_delivered", "14T08:00", "scan-s4-reverse-done"),
  event("s5", "6", "picked_up", "01T08:00", "scan-s5-pickup", { region: "Delhi" }),
  event("s5", "7", "delivered", "02T08:00", "scan-s5-delivered", { region: "Delhi" }),
  event("s6", "6", "picked_up", "01T08:00", "scan-s6-pickup", { region: "Maharashtra" }),
  event("s6", "23", "lost", "11T08:00", "scan-s6-lost", { region: "Maharashtra" }),
  event("s1", "DL", "delivered", "03T11:00", "scan-direct-delivered", { shipment: dl("d1") }),
  event("s1", "PP", "picked_up", "01T08:00", "scan-direct-picked-up", { shipment: dl("d1") }),
  event("s1", "PP", "picked_up", "01T08:00", "scan-direct-02-picked-up", { shipment: dl("d2"), region: "Delhi" }),
  event("s1", "DL", "delivered", "02T08:00", "scan-direct-02-delivered", { shipment: dl("d2"), region: "Delhi" }),
];
export const ndrs = [
  { id: "ndr-1", shipment: sr("s3"), reason: "Consignee refused", sourceClaim: true, independentlyVerified: false, attempts: [{ ordinal: 1, at: "2026-11-03T08:00:00Z", outcome: "refusal_reported" }], outcome: "rto", charge: "50.00" },
  { id: "ndr-2", shipment: sr("s1"), reason: "Customer unavailable", sourceClaim: true, independentlyVerified: false, attempts: [{ ordinal: 1, at: "2026-11-02T08:00:00Z", outcome: "unavailable_reported" }, { ordinal: 2, at: "2026-11-03T11:00:00Z", outcome: "delivered" }], outcome: "delivered", charge: "0.00" },
  { id: "ndr-3", shipment: sr("s2"), reason: "Courier delay", sourceClaim: true, independentlyVerified: false, attempts: [], outcome: "open", charge: null },
];
export interface Charge {
  id: string; shipment?: ShipmentRef; account: string; provider: Provider; tenant: string;
  kind: "forward_freight" | "reverse_freight" | "rto_freight" | "cod_fee" | "surcharge" | "tax" | "credit" | "weight_adjustment";
  amount: string; currency: "INR"; stage: "estimate" | "billed" | "underlying_carrier_evidence";
  documentId?: string; overlapsCharge?: string; status: "posted" | "pending_dispute";
}
function charge(id: string, shipmentId: string | null, kind: Charge["kind"], amount: string, extra: Partial<Charge> = {}): Charge {
  return { id, ...(shipmentId ? { shipment: sr(shipmentId) } : {}), tenant: "merchant-a", account: "sr-a", provider: "shiprocket", kind, amount, currency: "INR", stage: "billed", status: "posted", ...extra };
}
export const charges: Charge[] = [
  charge("estimate-s1", "s1", "forward_freight", "80.00", { stage: "estimate" }),
  charge("freight-s1", "s1", "forward_freight", "90.00", { documentId: "freight-invoice-01" }),
  charge("carrier-s1", "s1", "forward_freight", "70.00", { provider: "delhivery", account: "dl-a", shipment: dl("d1"), stage: "underlying_carrier_evidence", overlapsCharge: "freight-s1" }),
  charge("cod-s1", "s1", "cod_fee", "20.00", { documentId: "freight-invoice-01" }),
  charge("tax-s1", "s1", "tax", "19.80", { documentId: "freight-invoice-01" }),
  charge("surcharge-s1", "s1", "surcharge", "5.00", { documentId: "freight-invoice-01" }),
  charge("credit-s1", "s1", "credit", "-5.00", { documentId: "credit-note-01" }),
  charge("freight-s2", "s2", "forward_freight", "85.00", { documentId: "freight-invoice-01" }),
  charge("freight-s3", "s3", "forward_freight", "90.00", { documentId: "freight-invoice-01" }),
  charge("rto-s3", "s3-rto", "rto_freight", "50.00", { documentId: "freight-invoice-01" }),
  charge("reverse-s4", "s4-return", "reverse_freight", "65.00", { documentId: "freight-invoice-02" }),
  charge("weight-s5", "s5", "weight_adjustment", "25.00", { status: "pending_dispute", documentId: "weight-dispute-01" }),
  charge("weight-credit-s5", "s5", "credit", "-10.00", { documentId: "credit-note-02" }),
  charge("unallocated-fee", null, "surcharge", "7.00", { documentId: "freight-invoice-02" }),
  charge("direct-freight", null, "forward_freight", "100.00", { provider: "delhivery", account: "dl-a", shipment: dl("d2"), documentId: "direct-invoice-01" }),
];
export const weightDisputes = [
  { id: "weight-dispute-01", shipment: sr("s5"), declaredKg: "1.00", declaredDimensionsCm: ["20.00", "15.00", "10.00"], assessedKg: "1.50", assessedDimensionsCm: ["25.00", "20.00", "15.00"], divisor: "5000", providerVolumetricKg: "1.50", chargedKg: "1.50", adjustmentCharge: "weight-s5", evidenceDocument: "weight-dispute-01", resolution: "partial_credit", credit: "weight-credit-s5", remainingDisputed: "15.00" },
  { id: "weight-dispute-02", shipment: sr("s2"), declaredKg: "0.50", assessedKg: null, assessedDimensionsCm: null, divisor: null, providerVolumetricKg: null, chargedKg: null, adjustmentCharge: null, evidenceDocument: null, resolution: "not_available", remainingDisputed: null },
];
export const codCollections = [
  { ...shiprocketFinancialScope, id: "cod-1", shipment: sr("s1"), orderValue: "1500.00", collected: "1500.00", sourceReported: true },
  { ...shiprocketFinancialScope, id: "cod-3", shipment: sr("s3"), orderValue: "1500.00", collected: "0.00", sourceReported: true },
];
export const remittances = [
  { ...shiprocketFinancialScope, id: "remit-1", status: "processed", utr: "SYN-UTR-01", bankReceiptVerified: false, allocations: [{ collectionId: "cod-1", gross: "1000.00", deductions: "20.00", deductionChargeIds: ["cod-s1"], net: "980.00" }] },
  { ...shiprocketFinancialScope, id: "remit-2", status: "pending", utr: null, bankReceiptVerified: false, allocations: [{ collectionId: "cod-1", gross: "300.00", deductions: "0.00", deductionChargeIds: [], net: "300.00" }] },
];
export const wallet = [
  { id: "wallet-01", kind: "recharge", amount: "1000.00", relatedCharge: null, closingBalance: "1000.00" },
  { id: "wallet-02", kind: "shipment_deduction", amount: "-90.00", relatedCharge: "freight-s1", closingBalance: "910.00" },
  { id: "wallet-03", kind: "refund", amount: "5.00", relatedCharge: "credit-s1", closingBalance: "915.00" },
  { id: "wallet-04", kind: "withdrawal", amount: "-200.00", relatedCharge: null, closingBalance: "715.00" },
].map(row => ({ ...shiprocketFinancialScope, ...row }));

/** Contains non-UTF-8 bytes to catch text decoding/re-encoding corruption. */
export const originalDocumentBytes = Buffer.concat([
  Buffer.from("%PDF-1.4\n% SYNTHETIC FREIGHT DOCUMENT; NOT A PROVIDER INVOICE\n", "ascii"),
  Buffer.from([0x80, 0x81, 0xfe, 0xff, 0x00]),
  Buffer.from("\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n", "ascii"),
]);
export const originalDocumentChecksum = createHash("sha256").update(originalDocumentBytes).digest("hex");
export const documents = [
  { id: "freight-invoice-01", type: "freight_invoice", availability: "synthetic_file_export", filename: "synthetic-freight-invoice.pdf", sha256: originalDocumentChecksum, byteSize: originalDocumentBytes.length, amount: "359.80", original: true },
  { id: "freight-invoice-02", type: "freight_statement", availability: "metadata_only", filename: null, sha256: null, byteSize: null, amount: "72.00", original: false },
  { id: "credit-note-01", type: "credit_note", availability: "missing_document", filename: null, sha256: null, byteSize: null, amount: "-5.00", original: false },
  { id: "weight-dispute-01", type: "weight_dispute", availability: "missing_document", filename: null, sha256: null, byteSize: null, amount: "25.00", original: false },
  { id: "cod-remittance-01", type: "remittance_statement", availability: "synthetic_file_export", filename: "synthetic-cod-remittance.json", sha256: null, byteSize: null, amount: "980.00", original: false },
  { id: "pod-s1", type: "proof_of_delivery", availability: "access_blocked", filename: null, sha256: null, byteSize: null, amount: null, original: false },
].map(row => ({ ...shiprocketFinancialScope, ...row }));

export const revisions = [
  { shipment: sr("s2"), retrievedAt: "2026-11-02T12:00:00Z", payload: { id: "s2", nativeStatus: "18", freight: "85.00" } },
  { shipment: sr("s2"), retrievedAt: "2026-11-03T12:00:00Z", payload: { id: "s2", nativeStatus: "18", freight: "85.00" } },
  { shipment: sr("s2"), retrievedAt: "2026-11-04T12:00:00Z", payload: { id: "s2", nativeStatus: "17", freight: "92.00" } },
];
export const fixtureMetadata = {
  classification: "synthetic_verified", origin: "synthetic_file_export", noLiveMerchantEvidence: true,
  authorizedUse: "disposable local research only", currency: "INR", regionGranularity: "state",
  history: { shiprocket: "fixture pages only; provider history bounds require merchant authorization", delhivery: "known AWBs only; historical shipment enumeration not verified" },
  inventory: { physicalReceiptVerified: false, qcVerified: false, saleableInventoryEffect: "none" },
};
export const logisticsFixtures = { metadata: fixtureMetadata, shipments, events, ndrs, charges, weightDisputes, codCollections, remittances, wallet, documents, revisions };

/**
 * JSON-upload-ready evidence envelopes for the shared file ingestion path.
 * Wallet/document rows belong to merchant-a's invented account export; all other
 * rows carry an explicit tenant either directly or through their shipment ref.
 * A requested tenant is a strict filter, never an instruction to relabel rows.
 */
export function makeExplorerLogisticsRecords(tenant?: string) {
  const rows: Record<string, unknown>[] = [];
  for (const [dataset, records] of Object.entries(logisticsFixtures)) {
    if (!Array.isArray(records)) continue;
    records.forEach((payload, i) => {
      const scoped = payload as { tenant?: string; shipment?: { tenant?: string } };
      const explicitTenants = [scoped.tenant, scoped.shipment?.tenant].filter((t): t is string => t !== undefined);
      const sourceTenant = explicitTenants[0] ?? (["wallet", "documents"].includes(dataset) ? "merchant-a" : undefined);
      // Unknown or contradictory source scope must never enter a merchant export.
      if (!sourceTenant || explicitTenants.some(t => t !== sourceTenant) || (tenant !== undefined && tenant !== sourceTenant)) return;
      rows.push({
        evidenceType: "synthetic_file_export", classification: "synthetic_verified", dataset,
        evidenceId: `${dataset}:${i + 1}`, tenant: sourceTenant,
        scopeProvenance: explicitTenants.length ? "explicit_payload_tenant" : "documented_merchant_a_fixture_export",
        providerClaim: true, independentlyVerified: false,
        payload, limitations: "Invented file evidence. Does not establish provider API availability or live merchant coverage.",
      });
    });
  }
  return rows;
}
