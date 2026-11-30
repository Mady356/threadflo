/** Executable synthetic evidence analyses. Never connects to a provider or database. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { changedPaths, payloadHash } from "../../lib/research/json";
import { maskPayload } from "../../lib/research/sensitive";
import {
  logisticsFixtures as f, refKey, originalDocumentBytes, originalDocumentChecksum, makeExplorerLogisticsRecords,
  shiprocketFinancialScope, delhiveryFinancialScope, type FinancialScope, type Shipment, type Charge,
} from "./fixtures/logistics/index";

/** INR decimal strings -> exact paise. Floats/exponents/missing currency are not accepted. */
export function paise(value: string): bigint {
  if (!/^-?\d+\.\d{2}$/.test(value)) throw new Error(`Not an exact two-decimal monetary value: ${value}`);
  const negative = value.startsWith("-");
  const [whole, fraction] = value.replace(/^-/, "").split(".");
  const result = BigInt(whole) * BigInt(100) + BigInt(fraction);
  return negative ? -result : result;
}
export function money(value: bigint): string {
  const abs = value < BigInt(0) ? -value : value;
  return `${value < BigInt(0) ? "-" : ""}${abs / BigInt(100)}.${String(abs % BigInt(100)).padStart(2, "0")}`;
}
const sum = (rows: { amount: string }[]) => rows.reduce((total, row) => total + paise(row.amount), BigInt(0));
const merchantShipments = () => f.shipments.filter(s => s.tenant === "merchant-a");
const scopeKey = (scope: FinancialScope) => JSON.stringify([scope.tenant, scope.provider, scope.account]);
const financialKey = (row: FinancialScope & { id: string }) => JSON.stringify([row.tenant, row.provider, row.account, row.id]);
/** Select one explicit financial account; repeated identical observations are not duplicate charges. */
export function financialRowsForScope<T extends FinancialScope & { id: string }>(rows: T[], scope: FinancialScope): T[] {
  if (!scope?.tenant || !scope.provider || !scope.account) throw new Error("Explicit tenant/provider/account scope required");
  const unique = new Map<string, T>();
  for (const row of rows) {
    if (scopeKey(row) !== scopeKey(scope)) continue;
    const shipment = (row as T & { shipment?: FinancialScope }).shipment;
    if (shipment && scopeKey(shipment) !== scopeKey(scope)) throw new Error("Financial row and shipment scope conflict");
    const key = financialKey(row);
    const prior = unique.get(key);
    if (prior && payloadHash(prior) !== payloadHash(row)) throw new Error(`Conflicting financial observations for ${key}; review required`);
    unique.set(key, row);
  }
  return [...unique.values()];
}

/** Comparison candidates only. No returned candidate is an adopted identity link. */
export function overlapCandidates(shipments: Shipment[]) {
  const groups = new Map<string, Shipment[]>();
  for (const s of shipments) {
    if (!s.awb) continue;
    const key = JSON.stringify([s.tenant, s.carrier.toLowerCase(), s.awb]);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.entries()].filter(([, members]) => new Set(members.map(s => s.provider)).size > 1).map(([key, members]) => ({
    key, members: members.map(refKey), status: members.length === 2 ? "review_candidate" : "ambiguous",
    adopted: false,
  }));
}
/** Classify source-billed charges separately from estimates and underlying carrier evidence; no accounting adoption. */
export function freightEvidence(rows: Charge[], scope: FinancialScope) {
  const scoped = financialRowsForScope(rows, scope);
  const billed = scoped.filter(c => c.stage === "billed");
  const estimates = scoped.filter(c => c.stage === "estimate");
  const underlying = scoped.filter(c => c.stage === "underlying_carrier_evidence");
  return {
    scope,
    billedAmount: money(sum(billed)), estimatedAmount: money(sum(estimates)),
    carrierEvidenceAmount: money(sum(underlying)),
    grossDisputedChargeAmount: money(sum(billed.filter(c => c.status === "pending_dispute"))),
    unallocatedAmount: money(sum(billed.filter(c => !c.shipment))),
    billedChargeKeys: billed.map(financialKey), excludedUnderlyingChargeKeys: underlying.map(financialKey),
    currency: "INR", accountingPosted: false,
  };
}

