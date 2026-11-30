import type { Presence } from "./presence";
import type { Money, Quantity } from "./money";

export const QUANTITY_KINDS = [
  "physical",
  "recorded",
  "accounting",
  "available_to_sell",
  "reserved",
  "committed",
  "in_transit",
  "incoming",
  "damaged",
  "quality_control",
  "safety_stock",
] as const;
export type QuantityKind = (typeof QUANTITY_KINDS)[number];

const SHOPIFY_QUANTITIES: Record<string, QuantityKind> = {
  on_hand: "recorded",
  available: "available_to_sell",
  committed: "committed",
  reserved: "reserved",
  incoming: "incoming",
  damaged: "damaged",
  safety_stock: "safety_stock",
  quality_control: "quality_control",
};

/** Shopify on_hand is that app's recorded quantity, not a warehouse count. */
export function mapSourceQuantity(provider: string, sourceName: string):
  | { mapped: true; kind: QuantityKind }
  | { mapped: false; reason: "unmapped_preserved"; sourceName: string } {
  if (provider === "shopify" && SHOPIFY_QUANTITIES[sourceName]) return { mapped: true, kind: SHOPIFY_QUANTITIES[sourceName] };
  if (provider === "tally" && (sourceName === "closing_stock" || sourceName === "closing")) return { mapped: true, kind: "accounting" };
  if (provider === "threadflo" && sourceName === "on_hand_custody") return { mapped: true, kind: "physical" };
  if (provider === "warehouse_count" && sourceName === "count") return { mapped: true, kind: "physical" };
  return { mapped: false, reason: "unmapped_preserved", sourceName };
}

export type QuantityObservation = {
  businessId: string;
  variantRef: string;
  locationRef: string;
  kind: QuantityKind;
  quantity: Quantity;
  source: string;
  observedAt: string;
};

export function compareQuantityObservations(rows: QuantityObservation[]): Array<{
  variantRef: string;
  locationRef: string;
  kind: QuantityKind;
  status: "agreement" | "ordered" | "conflict";
  currentQuantity: string | null;
  quantities: string[];
}> {
  const groups = new Map<string, QuantityObservation[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.businessId, row.variantRef, row.locationRef, row.kind, row.quantity.unit, row.quantity.scale]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((group) => {
    const timed = group.filter((row) => row.observedAt);
    const winnerTime = timed.map((row) => row.observedAt).sort().at(-1) ?? null;
    const currentRows = winnerTime ? group.filter((row) => row.observedAt === winnerTime) : group;
    const currentAmounts = new Set(currentRows.map((row) => row.quantity.amount.toString()));
    const status = currentAmounts.size > 1 ? "conflict" : winnerTime && group.some((row) => row.observedAt !== winnerTime) ? "ordered" : "agreement";
    return {
      variantRef: group[0].variantRef,
      locationRef: group[0].locationRef,
      kind: group[0].kind,
      status,
      currentQuantity: currentAmounts.size === 1 ? [...currentAmounts][0] : null,
      quantities: [...currentAmounts],
    };
  });
}

export type TrackingMode = "serialized" | "quantity" | "batch";

export function trackingModeForLegacyKind(kind: "legacy_serial" | "legacy_lot" | "variant_quantity"): TrackingMode {
  return kind === "legacy_serial" ? "serialized" : "quantity";
}

export const SERIALIZED_GUARANTEES = [
  "permanent_barcode_identity",
  "exact_piece_custody",
  "sale_return_integrity",
  "movement_history",
  "reservation",
  "transfer",
  "production_handover",
] as const;

export function assertSerializedUnit(unit: { permanentBarcode: string | null; quantity: Quantity }): void {
  if (!unit.permanentBarcode) throw new Error("permanent_barcode_required");
  if (unit.quantity.unit !== "pcs" || unit.quantity.scale !== 0) throw new Error("serialized_unit_invalid");
  if (unit.quantity.amount !== 0n && unit.quantity.amount !== 1n) throw new Error("serialized_quantity_invalid");
}

export function transitionTrackingMode(from: TrackingMode, to: TrackingMode, onHand: bigint):
  | { ok: true; changed: boolean; inventsPieceIdentities: false }
  | { ok: false; reason: "stock_on_hand" } {
  if (typeof onHand !== "bigint") throw new Error("quantity_must_be_bigint");
  if (from === to) return { ok: true, changed: false, inventsPieceIdentities: false };
  if (onHand !== 0n) return { ok: false, reason: "stock_on_hand" };
  return { ok: true, changed: true, inventsPieceIdentities: false };
}

/** A catalogue link is identity only. It never creates operational stock. */
export function linkCatalogueEntry(input: { adoptionApproved: boolean }): {
  inventoryUnitsCreated: 0;
  operationalLedgerMutated: false;
  link: "identity_only";
  adoptionStillRequired: boolean;
} {
  return {
    inventoryUnitsCreated: 0,
    operationalLedgerMutated: false,
    link: "identity_only",
    adoptionStillRequired: !input.adoptionApproved,
  };
}

