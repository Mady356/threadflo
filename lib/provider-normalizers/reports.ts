/**
 * Intelligence-ready report data for Agent 6. Typed, JSON-safe (minor units as decimal strings),
 * and every result carries coverage, freshness, provenance, assumptions and what is unresolved.
 * Calculators are Agent 2's (lib/canonical/measures.ts). No UI, no margin, no profitability claim.
 */
import type { Money, Quantity } from "../canonical/money";
import { codRemittance, daysOfCover, netCaptured, rtoRate, type MoneyMovement } from "../canonical/measures";
import type { NormalizedRecord } from "../canonical/normalize";
import { present, type Presence } from "../canonical/presence";
import { currentRecords, type DestinationState } from "./projection-worker";
import type { ReconciliationResult } from "./reconciliation";

export const REPORT_CONTRACT_VERSION = "1.0.0";

export type Amount = { minor: string; currency: string };
export type Ratio = { numerator: string; denominator: string };
export type Status = "evidence_supported" | "partial" | "insufficient_evidence" | "discrepancy_found";

export type Coverage = {
  providers: Array<{ provider: string; providerAccountId: string; state: "active" | "revoked"; currentRecords: number; latestCollectedAt: string | null; collectionOrderOnly: number }>;
  window: { from: string; to: string } | null;
  synthetic: boolean;
};

export type ReportEnvelope<Row> = {
  contractVersion: typeof REPORT_CONTRACT_VERSION;
  metricId: string;
  metricVersion: string;
  label: "observed_fact" | "derived_metric";
  status: Status;
  coverage: Coverage;
  evidenceRefs: string[];
  unresolvedLinkIds: string[];
  missing: string[];
  assumptions: string[];
  method: string;
  currency: string | null;
  refreshedAt: string;
  rows: Row[];
};

type Cur = { identityId: string; record: NormalizedRecord; selection: string };
const val = <T>(p: Presence<T> | undefined): T | null => (p?.state === "value" ? p.value : null);
const attr = (r: NormalizedRecord, k: string) => val(r.attributes[k]);
const amt = (m: Money | null): Amount | null => (m ? { minor: m.minor.toString(), currency: m.currency } : null);
const sum = (ms: Money[]): Money | null => (ms.length ? { ...ms[0], minor: ms.reduce((t, m) => t + m.minor, BigInt(0)) } : null);
const refOf = (r: NormalizedRecord, role: string) => r.referencedKeys.find((k) => k.role === role)?.externalId ?? null;

function context(state: DestinationState) {
  const cur: Cur[] = currentRecords(state).map((c) => ({ identityId: c.subject.identityId, record: c.record, selection: c.selection }));
  const revoked = (provider: string, account: string) => state.quarantines.some((q) => (q.provider === "*" || q.provider === provider) && (q.providerAccountId == null || q.providerAccountId === account));
  // Revoked accounts stay out of every figure. Coverage still names them.
  const usable = cur.filter((c) => !revoked(c.record.provider, c.record.providerAccountId));
  const accounts = new Map<string, Coverage["providers"][number]>();
  for (const c of cur) {
    const key = `${c.record.provider}|${c.record.providerAccountId}`;
    const row = accounts.get(key) ?? { provider: c.record.provider, providerAccountId: c.record.providerAccountId, state: revoked(c.record.provider, c.record.providerAccountId) ? "revoked" as const : "active" as const, currentRecords: 0, latestCollectedAt: null, collectionOrderOnly: 0 };
    row.currentRecords += 1;
    if (!row.latestCollectedAt || c.record.collectedAt > row.latestCollectedAt) row.latestCollectedAt = c.record.collectedAt;
    if (c.selection === "collection_order_only") row.collectionOrderOnly += 1;
    accounts.set(key, row);
  }
  const synthetic = cur.some((c) => attr(c.record, "evidence_synthetic") === "true");
  const coverage = (providers: string[], window: Coverage["window"] = null): Coverage => ({
    providers: [...accounts.values()].filter((a) => providers.includes(a.provider)).sort((a, b) => `${a.provider}${a.providerAccountId}`.localeCompare(`${b.provider}${b.providerAccountId}`)),
    window, synthetic,
  });
  return { usable, coverage, byId: new Map(cur.map((c) => [c.identityId, c])) };
}

