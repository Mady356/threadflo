import type { Profile } from "./profile";

export type Kind = "replenishment_risk" | "excess_stock" | "slow_moving" | "high_returns" | "supplier_risk" | "variant_imbalance" | "stock_conflict" | "insufficient_evidence";
type Action = "review_purchase" | "verify_supplier_terms" | "review_exposure" | "review_mix" | "inspect_returns" | "verify_inventory" | "request_evidence";
export type Decision = {
  kind: Kind; severity: "high" | "review"; title: string; investigation: string;
  action: Action; advice: string; alternatives: string[]; metrics: Array<keyof Profile["metrics"]>;
  quantity?: number; range?: [number, number]; expenditureMinor?: number; currency?: string; orderBy?: string;
  handoff?: "advertising";
  priorLearning?: string;
  peer?: { subject: string; available: number | null; velocity: number | null; evidence: string[] };
};
const day = 86_400_000;
const roundTo = (n: number, multiple: number) => Math.ceil(Math.max(0, n) / multiple) * multiple;

export function comparableVariant(profile: Profile, peer: Profile) {
  return !!profile.variant && !!peer.variant && profile.variant !== peer.variant && profile.subject !== peer.subject &&
    peer.product.id === profile.product.id && peer.location === profile.location && peer.unit === profile.unit &&
    peer.from === profile.from && peer.to === profile.to && peer.authority.stock === profile.authority.stock &&
    peer.authority.sales === profile.authority.sales && peer.connectedConsent === profile.connectedConsent &&
    peer.channelScope?.account === profile.channelScope?.account && peer.channelScope?.location === profile.channelScope?.location &&
    peer.channelScope?.accountSales === profile.channelScope?.accountSales && !peer.conflicts.length && !profile.conflicts.length &&
    peer.salesCoverage === "complete_recorded_window" && profile.salesCoverage === "complete_recorded_window" &&
    peer.metrics.velocity.value !== null && profile.metrics.velocity.value !== null &&
    peer.metrics.available.value !== null && profile.metrics.available.value !== null;
}