export type SalesEvidence = { id: string; role: "atomic" | "summary"; amountMinor: bigint };

/** A summary voucher is not added on top of the atomic records it summarizes. Unlinked overlap refuses a total. */
export function combineSalesEvidence(records: SalesEvidence[], summarizedAtomicIds: string[] | null):
  | { status: "evidence_supported"; totalMinor: bigint; countedIds: string[] }
  | { status: "insufficient_evidence"; reason: "overlapping_unreconciled" } {
  const atomics = records.filter((record) => record.role === "atomic");
  const summaries = records.filter((record) => record.role === "summary");
  if (summaries.length && atomics.length && summarizedAtomicIds == null) {
    return { status: "insufficient_evidence", reason: "overlapping_unreconciled" };
  }
  if (summarizedAtomicIds) {
    const covered = new Set(summarizedAtomicIds);
    if (atomics.some((record) => !covered.has(record.id))) {
      return { status: "insufficient_evidence", reason: "overlapping_unreconciled" };
    }
    return { status: "evidence_supported", totalMinor: atomics.reduce((sum, record) => sum + record.amountMinor, 0n), countedIds: atomics.map((record) => record.id) };
  }
  const chosen = atomics.length ? atomics : summaries;
  return { status: "evidence_supported", totalMinor: chosen.reduce((sum, record) => sum + record.amountMinor, 0n), countedIds: chosen.map((record) => record.id) };
}

export function taxExclusiveSales(input: {
  basis: "tax_inclusive" | "tax_exclusive" | "unknown" | "not_applicable";
  total: Presence<Money>;
  tax: Presence<Money>;
  discountAlreadyInTotal: Presence<Money>;
}): { status: "evidence_supported"; amount: Money; discountSubtracted: false } | { status: "insufficient_evidence"; reason: string } {
  if (input.basis === "unknown" || input.basis === "not_applicable") return { status: "insufficient_evidence", reason: "financial_basis_unresolved" };
  if (input.discountAlreadyInTotal.state === "value" && input.discountAlreadyInTotal.value.minor < 0n) {
    return { status: "insufficient_evidence", reason: "discount_sign" };
  }
  if (input.total.state !== "value") return { status: "insufficient_evidence", reason: `total_${input.total.state}` };
  if (input.basis === "tax_exclusive") return { status: "evidence_supported", amount: input.total.value, discountSubtracted: false };
  if (input.tax.state !== "value") return { status: "insufficient_evidence", reason: `tax_${input.tax.state}` };
  if (input.total.value.currency !== input.tax.value.currency || input.total.value.exponent !== input.tax.value.exponent) {
    return { status: "insufficient_evidence", reason: "money_dimension_mismatch" };
  }
  return {
    status: "evidence_supported",
    amount: { ...input.total.value, minor: input.total.value.minor - input.tax.value.minor, basis: "net" },
    discountSubtracted: false,
  };
}

export type MoneyMovement = {
  id: string;
  kind: "capture" | "refund" | "chargeback";
  status: "captured" | "failed" | "pending";
  amount: Money;
};

export function netCaptured(movements: MoneyMovement[]):
  | { status: "evidence_supported"; amount: Money; countedIds: string[] }
  | { status: "insufficient_evidence"; reason: string } {
  const ids = new Set<string>();
  for (const movement of movements) {
    if (ids.has(movement.id)) return { status: "insufficient_evidence", reason: "duplicate_money_identity" };
    ids.add(movement.id);
  }
  const captured = movements.filter((movement) => movement.kind === "capture" && movement.status === "captured");
  if (!captured.length) return { status: "insufficient_evidence", reason: "no_captured_payment" };
  let net = captured.reduce((sum, movement) => sum + movement.amount.minor, 0n);
  const currency = captured[0].amount.currency;
  const exponent = captured[0].amount.exponent;
  for (const movement of movements) {
    if (movement.status === "failed" || movement.status === "pending") continue;
    if (movement.amount.currency !== currency || movement.amount.exponent !== exponent) {
      return { status: "insufficient_evidence", reason: "money_dimension_mismatch" };
    }
    if (movement.kind === "refund" || movement.kind === "chargeback") net -= movement.amount.minor;
  }
  return { status: "evidence_supported", amount: { minor: net, currency, exponent, basis: "net" }, countedIds: [...ids] };
}