function envelope<Row>(base: Omit<ReportEnvelope<Row>, "contractVersion" | "evidenceRefs"> & { evidence: NormalizedRecord[] }): ReportEnvelope<Row> {
  const { evidence, ...rest } = base;
  return { contractVersion: REPORT_CONTRACT_VERSION, ...rest, evidenceRefs: [...new Set(evidence.map((r) => r.sourceVersionId))].sort() };
}

const inWindow = (r: NormalizedRecord, w: { from: string; to: string }) => r.occurredAt != null && r.occurredAt >= w.from && r.occurredAt < w.to;

// ---------------------------------------------------------------- Shopify only

export type VariantSalesRow = {
  variantRef: string | null;
  sku: string | null;
  orders: number;
  unitsOrdered: string;
  unitsCurrent: string;
  grossLineAmount: Amount | null;
  discountAllocated: Amount | null;
  velocityPerDay: Ratio;
  /** Best-seller rank by current units. Null for lines with no variant. */
  rank: number | null;
};

export function salesByVariant(state: DestinationState, window: { from: string; to: string; days: number }, refreshedAt: string): ReportEnvelope<VariantSalesRow> {
  const { usable, coverage } = context(state);
  const orders = new Map(usable.filter((c) => c.record.provider === "shopify" && c.record.kind === "commerce_order").map((c) => [JSON.stringify([c.record.providerAccountId, c.record.identity!.externalId]), c.record]));
  const lines = usable.filter((c) => c.record.provider === "shopify" && c.record.kind === "commerce_line");
  const groups = new Map<string, { sku: string | null; variant: string | null; orders: Set<string>; ordered: bigint; current: bigint; gross: Money[]; discount: Money[]; refs: NormalizedRecord[] }>();
  let cancelledLines = 0, incompleteOrders = 0;
  for (const { record } of lines) {
    const order = orders.get(JSON.stringify([record.providerAccountId, refOf(record, "order")]));
    if (!order || !inWindow(order, window)) continue;
    if (attr(order, "cancelled_at")) { cancelledLines += 1; continue; }
    if (attr(order, "lines_complete") !== "true") incompleteOrders += 1;
    const variant = refOf(record, "variant");
    // Variant GIDs are scoped by shop. Lines without a variant are grouped as unattributed.
    const key = variant ? JSON.stringify([record.providerAccountId, variant]) : "unattributed";
    const g = groups.get(key) ?? { sku: variant ? attr(record, "sku") : null, variant, orders: new Set<string>(), ordered: BigInt(0), current: BigInt(0), gross: [], discount: [], refs: [] };
    g.orders.add(order.identity!.externalId);
    g.ordered += val(record.quantity.ordered)?.amount ?? BigInt(0);
    g.current += val(record.quantity.current)?.amount ?? BigInt(0);
    const gross = val(record.money.original_total); if (gross) g.gross.push(gross);
    const disc = val(record.money.discount_allocated); if (disc) g.discount.push(disc);
    g.refs.push(record, order);
    groups.set(key, g);
  }
  const ranked = [...groups.values()].sort((a, b) => (b.current > a.current ? 1 : b.current < a.current ? -1 : String(a.variant).localeCompare(String(b.variant))));
  let rank = 0;
  const rows = [...ranked.filter((g) => g.variant), ...ranked.filter((g) => !g.variant)]
    .map((g): VariantSalesRow => ({
      variantRef: g.variant, sku: g.sku, orders: g.orders.size, unitsOrdered: g.ordered.toString(), unitsCurrent: g.current.toString(),
      grossLineAmount: amt(sum(g.gross)), discountAllocated: amt(sum(g.discount)),
      velocityPerDay: { numerator: g.current.toString(), denominator: String(window.days) }, rank: g.variant ? ++rank : null,
    }));
  return envelope({
    metricId: "shopify.sales_by_variant", metricVersion: "1", label: "observed_fact", status: incompleteOrders ? "partial" : "evidence_supported",
    coverage: coverage(["shopify"], window), unresolvedLinkIds: [], missing: incompleteOrders ? [`orders_with_incomplete_lines:${incompleteOrders}`] : [],
    assumptions: [
      "Units are Shopify current line quantities after edits and refunds; ordered units are shown beside them.",
      "Line amounts are Shopify original line totals before discounts; tax basis of line prices is unknown (shop taxesIncluded not joined).",
      `Cancelled orders excluded (${cancelledLines} lines).`,
      "Shopify orders are external commerce evidence, not Threadflo sales records.",
    ],
    method: "lib/provider-normalizers/reports.ts#salesByVariant@1", currency: rows.find((r) => r.grossLineAmount)?.grossLineAmount?.currency ?? null,
    refreshedAt, rows, evidence: [...groups.values()].flatMap((g) => g.refs),
  });
}