type Result = { id: string; experiment: string; classification: "synthetic_verified"; status: "PASS"; evidence: unknown; liveEvidence: "unavailable"; limitations: string[] };
export function runLogisticsExperiments() {
  const results: Result[] = [];
  const record = (id: string, experiment: string, evidence: unknown, limitations: string[]) => results.push({ id, experiment, classification: "synthetic_verified", status: "PASS", evidence, liveEvidence: "unavailable", limitations });
  const byRef = new Map(f.shipments.map(s => [refKey(s), s]));
  const a = merchantShipments();
  const srCharges = financialRowsForScope(f.charges, shiprocketFinancialScope);

  // E01. Composite native identities survive merchant/account/id collisions.
  assert.equal(byRef.size, f.shipments.length);
  const collisions = f.shipments.filter(s => s.id === "s1");
  assert.equal(collisions.length, 2);
  assert.notEqual(refKey(collisions[0]), refKey(collisions[1]));
  assert.equal(a.filter(s => s.awb).length, a.length - 1);
  const exportA = makeExplorerLogisticsRecords("merchant-a");
  const exportB = makeExplorerLogisticsRecords("merchant-b");
  assert(exportA.every(row => row.tenant === "merchant-a"));
  assert.equal(exportB.length, 1);
  assert.equal(exportB[0].tenant, "merchant-b");
  assert.equal(makeExplorerLogisticsRecords("unknown-merchant").length, 0);
  assert.equal(exportA.length + exportB.length, makeExplorerLogisticsRecords().length);
  assert(exportA.some(row => row.dataset === "wallet"));
  assert(exportA.some(row => row.dataset === "documents"));
  record("E01", "Native shipment/AWB/account identity", {
    rows: f.shipments.length, uniqueScopedIdentities: byRef.size, merchantA: a.length,
    explorerExportRowsByMerchant: { "merchant-a": exportA.length, "merchant-b": exportB.length },
    awbPresent: a.filter(s => s.awb).length, missingAwb: a.filter(s => !s.awb).map(refKey),
    reusedNativeIdAcrossMerchants: collisions.map(refKey), identityFields: ["tenant", "provider", "account", "id"],
  }, ["AWB is a carrier-scoped comparison reference, not a universal native record ID.", "Unbooked shipments may have no AWB; no merchant identity is inferred from a tracking number."]);

  // E02. Shopify order refs are scoped by shop; order refs do not collapse parcels.
  const linked = a.filter(s => s.channelOrderId && s.channelAccount);
  const channelGroups = new Map<string, Shipment[]>();
  linked.forEach(s => {
    const key = JSON.stringify([s.tenant, s.channel, s.channelAccount, s.channelOrderId]);
    channelGroups.set(key, [...(channelGroups.get(key) ?? []), s]);
  });
  const splitOrder = [...channelGroups.values()].find(g => g.some(s => s.id === "s1"))!;
  assert.deepEqual(splitOrder.map(s => s.id), ["s1", "s2"]);
  assert.equal(splitOrder[0].channelOrderId, "gid://shopify/Order/9007199254740993123");
  record("E02", "Shopify and other channel order linkage", {
    eligibleRows: a.length, channelReferencePresent: linked.length, channelScopes: [...new Set(linked.map(s => `${s.channel}:${s.channelAccount}`))],
    splitOrderReferences: splitOrder.map(s => ({ id: s.id, orderId: s.orderId, channelOrderId: s.channelOrderId, parcelId: s.parcelId })),
  }, ["Native channel references are evidence of a link; matching display order numbers alone is insufficient.", "A channel order reference does not establish product/piece mapping or a new Threadflo sale."]);

  // E03. Keep raw evidence and distinguish a pair candidate from an ambiguous three-way collision.
  const overlaps = overlapCandidates(f.shipments);
  assert.equal(overlaps.length, 2);
  assert.equal(overlaps.filter(o => o.status === "ambiguous").length, 1);
  assert(overlaps.every(o => !o.adopted));
  const deliveryEvidence = a.filter(s => s.direction === "forward" && s.status === "delivered");
  const deliveredPairs = overlaps.filter(o => o.status === "review_candidate" && o.members.every(k => deliveryEvidence.some(s => refKey(s) === k)));
  assert.equal(deliveredPairs.length, 1);
  record("E03", "Shiprocket-to-Delhivery overlap", {
    comparisonCandidates: overlaps, rawForwardDeliveredEvidenceRows: deliveryEvidence.length,
    possibleDistinctDeliveredParcels: { minimum: deliveryEvidence.length - deliveredPairs.length, maximum: deliveryEvidence.length },
    adoptedLinks: 0, operationalDeliveryCount: "not_created",
    overlappingChargeRows: f.charges.filter(c => c.overlapsCharge).map(c => ({ id: c.id, overlap: c.overlapsCharge })),
  }, ["The range is an evidence bound, not a counted customer-delivery KPI.", "Even a unique AWB pair requires authorized identity review; ambiguous reuse remains unresolved.", "Underlying carrier costs may differ from aggregator billed costs and are not additive merchant expense."]);

  // E04. Sorting is a derived view; repeated, corrected and delayed observations remain intact.
  const observed = f.events.filter(e => refKey(e.shipment) === refKey(a.find(s => s.id === "s1" && s.provider === "shiprocket")!));
  const sorted = observed.map((e, sourceIndex) => ({ ...e, sourceIndex })).sort((x, y) => x.eventAt.localeCompare(y.eventAt) || x.sourceIndex - y.sourceIndex);
  const fingerprint = (e: typeof observed[number]) => JSON.stringify([e.nativeCode, e.eventAt, e.region]);
  const repeated = observed.length - new Set(observed.map(fingerprint)).size;
  assert.equal(repeated, 1);
  assert.equal(observed.filter(e => e.correctionOf).length, 1);
  assert.equal(sorted.length, observed.length);
  assert(!observed.some(e => e.category === "booked"));
  assert.notEqual(observed[1].observation, sorted[1].observation);
  record("E04", "Available shipment lifecycle reconstruction", {
    observedScans: observed.length, duplicateScansPreserved: repeated, correctionsPreserved: observed.filter(e => e.correctionOf),
    sourceOrder: observed.map(e => e.observation), chronologicalView: sorted.map(e => ({ observation: e.observation, nativeCode: e.nativeCode, eventAt: e.eventAt, retrievedAt: e.retrievedAt })),
    unobservedStages: ["booking", "assignment", "collection", "dispatch"], inferredScans: 0,
  }, ["Native timestamp timezone/meaning requires provider-specific validation; these fixtures use explicit UTC.", "No missing lifecycle stage is invented. Source order and chronological presentation are different facts."]);

  // E05. An order has two native parcels, one delivered and one still in transit.
  const parcels = a.filter(s => s.orderId === "order-split");
  assert.equal(new Set(parcels.map(s => s.parcelId)).size, 2);
  assert.equal(parcels.filter(s => s.status === "delivered").length, 1);
  record("E05", "Split shipments and multiple parcels", {
    orderId: "order-split", parcelCount: parcels.length,
    parcels: parcels.map(s => ({ shipment: refKey(s), parcel: s.parcelId, awb: s.awb, status: s.status, products: s.products })),
    allParcelsDelivered: parcels.every(s => s.status === "delivered"),
  }, ["Order-level delivered flags cannot replace per-parcel evidence.", "Product/SKU references do not identify physical Threadflo pieces."]);

  // E06. Stratified descriptions within one booking source avoid overlap double counting.
  const performanceCohort = a.filter(s => s.provider === "shiprocket" && s.direction === "forward" && s.status !== "cancelled");
  const strata = new Map<string, Shipment[]>();
  performanceCohort.forEach(s => {
    const k = `${s.service}|${s.region}`;
    strata.set(k, [...(strata.get(k) ?? []), s]);
  });
  const performance = [...strata].map(([stratum, members]) => {
    const durations: number[] = [];
    for (const s of members.filter(x => x.status === "delivered")) {
      const scans = f.events.filter(e => refKey(e.shipment) === refKey(s));
      const pickup = scans.find(e => e.category === "picked_up");
      const deliveries = scans.filter(e => e.category === "delivered");
      const uncorrected = deliveries.filter(e => !deliveries.some(d => d.correctionOf === e.observation));
      const delivery = uncorrected.sort((x, y) => x.eventAt.localeCompare(y.eventAt))[0];
      if (pickup && delivery) durations.push((Date.parse(delivery.eventAt) - Date.parse(pickup.eventAt)) / 86_400_000);
    }
    return { stratum, n: members.length, delivered: members.filter(s => s.status === "delivered").length,
      open: members.filter(s => s.status === "in_transit").length, rto: members.filter(s => s.status === "rto_delivered").length,
      lost: members.filter(s => s.status === "lost").length, observedDurationN: durations.length,
      meanObservedDeliveryDays: durations.length ? durations.reduce((x, y) => x + y, 0) / durations.length : null };
  });
  assert.equal(performance.reduce((n, p) => n + p.n, 0), performanceCohort.length);
  assert.equal(performance.find(p => p.stratum === "express|Delhi")?.meanObservedDeliveryDays, 1);
  record("E06", "Delivery performance by service and region", {
    sourceCohort: "merchant-a / Shiprocket forward shipments with assigned, non-cancelled evidence", strata: performance,
    rankingOrRecommendation: "none",
  }, ["Synthetic convenience sample; sample sizes are too small for inference.", "Case mix differs by service, region, COD/prepaid, parcel weight, carrier and observation horizon.", "Open cases are right-censored; delivered-only durations are not an unbiased service comparison. No courier recommendation or predictive model."]);

  // E07. Courier assertions are not independent customer-behaviour facts.
  const outcomes = Object.fromEntries([...new Set(f.ndrs.map(n => n.outcome))].map(k => [k, f.ndrs.filter(n => n.outcome === k).length]));
  const attempts = f.ndrs.reduce((n, r) => n + r.attempts.length, 0);
  assert.equal(attempts, 3);
  assert(f.ndrs.every(n => n.sourceClaim && !n.independentlyVerified));
  record("E07", "NDR reasons and reattempt outcomes", { reports: f.ndrs.length, reasonClaims: f.ndrs.map(n => ({ reason: n.reason, sourceClaim: true, independentlyVerified: false, outcome: n.outcome, attempts: n.attempts.length })), observedAttempts: attempts, outcomes },
    ["A refusal/unavailability claim remains attributed to the provider. An empty attempt list does not mean no delivery attempt occurred.", "No NDR action or customer-contact automation is executed."]);

  // E08. RTO and after-delivery customer returns have different observed prerequisites.
  const reverse = a.filter(s => ["rto", "customer_return"].includes(s.direction));
  const returnEvidence = reverse.map(s => {
    const parent = s.original && byRef.get(refKey(s.original));
    const parentDelivery = parent && f.events.some(e => refKey(e.shipment) === refKey(parent) && e.category === "delivered");
    return { shipment: refKey(s), category: s.direction, parent: parent && refKey(parent), parentDeliveryObserved: !!parentDelivery, courierReturnDelivered: ["rto_delivered", "return_delivered"].includes(s.status), saleableInventoryEffect: "none", physicalReceiptVerified: false, qcVerified: false };
  });
  assert.equal(returnEvidence.find(r => r.category === "rto")?.parentDeliveryObserved, false);
  assert.equal(returnEvidence.find(r => r.category === "customer_return")?.parentDeliveryObserved, true);
  assert(returnEvidence.every(r => r.saleableInventoryEffect === "none"));
  record("E08", "RTO versus customer-return reconstruction", returnEvidence,
    ["Courier delivery to a return address does not verify merchant physical receipt, QC, ownership or saleability.", "Missing parent-delivery evidence alone cannot classify an unknown return as RTO; explicit relationship/direction evidence is also required."]);

  // E09. Reverse/replacement edges are native-source evidence, never order-ID guesses.
  const relationships = a.filter(s => s.original || s.replaces).map(s => ({ shipment: refKey(s), direction: s.direction, original: s.original ? refKey(s.original) : null, replaces: s.replaces ? refKey(s.replaces) : null }));
  assert.equal(relationships.length, 3);
  assert(relationships.every(r => r.original && byRef.has(r.original)));
  assert.equal(relationships.filter(r => r.replaces).length, 1);
  record("E09", "Reverse and replacement relationships", { relationships, orphanReferences: relationships.filter(r => r.original && !byRef.has(r.original)) },
    ["Explicit synthetic export links demonstrate representation only; individual provider API links may be unavailable.", "Exchange and replacement charges/deliveries retain independent identities; they do not create additional original sales."]);

  // E10. Exact decimal amounts, separate stages, unallocated fees and disputed amounts.
  const freightByAccount = [shiprocketFinancialScope, delhiveryFinancialScope].map(scope => freightEvidence(f.charges, scope));
  const freight = freightByAccount[0];
  const cohortBilled = freightByAccount.reduce((n, account) => n + paise(account.billedAmount), BigInt(0));
  const s1estimate = sum(srCharges.filter(c => c.shipment?.id === "s1" && c.kind === "forward_freight" && c.stage === "estimate"));
  const s1billed = sum(srCharges.filter(c => c.shipment?.id === "s1" && c.kind === "forward_freight" && c.stage === "billed"));
  assert.equal(money(s1billed - s1estimate), "10.00");
  assert.equal(freight.billedAmount, "441.80");
  assert.equal(money(cohortBilled), "541.80");
  assert.equal(freight.unallocatedAmount, "7.00");
  assert.equal(freightByAccount[1].excludedUnderlyingChargeKeys.length, 1);
  const repeatedCharge = srCharges.find(c => c.id === "freight-s1")!;
  assert.equal(freightEvidence([repeatedCharge, { ...repeatedCharge }], shiprocketFinancialScope).billedAmount, "90.00");
  assert.throws(() => freightEvidence([repeatedCharge, { ...repeatedCharge, amount: "91.00" }], shiprocketFinancialScope), /Conflicting financial observations/);
  const foreignCharge: Charge = { ...repeatedCharge, tenant: "merchant-b", account: "sr-b", shipment: { ...repeatedCharge.shipment!, tenant: "merchant-b", account: "sr-b" }, amount: "900.00" };
  assert.equal(freightEvidence([repeatedCharge, foreignCharge], shiprocketFinancialScope).billedAmount, "90.00");
  assert.equal(freightEvidence([repeatedCharge, foreignCharge], { tenant: "merchant-b", provider: "shiprocket", account: "sr-b" }).billedAmount, "900.00");
  assert.throws(() => paise("1e3"));
  assert.equal(money(paise("9007199254740993.99") + BigInt(1)), "9007199254740994.00");
  record("E10", "Estimated versus actual freight", { byAccount: freightByAccount, syntheticMerchantACohortBilledEvidence: money(cohortBilled), repeatedIdenticalChargeCountedOnce: true, conflictingChargeRequiresReview: true, foreignMerchantCollisionExcluded: true, s1EstimatedForwardFreight: money(s1estimate), s1BilledForwardFreight: money(s1billed), s1Difference: money(s1billed - s1estimate), byKindScope: shiprocketFinancialScope, byKind: Object.fromEntries([...new Set(srCharges.map(c => c.kind))].map(kind => [kind, money(sum(srCharges.filter(c => c.kind === kind && c.stage === "billed")))])) },
    ["Billed-source evidence is not posted accounting expense. Tax treatment and accounting recognition remain undecided.", "Invoices and their charge rows are documentary and line evidence of the same liability; never add invoice totals again.", "Unallocated account fees are not attributed to a shipment without a supported reference. Pending disputes remain visible."]);

  // E11. Charged weight is a provider assertion. A partial credit is not full resolution.
  const disputes = f.weightDisputes.map(d => {
    const accountCharges = financialRowsForScope(f.charges, d.shipment);
    const adjustment = accountCharges.find(c => c.id === d.adjustmentCharge);
    const credit = "credit" in d ? accountCharges.find(c => c.id === d.credit) : undefined;
    return { id: d.id, shipment: refKey(d.shipment), declaredKg: d.declaredKg, assessedKg: d.assessedKg,
      assessedDimensionsCm: d.assessedDimensionsCm, divisor: d.divisor, providerVolumetricKg: d.providerVolumetricKg,
      chargedKg: d.chargedKg, charge: adjustment?.amount ?? null, credit: credit?.amount ?? null,
      netAdjustment: adjustment ? money(paise(adjustment.amount) + (credit ? paise(credit.amount) : BigInt(0))) : null,
      resolution: d.resolution, evidenceDocument: d.evidenceDocument };
  });
  assert.equal(disputes[0].netAdjustment, "15.00");
  assert.equal(disputes[1].assessedKg, null);
  record("E11", "Weight discrepancies and dispute outcomes", disputes,
    ["Weight units, rounding slabs, dimensional divisor and carrier service must be verified before recalculating chargeable weight.", "Assessed dimensions/weight and dispute documents may be missing. A dispute status does not prove a bank refund."]);

  // E12. Collection, remittance allocation, processed payout, UTR and bank receipt remain distinct.
  const collectionPool = [...f.codCollections, { ...f.codCollections[0], tenant: "merchant-b", account: "sr-b", shipment: { ...f.codCollections[0].shipment, tenant: "merchant-b", account: "sr-b" }, collected: "9000.00" }];
  const remittancePool = [...f.remittances, { ...f.remittances[0], tenant: "merchant-b", account: "sr-b", allocations: [{ ...f.remittances[0].allocations[0], gross: "9000.00", deductions: "0.00", deductionChargeIds: [], net: "9000.00" }] }];
  assert.equal(financialRowsForScope(collectionPool, shiprocketFinancialScope).length, f.codCollections.length);
  assert.equal(financialRowsForScope(remittancePool, shiprocketFinancialScope).length, f.remittances.length);
  const cod = financialRowsForScope(collectionPool, shiprocketFinancialScope).map(c => {
    const accountRemittances = financialRowsForScope(remittancePool, c);
    const accountCharges = financialRowsForScope(f.charges, c);
    const allocations = accountRemittances.flatMap(r => r.allocations.filter(x => x.collectionId === c.id).map(x => ({ ...x, batch: financialKey(r), status: r.status, utr: r.utr, bankReceiptVerified: r.bankReceiptVerified })));
    allocations.forEach(x => {
      assert.equal(paise(x.gross) - paise(x.deductions), paise(x.net));
      assert.equal(sum(accountCharges.filter(charge => x.deductionChargeIds.includes(charge.id))), paise(x.deductions));
    });
    const processed = allocations.filter(x => x.status === "processed");
    const grossProcessed = processed.reduce((n, x) => n + paise(x.gross), BigInt(0));
    const scheduled = allocations.filter(x => x.status === "pending").reduce((n, x) => n + paise(x.gross), BigInt(0));
    const unallocated = paise(c.collected) - allocations.reduce((n, x) => n + paise(x.gross), BigInt(0));
    assert(unallocated >= BigInt(0));
    return { collection: financialKey(c), shipment: refKey(c.shipment), orderValue: c.orderValue, reportedCollected: c.collected,
      processedGross: money(grossProcessed), scheduledGross: money(scheduled), unallocatedGross: money(unallocated),
      awaitingProcessedRemittance: money(paise(c.collected) - grossProcessed), processedDeductions: money(processed.reduce((n, x) => n + paise(x.deductions), BigInt(0))),
      processedNet: money(processed.reduce((n, x) => n + paise(x.net), BigInt(0))), allocations, foreignAccountCollisionExcluded: true, verifiedBankReceipt: "0.00", additionalExpenseFromRemittanceDeduction: "0.00" };
  });
  assert.equal(cod[0].awaitingProcessedRemittance, "500.00");
  assert.equal(cod[0].unallocatedGross, "200.00");
  assert.equal(cod[0].processedNet, "980.00");
  assert(cod.every(c => c.verifiedBankReceipt === "0.00"));
  record("E12", "COD collection/remittance reconciliation", cod,
    ["Delivered does not imply collected; provider-reported collection does not imply remitted or bank received.", "A processed remittance or bank UTR remains a source claim until bank evidence is independently matched.", "The remittance deduction links to an already billed COD fee and creates zero additional expense; other deductions require the same overlap review."]);

  // E13. Wallet balances reconcile exactly without treating recharges as freight expense.
  let running = BigInt(0);
  const scopedWallet = financialRowsForScope(f.wallet, shiprocketFinancialScope);
  const walletRows = scopedWallet.map(w => {
    running += paise(w.amount);
    assert.equal(money(running), w.closingBalance);
    const linked = financialRowsForScope(f.charges, w).find(c => c.id === w.relatedCharge);
    return { ...w, inferredShippingExpense: w.kind === "shipment_deduction" ? linked?.amount ?? null : null, duplicateExpenseCreated: false };
  });
  assert.equal(money(running), "715.00");
  assert(walletRows.filter(w => w.kind === "recharge").every(w => w.inferredShippingExpense === null));
  record("E13", "Wallet recharge/deduction/refund reconciliation", { scope: shiprocketFinancialScope, openingBalance: "0.00", closingBalance: money(running), rows: walletRows, totalRecharges: money(sum(scopedWallet.filter(w => w.kind === "recharge"))), sourceBilledFreightAmount: srCharges.find(c => c.id === "freight-s1")?.amount, additionalExpenseFromWalletMovement: "0.00" },
    ["Wallet recharges and withdrawals move funds; they are not automatically shipping expense.", "The shipment deduction and billed freight evidence are linked views of the same amount, not additive expenses.", "Real wallet opening balance, period completeness and timezone must be verified from authorized statements."]);

  // E14. Binary bytes and hashes survive; missing documents do not become invented PDFs.
  const digest = createHash("sha256").update(originalDocumentBytes).digest("hex");
  assert.equal(digest, originalDocumentChecksum);
  assert.notEqual(createHash("sha256").update(Buffer.from(originalDocumentBytes.toString("utf8"), "utf8")).digest("hex"), digest);
  const accountDocuments = financialRowsForScope(f.documents, shiprocketFinancialScope);
  const invoices = accountDocuments.filter(d => d.type === "freight_invoice");
  const invoiceLineTotal = sum(financialRowsForScope(f.charges, invoices[0]).filter(c => c.documentId === invoices[0].id));
  const referencedDocuments = new Map(f.charges.filter(c => c.documentId).map(c => [financialKey({ ...c, id: c.documentId! }), { tenant: c.tenant, provider: c.provider, account: c.account, id: c.documentId! }]));
  const knownDocumentKeys = new Set(f.documents.map(financialKey));
  const missingReferencedDocuments = [...referencedDocuments.entries()].filter(([key]) => !knownDocumentKeys.has(key)).map(([, reference]) => reference);
  assert.deepEqual(missingReferencedDocuments.map(d => d.id).sort(), ["credit-note-02", "direct-invoice-01"]);
  assert.equal(money(invoiceLineTotal), invoices[0].amount);
  record("E14", "Invoice and billing-document coverage", {
    documents: f.documents, exactOriginalBytes: originalDocumentBytes.length, sha256: digest,
    invoiceLineReconciliation: { invoice: invoices[0].id, lineTotal: money(invoiceLineTotal), invoiceTotal: invoices[0].amount, discrepancy: "0.00", additionalExpenseFromInvoiceTotal: "0.00" },
    originalBinaryDocumentsAvailable: f.documents.filter(d => d.original && d.sha256).length,
    referencedDocumentCount: referencedDocuments.size,
    referencedDocumentsWithMetadata: referencedDocuments.size - missingReferencedDocuments.length,
    referencedDocumentsWithOriginalBinary: [...referencedDocuments.keys()].filter(key => f.documents.some(d => financialKey(d) === key && d.original && d.sha256)).length,
    missingReferencedDocuments,
  }, ["The bytes are an invented binary-storage test artifact, not an official/provider invoice or presentation-quality PDF.", "Metadata, screenshots, generated labels/manifests and original freight invoices are different document types.", "A missing/access-blocked document remains missing. API availability and authorized dashboard export must be verified independently."]);

  // E15. Identical observations do not create versions; changed fields do. Absence is unknown.
  const hashes = f.revisions.map(r => payloadHash(r.payload));
  const changed = changedPaths(f.revisions[1].payload, f.revisions[2].payload);
  assert.equal(hashes[0], hashes[1]);
  assert.notEqual(hashes[1], hashes[2]);
  assert.deepEqual(changed.sort(), ["freight", "nativeStatus"]);
  const piiFixture = { customer_name: "Synthetic Person", phone: "+919000000001", shipping_address: { street: "Synthetic Lane", state: "Karnataka" }, region: "Karnataka", utr: "SYN-UTR-01" };
  const masked = maskPayload(piiFixture);
  assert(!JSON.stringify(masked).includes("Synthetic Person"));
  assert(!JSON.stringify(masked).includes("+919000000001"));
  assert.equal((masked as { region: string }).region, "Karnataka");
  record("E15", "Historical access and change detection", {
    observations: f.revisions.length, distinctVersions: new Set(hashes).size, changedFields: changed,
    missingRecordInterpretation: "unknown_not_deleted", historicalEnumeration: { shiprocket: "fixture-only bounded pages", delhivery: "not_established_known_awb_lookup_only" },
    piiMaskCheck: masked, regionalGranularity: "state", inventedHistoricalShipments: 0,
  }, ["Repeated full reads can detect observed changes, not reconstruct changes between observations or all deleted records.", "Known-AWB lookups do not enumerate a merchant's complete historical population.", "Provider history windows, archive access, pagination stability and retained scan completeness require live authorized evidence."]);

  assert.equal(results.length, 15);
  assert.equal(new Set(results.map(r => r.id)).size, 15);
  return { scope: "INT-RESEARCH-06", classification: "synthetic_verified", liveMerchantEvidence: false,
    money: "exact INR decimal strings; bigint arithmetic in paise", operationalWrites: 0,
    providerCalls: 0, predictions: 0, inventoryEffects: 0, automaticIdentityMerges: 0, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const report = runLogisticsExperiments();
  const outputIndex = process.argv.indexOf("--output");
  if (outputIndex !== -1) {
    const output = process.argv[outputIndex + 1];
    if (!output) throw new Error("--output needs a local filename");
    mkdirSync(dirname(resolve(output)), { recursive: true });
    writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(JSON.stringify({ scope: report.scope, classification: report.classification, passed: report.results.length, results: report.results.map(r => ({ id: r.id, status: r.status, experiment: r.experiment })), liveMerchantEvidence: false, operationalWrites: 0 }, null, 2));
}