export function contributionMargin(input: {
  netRevenueExclusive: Presence<Money>;
  cogs: Presence<Money>;
  gatewayFee: Presence<Money>;
  feeTax: Presence<Money>;
  freight: Presence<Money>;
  adSpend: Presence<Money>;
}): { status: "evidence_supported" | "partial" | "insufficient_evidence"; amount?: Money; missing: string[]; adsAllocated: false } {
  const missing: string[] = [];
  const parts = [
    ["net_revenue", input.netRevenueExclusive],
    ["cogs", input.cogs],
    ["gateway_fee", input.gatewayFee],
    ["fee_tax", input.feeTax],
    ["freight", input.freight],
  ] as const;
  for (const [name, presence] of parts) if (presence.state !== "value") missing.push(name);
  if (input.netRevenueExclusive.state !== "value" || input.cogs.state !== "value") {
    return { status: "insufficient_evidence", missing, adsAllocated: false };
  }
  let minor = input.netRevenueExclusive.value.minor - input.cogs.value.minor;
  if (input.gatewayFee.state === "value") minor -= input.gatewayFee.value.minor;
  if (input.feeTax.state === "value") minor -= input.feeTax.value.minor;
  if (input.freight.state === "value") minor -= input.freight.value.minor;
  void input.adSpend;
  const unresolved = missing.filter((name) => name !== "net_revenue" && name !== "cogs");
  return {
    status: unresolved.length ? "partial" : "evidence_supported",
    amount: { ...input.netRevenueExclusive.value, minor, basis: "net" },
    missing: unresolved,
    adsAllocated: false,
  };
}

export function daysOfCover(available: Presence<Quantity>, unitsSold: Presence<Quantity>, days: number):
  | { status: "evidence_supported"; cover: { numerator: bigint; denominator: bigint } | "no_outbound_sales" }
  | { status: "insufficient_evidence"; reason: string } {
  if (!Number.isInteger(days) || days <= 0) return { status: "insufficient_evidence", reason: "window_invalid" };
  if (available.state !== "value") return { status: "insufficient_evidence", reason: `available_${available.state}` };
  if (unitsSold.state !== "value") return { status: "insufficient_evidence", reason: `units_sold_${unitsSold.state}` };
  if (available.value.unit !== unitsSold.value.unit || available.value.scale !== unitsSold.value.scale) {
    return { status: "insufficient_evidence", reason: "quantity_dimension_mismatch" };
  }
  if (unitsSold.value.amount === 0n) return { status: "evidence_supported", cover: "no_outbound_sales" };
  return { status: "evidence_supported", cover: { numerator: available.value.amount * BigInt(days), denominator: unitsSold.value.amount } };
}

export function rtoRate(statuses: Array<"delivered" | "rto" | "in_transit" | "unknown">):
  | { status: "evidence_supported"; numerator: number; denominator: number; excluded: number }
  | { status: "insufficient_evidence"; reason: "no_terminal_outcome" } {
  const delivered = statuses.filter((status) => status === "delivered").length;
  const rto = statuses.filter((status) => status === "rto").length;
  const excluded = statuses.length - delivered - rto;
  if (delivered + rto === 0) return { status: "insufficient_evidence", reason: "no_terminal_outcome" };
  return { status: "evidence_supported", numerator: rto, denominator: delivered + rto, excluded };
}

export function blendedMer(revenue: Presence<Money>, spend: Presence<Money>):
  | { status: "evidence_supported"; numerator: bigint; denominator: bigint; label: "derived_metric" }
  | { status: "insufficient_evidence"; reason: string } {
  if (revenue.state !== "value") return { status: "insufficient_evidence", reason: `revenue_${revenue.state}` };
  if (spend.state !== "value") return { status: "insufficient_evidence", reason: `spend_${spend.state}` };
  if (spend.value.minor === 0n) return { status: "insufficient_evidence", reason: "spend_explicit_zero" };
  if (revenue.value.currency !== spend.value.currency) return { status: "insufficient_evidence", reason: "currency_mismatch" };
  return { status: "evidence_supported", numerator: revenue.value.minor, denominator: spend.value.minor, label: "derived_metric" };
}

export function codRemittance(collected: Presence<Money>, remitted: Presence<Money>):
  | { status: "evidence_supported" | "discrepancy_found"; unremittedMinor: bigint }
  | { status: "insufficient_evidence"; reason: string } {
  if (collected.state !== "value") return { status: "insufficient_evidence", reason: `collected_${collected.state}` };
  if (remitted.state !== "value") return { status: "insufficient_evidence", reason: `remitted_${remitted.state}` };
  const unremitted = collected.value.minor - remitted.value.minor;
  return unremitted < 0n
    ? { status: "discrepancy_found", unremittedMinor: unremitted }
    : { status: "evidence_supported", unremittedMinor: unremitted };
}

export function repeatPurchase(orders: Array<{ customerKey: string | null }>): {
  status: "evidence_supported" | "insufficient_evidence";
  identifiedCustomers: number;
  repeatCustomers: number;
  unidentifiedOrders: number;
  numerator: number;
  denominator: number;
} {
  const counts = new Map<string, number>();
  let unidentifiedOrders = 0;
  for (const order of orders) {
    if (!order.customerKey) {
      unidentifiedOrders += 1;
      continue;
    }
    counts.set(order.customerKey, (counts.get(order.customerKey) ?? 0) + 1);
  }
  const identifiedCustomers = counts.size;
  const repeatCustomers = [...counts.values()].filter((count) => count >= 2).length;
  return {
    status: identifiedCustomers ? "evidence_supported" : "insufficient_evidence",
    identifiedCustomers,
    repeatCustomers,
    unidentifiedOrders,
    numerator: repeatCustomers,
    denominator: identifiedCustomers,
  };
}