export function assessProduct(p: Profile, peers: Profile[] = []): Decision[] {
  const { available, gross, returned, oldestAvailable, velocity, margin } = p.metrics;
  const q = available.value, sold = gross.value, lots = p.incoming, f = p.forecast;
  const out: Decision[] = [];
  if (p.conflicts.length) return [{ kind: "stock_conflict", severity: "high", title: "Conflicting inventory observations",
    investigation: p.conflicts.join(" "), action: "verify_inventory", advice: "Reconcile the exact item and location before using a stock figure.",
    alternatives: ["Check the latest physical count.", "Review the connected mapping and source authority."], metrics: ["available", "physical", "storefront"] }];
  const lead = (p.policy.leadDays ?? []).filter(n => Number.isInteger(n) && n > 0 && n <= 365).sort((a, b) => a - b);
  const usualLead = lead[Math.ceil(lead.length / 2) - 1], cautiousLead = lead.at(-1);
  const projection = p.projection;
  const overdue = (p.commitmentCoverage?.overdueUnreserved ?? 0) > 0;
  const point = p.evaluation?.expected ?? f.expected;
  const rangeEstimate = p.evaluation ? p.evaluation.interval : f.interval;
  const rate = point === null ? null : point / f.horizon;
  const knownEmpty = q === 0 && (sold ?? 0) > 0;
  const originalRisk = f.risk === "high" || f.risk === "watch" ||
    (q !== null && rate !== null && usualLead != null && rate > 0 && q / rate < usualLead);
  const riskSignal = q !== null && (knownEmpty || (projection?.expected
    ? !!projection.expected.shortageOn || !!projection.conservative?.shortageOn : originalRisk));
  if (overdue) {
    out.push({ kind: "replenishment_risk", severity: "high", title: "Overdue unreserved orders",
      investigation: "The stock-only projection excludes outstanding overdue demand.", action: "verify_inventory",
      advice: "Verify the overdue Sales orders and their reservations before planning replenishment or advertising.",
      alternatives: [], metrics: ["available", "reserved"], handoff: "advertising" });
  } else if (riskSignal) {
    const terms = Number.isFinite(p.policy.safetyStock) && Number.isFinite(p.policy.minimum) && Number.isFinite(p.policy.multiple) &&
      p.policy.safetyStock! >= 0 && p.policy.minimum! >= 0 && p.policy.multiple! > 0;
    const plan = rangeEstimate && point !== null && lots !== null && lots.filter(lot => lot.certainty !== "planned" && lot.certainty !== "cancelled").every(lot => lot.arrivesOn && lot.arrivesOn >= p.asOf.slice(0, 10)) && cautiousLead && lead.length >= 3
      && terms && p.policy.unitCostMinor != null && Number.isSafeInteger(p.policy.unitCostMinor) && p.policy.unitCostMinor > 0
      && !!p.policy.currency && /^[A-Z]{3}$/.test(p.policy.currency) && cautiousLead <= f.horizon
      && (!projection || (projection.complete && p.policy.maxSpendMinor !== undefined && projection.conservativePurchase));
    const incoming = (days: number) => lots?.filter(lot => lot.certainty !== "planned" && lot.certainty !== "expected" && lot.certainty !== "cancelled" && lot.arrivesOn && lot.unit === p.unit
      && Date.parse(lot.arrivesOn) >= Date.parse(p.asOf.slice(0, 10)) &&
      Date.parse(lot.arrivesOn) <= Date.parse(p.asOf.slice(0, 10)) + days * day).reduce((n, lot) => n + lot.quantity, 0) ?? 0;
    let details: Partial<Decision> = {};
    if (plan && rangeEstimate && q !== null && point !== null && cautiousLead) {
      const availableDays = rate && rate > 0 ? Array.from({ length: f.horizon + 1 }, (_, days) => q + incoming(days) - rate * days)
        .findIndex(balance => balance <= p.policy.safetyStock!) : -1;
      const shortage = (demand: number, scenario?: NonNullable<typeof projection>["expected"]) => {
        if (!projection || !scenario || !projection.conservativePurchase)
          return Math.max(0, demand + p.policy.safetyStock! - q - incoming(f.horizon));
        const afterDelivery = scenario.days.filter(day => day.date >= projection.conservativePurchase!);
        if (!afterDelivery.length) return 0;
        const unmet = afterDelivery.reduce((total, day) => total + day.unavailable, 0);
        return Math.max(0, unmet + p.policy.safetyStock! - Math.max(0, afterDelivery.at(-1)!.balance));
      };
      const order = (need: number) => need > 0 ? roundTo(Math.max(need, p.policy.minimum!), p.policy.multiple!) : 0;
      const quantity = order(shortage(point, projection?.expected));
      const expenditure = quantity * p.policy.unitCostMinor!;
      if (quantity > 0 && Number.isSafeInteger(expenditure) && (p.policy.maxSpendMinor === undefined || expenditure <= p.policy.maxSpendMinor)) {
        const range: [number, number] = [order(shortage(rangeEstimate[0], projection?.lowerDemand)), order(shortage(rangeEstimate[1], projection?.conservative))];
        const upperSpend = range[1] * p.policy.unitCostMinor!;
        details = { quantity, ...(Number.isSafeInteger(upperSpend) && (p.policy.maxSpendMinor === undefined || upperSpend <= p.policy.maxSpendMinor) ? { range } : {}),
          expenditureMinor: expenditure, currency: p.policy.currency,
          orderBy: new Date(Date.parse(p.asOf) + Math.max(0, (availableDays < 0 ? f.horizon : availableDays) - cautiousLead) * day).toISOString().slice(0, 10) };
      }
    }
    out.push({ kind: "replenishment_risk", severity: knownEmpty || (projection?.expected?.shortageOn ?
      Date.parse(projection.expected.shortageOn) - Date.parse(p.forecastOrigin) <= 2 * day : !projection && f.risk === "high") ? "high" : "review", title: "Potential replenishment risk",
      investigation: projection?.expected?.shortageOn
        ? `${projection.complete ? "Projected shortage" : "Stock-only shortage warning"} on ${projection.expected.shortageOn}.${projection.beforeArrival ? " It falls before the next dated arrival." : ""}${projection.resolvesAfterArrival ? " The existing arrival can restore some availability." : ""}`
        : "Current availability may not cover recorded demand or the reviewed supplier lead time. Arrivals remain separate commitments.",
      action: details.quantity && projection?.newPurchaseCanPrevent !== false ? "review_purchase" : "verify_supplier_terms",
      advice: projection?.newPurchaseCanPrevent === false
        ? "Confirm the existing delivery and review whether it can be expedited. A typical new order arrives after the projected shortage."
        : details.quantity ? "Review the proposed quantity and dated incoming purchase before making a purchasing decision." :
        "Confirm upcoming arrivals, lead times, applicable order limits and verified costs before committing to a quantity.",
      alternatives: ["Verify whether existing arrivals cover the near-term gap.", "Review demand and availability at other authorized locations."],
      metrics: ["available", "gross", "coverageDays"], handoff: "advertising", ...(projection?.newPurchaseCanPrevent === false ? {} : details) });
  }
  const slow = !overdue && q !== null && q >= p.policy.minSlowAvailable && sold !== null && sold <= p.policy.maxSlowSold
    && oldestAvailable.value !== null && oldestAvailable.value >= p.policy.minSlowAge && p.salesCoverage === "complete_recorded_window";
  if (slow) out.push({ kind: "slow_moving", severity: "review", title: "Review older stock with few recorded sales",
    investigation: "Stock received before the ageing threshold is still available. Historical availability, visibility, variant demand, pricing and returns can explain the observed pace.",
    action: "review_exposure", advice: "Review product placement and photographs before changing price. " +
      (margin.value === null ? "Verify margin before considering a discount." : "Check the commercial effect against verified margin."),
    alternatives: ["Review the variant mix.", "Consider reallocating stock after a location review.", "Review the next buy."],
    metrics: ["available", "oldestAvailable", "gross", "returned", "margin"], ...(q! > 0 && !riskSignal ? { handoff: "advertising" } : {}) });
  if (slow && rangeEstimate && q! > rangeEstimate[1] && f.daysAvailable >= 21 && !riskSignal) out.push({
    kind: "excess_stock", severity: "review", title: "Potential excess inventory over forecast horizon",
    investigation: "Available inventory exceeds the upper empirical demand range for the selected horizon.",
    action: "review_mix", advice: "Review incoming commitments and the next purchasing allocation.", alternatives: ["Review stock across locations."],
    metrics: ["available", "coverageDays", "oldestAvailable"], handoff: "advertising" });
  if (p.salesCoverage === "complete_recorded_window" && p.policy.returnReviewRate !== undefined && (sold ?? 0) >= 10 && (returned.value ?? 0) >= 3 && returned.value! / sold! >= p.policy.returnReviewRate) {
    out.push({ kind: "high_returns", severity: "review", title: "Recorded returns merit investigation",
      investigation: "Matched returns exceed the reviewed proportion of the recorded sales cohort.", action: "inspect_returns",
      advice: "Review the exact return records and check for repeated fit, expectation or quality issues.",
      alternatives: ["Compare return reasons by exact variant."], metrics: ["gross", "returned", "net"] });
  }
  if (lots?.some(lot => lot.certainty !== "planned" && lot.certainty !== "cancelled" && lot.arrivesOn && (lot.arrivesOn < p.asOf.slice(0, 10) || (lot.originalPromiseOn && lot.arrivesOn > lot.originalPromiseOn)))) out.push({
    kind: "supplier_risk", severity: "review", title: "Open commitment past its recorded arrival date",
    investigation: "An outstanding commitment is past its arrival date or its current booked arrival is later than the original reviewed promise.",
    action: "verify_supplier_terms", advice: "Review the purchase record and verify current arrival information.", alternatives: ["Check separately posted receipts."], metrics: ["available"] });
  const peer = p.variant && q !== null && q <= 1 && (velocity.value ?? 0) > 0 ? peers.find(peer =>
    comparableVariant(p, peer) && peer.metrics.available.value! >= 5 && peer.metrics.velocity.value! < velocity.value! / 2) : undefined;
  if (peer) out.push({
    kind: "variant_imbalance", severity: "review", title: "Potential variant stock imbalance",
    investigation: "This exact variant has low availability and higher recorded velocity than another mapped variant of the same product. Check whether either variant lacked sellable inventory during this window.",
    action: "review_mix", advice: "Check variant availability and adjust the next purchase mix after review.", alternatives: ["Review size and colour requests."],
    metrics: ["available", "velocity"], peer: { subject: peer.subject, available: peer.metrics.available.value,
      velocity: peer.metrics.velocity.value, evidence: peer.sourceRecords.slice(0, 30).map(ref => ref.id) } });
  if (!out.length && (q === null || p.salesCoverage !== "complete_recorded_window" || (sold === 0 && p.forecast.expected === null))) out.push({
    kind: "insufficient_evidence", severity: "review", title: "More evidence needed before a stock decision",
    investigation: "Available records do not establish the source balance, sales coverage or reasons for the observed pace.",
    action: "request_evidence", advice: q === null ? "Verify the exact inventory item and availability at this location." :
      "Confirm the sales window and supply an availability history for this location.", alternatives: ["Review exact product mappings."], metrics: ["available", "gross"] });
  return out;
}