export type InventoryHealthRow = {
  variantRef: string;
  sku: string | null;
  inventoryItemRef: string | null;
  tracked: string | null;
  availableToSell: string | null;
  locations: Array<{ locationRef: string; available: string | null; recorded: string | null; selection: string }>;
  unitsSold: string;
  daysOfCover: Ratio | "no_outbound_sales" | null;
  coverStatus: Status;
  flags: Array<"slow_moving" | "missing_inventory" | "untracked" | "stock_conflict" | "out_of_stock">;
};

export function inventoryHealth(state: DestinationState, recon: ReconciliationResult, window: { from: string; to: string; days: number }, refreshedAt: string, slowCoverDays = 180): ReportEnvelope<InventoryHealthRow> {
  const { usable, coverage } = context(state);
  const sales = salesByVariant(state, window, refreshedAt);
  const sold = new Map(sales.rows.filter((r) => r.variantRef).map((r) => [r.variantRef!, BigInt(r.unitsCurrent)]));
  const snapshots = usable.filter((c) => c.record.provider === "shopify" && c.record.kind === "inventory_snapshot");
  // A level whose current value is ambiguous has no current record; find it through the subject's stored versions.
  const ambiguousItems = new Set(Object.values(state.subjects).filter((s) => recon.ambiguousCurrent.includes(s.identityId))
    .flatMap((s) => Object.values(s.records).map((r) => attr(r, "inventory_item_ref")).filter((x): x is string => x != null)));
  const conflicted = new Set(recon.stockConflicts.map((c) => c.inventoryItem));
  const evidence: NormalizedRecord[] = [];
  const rows: InventoryHealthRow[] = [];
  for (const v of usable.filter((c) => c.record.provider === "shopify" && c.record.kind === "catalogue_variant").sort((a, b) => a.record.identity!.externalId.localeCompare(b.record.identity!.externalId))) {
    const item = refOf(v.record, "inventory_item");
    const mine = snapshots.filter((s) => s.record.providerAccountId === v.record.providerAccountId && attr(s.record, "inventory_item_ref") === item);
    const ambiguous = item != null && (conflicted.has(item) || ambiguousItems.has(item));
    const levels = new Map<string, InventoryHealthRow["locations"][number]>();
    let available: bigint | null = null;
    for (const s of mine) {
      evidence.push(s.record);
      const loc = attr(s.record, "location_ref")!;
      const row = levels.get(loc) ?? { locationRef: loc, available: null, recorded: null, selection: s.selection };
      const q = val(s.record.quantity.amount);
      if (s.record.quantityKind === "available_to_sell" && q) { row.available = q.amount.toString(); available = (available ?? BigInt(0)) + q.amount; }
      if (s.record.quantityKind === "recorded" && q) row.recorded = q.amount.toString();
      levels.set(loc, row);
    }
    const tracked = attr(v.record, "inventory_tracked");
    const units = sold.get(v.record.identity!.externalId) ?? BigInt(0);
    const availablePresence: Presence<Quantity> = ambiguous ? { state: "unknown" } : available == null || tracked !== "true" ? { state: "missing" } : present({ amount: available, scale: 0, unit: "unit" });
    const cover = daysOfCover(availablePresence, present({ amount: units, scale: 0, unit: "unit" }), window.days);
    const flags: InventoryHealthRow["flags"] = [];
    if (tracked !== "true") flags.push("untracked");
    if (availablePresence.state !== "value") flags.push(ambiguous ? "stock_conflict" : "missing_inventory");
    if (availablePresence.state === "value" && availablePresence.value.amount === BigInt(0)) flags.push("out_of_stock");
    if (cover.status === "evidence_supported" && availablePresence.state === "value" && availablePresence.value.amount > BigInt(0)
      && (cover.cover === "no_outbound_sales" || cover.cover.numerator > cover.cover.denominator * BigInt(slowCoverDays))) flags.push("slow_moving");
    evidence.push(v.record);
    rows.push({
      variantRef: v.record.identity!.externalId, sku: attr(v.record, "sku"), inventoryItemRef: item, tracked,
      availableToSell: availablePresence.state === "value" ? availablePresence.value.amount.toString() : null,
      locations: [...levels.values()].sort((a, b) => a.locationRef.localeCompare(b.locationRef)), unitsSold: units.toString(),
      daysOfCover: cover.status === "evidence_supported" ? (cover.cover === "no_outbound_sales" ? "no_outbound_sales" : { numerator: cover.cover.numerator.toString(), denominator: cover.cover.denominator.toString() }) : null,
      coverStatus: cover.status, flags,
    });
  }
  const missing = rows.filter((r) => r.coverStatus !== "evidence_supported").map((r) => `inventory:${r.variantRef}`);
  return envelope({
    metricId: "shopify.inventory_health", metricVersion: "1", label: "derived_metric", status: missing.length ? "partial" : "evidence_supported",
    coverage: coverage(["shopify"], window), unresolvedLinkIds: [], missing,
    assumptions: [
      "Available is Shopify's available_to_sell, summed across Shopify locations. It is the app's recorded quantity, not a physical count.",
      `Slow-moving: in stock with no sales, or cover above ${slowCoverDays} days over the window.`,
      "Days of cover = available x window days / units sold (current units).",
      "Duplicate SKUs are not merged; each variant is reported on its own.",
    ],
    method: "lib/canonical/measures.ts#daysOfCover via reports.ts#inventoryHealth@1", currency: null, refreshedAt, rows, evidence,
  });
}