/** A model can choose from grounded options and quote existing evidence IDs. It cannot author quantities or execution. */
export function reviewedPlan(value: unknown, recommendations: Decision[], evidenceKeys: string[]) {
  if (!value || typeof value !== "object") return null;
  const row = value as { kind?: unknown; evidence?: unknown; focus?: unknown };
  if (Object.keys(row).some(key => !["kind", "evidence", "focus"].includes(key)) ||
      !recommendations.some(r => r.kind === row.kind) || !Array.isArray(row.evidence) || row.evidence.length > 5 ||
      !row.evidence.every(id => typeof id === "string" && evidenceKeys.includes(id)) ||
      !["availability", "supplier", "sales", "visibility", "returns"].includes(String(row.focus))) return null;
  return { kind: row.kind as Kind, evidence: [...new Set(row.evidence)] as string[], focus: row.focus as string };
}

export function compareOutcome(before: Profile, after: Profile) {
  const origin = before.forecastOrigin ?? before.asOf.slice(0, 10);
  const forecastEnd = new Date(Date.parse(origin) + before.forecast.horizon * day).toISOString().slice(0, 10);
  if (before.product.id !== after.product.id || before.variant !== after.variant || before.location !== after.location ||
      before.unit !== after.unit || before.authority.sales !== after.authority.sales || before.authority.stock !== after.authority.stock ||
      after.from !== origin || after.asOf <= before.asOf || after.conflicts.length ||
      before.connectedConsent !== after.connectedConsent || JSON.stringify(before.channelScope) !== JSON.stringify(after.channelScope)) return null;
  const forecastMature = after.to >= forecastEnd;
  const observed = after.to === forecastEnd && after.salesCoverage === "complete_recorded_window" ? after.metrics.gross.value : null;
  const actualDemand = forecastMature ? after.horizonObservation.demand : null;
  return {
    beforeAt: before.asOf, measuredAt: after.asOf, from: origin, to: forecastEnd, observedSales: observed,
    forecastExpected: before.evaluation?.expected ?? before.forecast.expected, forecastError: actualDemand !== null && (before.evaluation?.expected ?? before.forecast.expected) !== null ? (before.evaluation?.expected ?? before.forecast.expected)! - actualDemand : null,
    availableBefore: before.metrics.available.value, availableAfter: after.metrics.available.value,
    ageBefore: before.metrics.oldestAvailable.value, ageAfter: after.metrics.oldestAvailable.value,
    netRevenue: after.salesCoverage === "complete_recorded_window" ? after.metrics.netRevenue.value : null,
    stockoutObserved: forecastMature ? after.horizonObservation.stockout : null,
    supplierLeadTime: null, evidence: after.sourceRecords,
    learning: actualDemand === null ? "Keep the original prediction. Collect complete availability before judging forecast error." :
      "Compare the next recommendation with this measured forecast error and obtain merchant review before changing policy.",
    attribution: "Observed changes after review establish sequence. A causal commercial effect has not been established.",
  };
}