// ---------------------------------------------------------------- Shopify + Razorpay

export type OrderPaymentRow = {
  orderRef: string;
  shopifyAccount: string;
  orderName: string | null;
  shopifyFinancialStatus: string | null;
  cancelled: boolean;
  orderTotal: Amount | null;
  currentTotal: Amount | null;
  verifiedPayments: string[];
  netCaptured: Amount | null;
  gatewayRefunds: Amount | null;
  shopifyRefunds: Amount | null;
  candidatePayments: Array<{ paymentRef: string; linkId: string; confidence: number | null }>;
  status: "paid" | "partially_paid" | "overpaid" | "unpaid" | "cancelled" | "insufficient_evidence";
  refundDiscrepancy: Amount | null;
  notes: string[];
};

export function orderPaymentReconciliation(state: DestinationState, recon: ReconciliationResult, refreshedAt: string) {
  const { usable, coverage, byId } = context(state);
  const usableIds = new Set(usable.map((c) => c.identityId));
  const links = recon.links.filter((l) => usableIds.has(l.left.id) && usableIds.has(l.right.id));
  const refundsByPayment = new Map<string, Cur[]>();
  for (const l of links.filter((x) => x.relation === "returns" && x.status === "verified")) refundsByPayment.set(l.right.id, [...(refundsByPayment.get(l.right.id) ?? []), byId.get(l.left.id)!]);
  const evidence: NormalizedRecord[] = [];
  const rows: OrderPaymentRow[] = [];
  for (const o of usable.filter((c) => c.record.provider === "shopify" && c.record.kind === "commerce_order").sort((a, b) => `${a.record.providerAccountId}${a.record.identity!.externalId}`.localeCompare(`${b.record.providerAccountId}${b.record.identity!.externalId}`))) {
    evidence.push(o.record);
    const verified = links.filter((l) => l.relation === "pays_for" && l.status === "verified" && l.right.id === o.identityId).map((l) => byId.get(l.left.id)!);
    const candidates = links.filter((l) => l.relation === "pays_for" && l.status === "candidate" && l.right.id === o.identityId);
    const movements: MoneyMovement[] = [];
    const gatewayRefunds: Money[] = [];
    for (const p of verified) {
      evidence.push(p.record);
      const stage = attr(p.record, "capture_stage");
      const amount = val(p.record.money.amount);
      if (amount) movements.push({ id: p.record.identity!.externalId, kind: "capture", status: stage === "captured" ? "captured" : stage === "failed" ? "failed" : "pending", amount });
      for (const r of refundsByPayment.get(p.identityId) ?? []) {
        const ra = val(r.record.money.amount);
        evidence.push(r.record);
        if (ra && attr(r.record, "refund_status") !== "failed") { movements.push({ id: r.record.identity!.externalId, kind: "refund", status: "captured", amount: ra }); gatewayRefunds.push(ra); }
      }
    }
    const net = netCaptured(movements);
    const shopRefunds = usable.filter((c) => c.record.provider === "shopify" && c.record.kind === "refund" && c.record.providerAccountId === o.record.providerAccountId && refOf(c.record, "order") === o.record.identity!.externalId);
    shopRefunds.forEach((r) => evidence.push(r.record));
    const shopRefundSum = sum(shopRefunds.map((r) => val(r.record.money.amount)).filter((m): m is Money => m != null));
    const gatewayRefundSum = sum(gatewayRefunds);
    const current = val(o.record.money.current_total);
    const cancelled = attr(o.record, "cancelled_at") != null;
    const notes: string[] = [];
    let status: OrderPaymentRow["status"];
    if (cancelled) status = "cancelled";
    else if (!current) status = "insufficient_evidence";
    else if (net.status !== "evidence_supported") status = "unpaid";
    else status = net.amount.minor === current.minor ? "paid" : net.amount.minor < current.minor ? "partially_paid" : "overpaid";
    const shopifyStatus = attr(o.record, "financial_status");
    if (status === "unpaid" && shopifyStatus === "PAID") notes.push("shopify_reports_paid_without_verified_gateway_payment");
    if (candidates.length) notes.push("candidate_payments_need_review");
    const discrepancy = verified.length && (shopRefundSum?.minor ?? BigInt(0)) !== (gatewayRefundSum?.minor ?? BigInt(0)) && current
      ? { minor: ((shopRefundSum?.minor ?? BigInt(0)) - (gatewayRefundSum?.minor ?? BigInt(0))).toString(), currency: current.currency } : null;
    rows.push({
      orderRef: o.record.identity!.externalId, shopifyAccount: o.record.providerAccountId, orderName: attr(o.record, "order_name"),
      shopifyFinancialStatus: shopifyStatus, cancelled, orderTotal: amt(val(o.record.money.total)), currentTotal: amt(current),
      verifiedPayments: verified.map((p) => p.record.identity!.externalId).sort(),
      netCaptured: net.status === "evidence_supported" ? amt(net.amount) : null,
      gatewayRefunds: amt(gatewayRefundSum), shopifyRefunds: amt(shopRefundSum),
      candidatePayments: candidates.map((l) => ({ paymentRef: byId.get(l.left.id)!.record.identity!.externalId, linkId: l.id, confidence: l.confidence })).sort((a, b) => a.paymentRef.localeCompare(b.paymentRef)),
      status, refundDiscrepancy: discrepancy, notes,
    });
  }
  const paidPayments = new Set(links.filter((l) => l.relation === "pays_for" && l.status === "verified").map((l) => l.left.id));
  const payments = usable.filter((c) => c.record.provider === "razorpay" && c.record.kind === "payment");
  const unmatched = payments.filter((p) => !paidPayments.has(p.identityId)).map((p) => ({
    paymentRef: p.record.identity!.externalId, captureStage: attr(p.record, "capture_stage"), amount: amt(val(p.record.money.amount)),
    candidateOrders: links.filter((l) => l.relation === "pays_for" && l.status === "candidate" && l.left.id === p.identityId).map((l) => byId.get(l.right.id)!.record.identity!.externalId + "@" + byId.get(l.right.id)!.record.providerAccountId).sort(),
  })).sort((a, b) => a.paymentRef.localeCompare(b.paymentRef));
  payments.forEach((p) => evidence.push(p.record));
  const unresolved = links.filter((l) => l.relation === "pays_for" && l.status === "candidate").map((l) => l.id).sort();
  return {
    orders: envelope<OrderPaymentRow>({
      metricId: "shopify_razorpay.order_to_payment", metricVersion: "1", label: "derived_metric",
      status: rows.some((r) => r.refundDiscrepancy && r.refundDiscrepancy.minor !== "0") ? "discrepancy_found" : unresolved.length ? "partial" : "evidence_supported",
      coverage: coverage(["shopify", "razorpay"]), unresolvedLinkIds: unresolved, missing: [],
      assumptions: [
        "Financial basis: Shopify current total (tax-inclusive charged amount) compared with Razorpay captured gross minus processed refunds.",
        "Only verified pays_for links count. Candidates (from a Razorpay note naming a Shopify order) are listed, never summed.",
        "Failed and authorized-only payments are not cash.",
        "Gateway capture is not a bank deposit; see settlement report.",
      ],
      method: "lib/canonical/measures.ts#netCaptured via reports.ts#orderPaymentReconciliation@1", currency: "INR", refreshedAt, rows, evidence,
    }),
    unmatchedPayments: envelope({
      metricId: "razorpay.unmatched_payments", metricVersion: "1", label: "observed_fact", status: unmatched.length ? "partial" : "evidence_supported",
      coverage: coverage(["shopify", "razorpay"]), unresolvedLinkIds: unresolved, missing: [],
      assumptions: ["A payment is unmatched until a verified pays_for link names its order. Candidate orders are shown for review."],
      method: "reports.ts#orderPaymentReconciliation@1", currency: "INR", refreshedAt, rows: unmatched, evidence: payments.map((p) => p.record),
    }),
  };
}

export type SettlementRow = {
  settlementRef: string;
  reportedAmount: Amount | null;
  credits: Amount | null;
  debits: Amount | null;
  fees: Amount | null;
  expectedFromEntries: Amount | null;
  difference: Amount | null;
  gatewayStatus: Status;
  bankReceipt: "insufficient_evidence";
  entries: number;
};

export function settlementDiscrepancies(state: DestinationState, refreshedAt: string): ReportEnvelope<SettlementRow> {
  const { usable, coverage } = context(state);
  const entries = usable.filter((c) => c.record.provider === "razorpay" && c.record.kind === "settlement_allocation");
  const evidence: NormalizedRecord[] = [];
  const rows = usable.filter((c) => c.record.provider === "razorpay" && c.record.kind === "settlement").sort((a, b) => a.record.identity!.externalId.localeCompare(b.record.identity!.externalId)).map((s): SettlementRow => {
    const mine = entries.filter((e) => e.record.providerAccountId === s.record.providerAccountId && refOf(e.record, "razorpay_settlement") === s.record.identity!.externalId);
    evidence.push(s.record, ...mine.map((m) => m.record));
    const pick = (k: string) => mine.map((m) => val(m.record.money[k]));
    const complete = mine.length > 0 && ["credit", "debit", "fee"].every((k) => pick(k).every((x) => x != null));
    const credits = complete ? sum(pick("credit") as Money[]) : null, debits = complete ? sum(pick("debit") as Money[]) : null, fees = complete ? sum(pick("fee") as Money[]) : null;
    const reported = val(s.record.money.amount);
    // Razorpay's fee already includes GST on the fee, so fee tax is not subtracted again.
    const expected = credits && debits && fees ? { ...credits, minor: credits.minor - debits.minor - fees.minor, basis: "net" as const } : null;
    const difference = expected && reported ? { minor: (reported.minor - expected.minor).toString(), currency: reported.currency } : null;
    return {
      settlementRef: s.record.identity!.externalId, reportedAmount: amt(reported), credits: amt(credits), debits: amt(debits), fees: amt(fees),
      expectedFromEntries: amt(expected), difference,
      gatewayStatus: !difference ? "insufficient_evidence" : difference.minor === "0" ? "evidence_supported" : "discrepancy_found",
      bankReceipt: "insufficient_evidence", entries: mine.length,
    };
  });
  return envelope({
    metricId: "razorpay.settlement_discrepancy", metricVersion: "1", label: "derived_metric",
    status: rows.some((r) => r.gatewayStatus === "discrepancy_found") ? "discrepancy_found" : rows.some((r) => r.gatewayStatus !== "evidence_supported") ? "partial" : "evidence_supported",
    coverage: coverage(["razorpay"]), unresolvedLinkIds: [], missing: ["bank_statement_evidence"],
    assumptions: ["Expected settlement = sum(credit) - sum(debit) - sum(fee) over the settlement's reconciliation entries.", "A gateway settlement and its UTR are not proof of a bank deposit. Bank receipt stays insufficient_evidence."],
    method: "reports.ts#settlementDiscrepancies@1", currency: "INR", refreshedAt, rows, evidence,
  });
}

// ---------------------------------------------------------------- Shopify + Shiprocket

export type CourierRow = { courier: string; shipments: number; delivered: number; rto: number; inTransit: number; cancelled: number; unknown: number; rtoRate: Ratio | null; rtoStatus: Status };

export type ShippingReport = {
  delivery: ReportEnvelope<CourierRow>;
  unresolvedShipments: ReportEnvelope<{ shipmentRef: string; account: string; stage: string; courier: string | null; shopifyOrder: string | null }>;
  codExposure: ReportEnvelope<{ shipmentRef: string; stage: string; codAmount: Amount | null; remittance: "insufficient_evidence" | "evidence_supported" | "discrepancy_found" | "not_collected"; shopifyOrder: string | null }>;
  shippingCost: ReportEnvelope<{ shipmentRef: string; freight: Amount | null; codCharges: Amount | null; rtoCharges: Amount | null; missing: string[] }>;
};

export function shippingReports(state: DestinationState, recon: ReconciliationResult, refreshedAt: string): ShippingReport {
  const { usable, coverage, byId } = context(state);
  const shipments = usable.filter((c) => c.record.provider === "shiprocket" && c.record.kind === "shipment").sort((a, b) => `${a.record.providerAccountId}${a.record.identity!.externalId}`.localeCompare(`${b.record.providerAccountId}${b.record.identity!.externalId}`));
  const shopifyOrderOf = (id: string) => {
    const l = recon.links.find((x) => x.relation === "fulfils" && x.status === "verified" && x.left.id === id && byId.get(x.right.id)?.record.provider === "shopify");
    return l ? byId.get(l.right.id)!.record.identity!.externalId : null;
  };
  const unresolvedFulfils = recon.links.filter((l) => l.relation === "fulfils" && l.status === "candidate").map((l) => l.id).sort();
  const evidence = shipments.map((s) => s.record);
  const cov = coverage(["shopify", "shiprocket"]);
  const outcome = (s: Cur) => attr(s.record, "delivery_outcome") as "delivered" | "rto" | "in_transit" | "unknown";
  const stage = (s: Cur) => attr(s.record, "stage") ?? "unknown";

  const couriers = new Map<string, Cur[]>();
  for (const s of shipments) couriers.set(attr(s.record, "courier") ?? "unknown", [...(couriers.get(attr(s.record, "courier") ?? "unknown") ?? []), s]);
  const courierRow = (courier: string, list: Cur[]): CourierRow => {
    const active = list.filter((s) => stage(s) !== "cancelled");
    const rate = rtoRate(active.map(outcome));
    return {
      courier, shipments: list.length, delivered: list.filter((s) => outcome(s) === "delivered").length, rto: list.filter((s) => outcome(s) === "rto").length,
      inTransit: active.filter((s) => outcome(s) === "in_transit").length, cancelled: list.length - active.length, unknown: list.filter((s) => outcome(s) === "unknown").length,
      rtoRate: rate.status === "evidence_supported" ? { numerator: String(rate.numerator), denominator: String(rate.denominator) } : null, rtoStatus: rate.status,
    };
  };
  const courierRows = [courierRow("ALL", shipments), ...[...couriers.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([c, l]) => courierRow(c, l))];

  const unresolved = shipments.filter((s) => !["delivered", "rto", "cancelled"].includes(stage(s))).map((s) => ({
    shipmentRef: s.record.identity!.externalId, account: s.record.providerAccountId, stage: stage(s), courier: attr(s.record, "courier"), shopifyOrder: shopifyOrderOf(s.identityId),
  }));

  const codRows = shipments.filter((s) => (attr(s.record, "payment_method") ?? "").toUpperCase() === "COD").map((s) => {
    const cod = s.record.money.cod_amount ?? { state: "missing" as const };
    // Collected only on delivery. RTO and in-flight COD has no collection to remit.
    const delivered = outcome(s) === "delivered";
    const remit = delivered ? codRemittance(cod, { state: "missing" }) : null;
    return {
      shipmentRef: s.record.identity!.externalId, stage: stage(s), codAmount: amt(val(cod)),
      remittance: remit ? remit.status : "not_collected" as const, shopifyOrder: shopifyOrderOf(s.identityId),
    };
  });
  const exposed = sum(codRows.filter((r) => r.stage === "delivered" && r.codAmount).map((r) => ({ minor: BigInt(r.codAmount!.minor), currency: r.codAmount!.currency, exponent: 2, basis: "gross" as const })));

  const costRows = shipments.map((s) => {
    const missing = ["freight", "cod_charges", "rto_charges"].filter((k) => s.record.money[k]?.state !== "value" && s.record.money[k]?.state !== "not_applicable");
    return { shipmentRef: s.record.identity!.externalId, freight: amt(val(s.record.money.freight)), codCharges: amt(val(s.record.money.cod_charges)), rtoCharges: amt(val(s.record.money.rto_charges)), missing };
  });
  const freightTotal = sum(costRows.filter((r) => r.freight).map((r) => ({ minor: BigInt(r.freight!.minor), currency: r.freight!.currency, exponent: 2, basis: "fee" as const })));
  const inr = ["Shiprocket sends no currency field. Amounts are INR per Shiprocket's domestic API documentation (coordination item C3)."];

  return {
    delivery: envelope({
      metricId: "shiprocket.delivery_performance", metricVersion: "1", label: "derived_metric", status: courierRows[0].rtoStatus,
      coverage: cov, unresolvedLinkIds: unresolvedFulfils, missing: ["delivery_duration: shipment pickup times are not in this dataset"],
      assumptions: ["RTO rate = RTO / (delivered + RTO). In-transit and unknown shipments are excluded from the denominator; cancelled bookings are excluded entirely.", "Stages come from Shiprocket status words; unrecognised words stay unknown."],
      method: "lib/canonical/measures.ts#rtoRate via reports.ts#shippingReports@1", currency: null, refreshedAt, rows: courierRows, evidence,
    }),
    unresolvedShipments: envelope({
      metricId: "shiprocket.unresolved_shipments", metricVersion: "1", label: "observed_fact", status: "evidence_supported", coverage: cov,
      unresolvedLinkIds: unresolvedFulfils, missing: [], assumptions: ["Unresolved = no delivered, RTO or cancelled stage in the latest observation."],
      method: "reports.ts#shippingReports@1", currency: null, refreshedAt, rows: unresolved, evidence,
    }),
    codExposure: envelope({
      metricId: "shiprocket.cod_exposure", metricVersion: "1", label: "derived_metric", status: codRows.some((r) => r.remittance === "insufficient_evidence") ? "insufficient_evidence" : "evidence_supported",
      coverage: cov, unresolvedLinkIds: unresolvedFulfils, missing: ["cod_remittance: not exposed by Shiprocket's shipment API; needs an authorized remittance export"],
      assumptions: [...inr, `Delivered COD awaiting remittance evidence: ${exposed ? exposed.minor.toString() : "0"} minor units. Not treated as received or as lost.`],
      method: "lib/canonical/measures.ts#codRemittance via reports.ts#shippingReports@1", currency: "INR", refreshedAt, rows: codRows, evidence,
    }),
    shippingCost: envelope({
      metricId: "shiprocket.shipping_cost", metricVersion: "1", label: "observed_fact", status: costRows.some((r) => r.missing.length) ? "partial" : "evidence_supported",
      coverage: cov, unresolvedLinkIds: [], missing: costRows.filter((r) => r.missing.includes("freight")).map((r) => `freight:${r.shipmentRef}`),
      assumptions: [...inr, `Reported freight total ${freightTotal ? freightTotal.minor.toString() : "0"} minor units over shipments that state it. Missing freight is not zero.`, "Charges are as Shiprocket reported them per shipment, not an invoice. Weight disputes are not applied."],
      method: "reports.ts#shippingReports@1", currency: "INR", refreshedAt, rows: costRows, evidence,
    }),
  };
}
