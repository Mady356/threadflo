export type Scope = { business: string; entity: string; order: string };
export type Dimension =
  | "payment_method" | "payment_eligibility" | "payment" | "address" | "destination" | "merchant_review"
  | "packing" | "booking" | "label" | "pickup" | "handover" | "tracking" | "delivery"
  | "cancellation" | "physical_return" | "inspection" | "inventory_disposition" | "refund" | "settlement";

export type Evidence = {
  source: string;
  account: string;
  record: string;
  version: string;
  observedAt: string;
  retrievedAt: string;
  coverage: "complete" | "partial" | "unavailable" | "revoked";
  trust: "reported" | "verified";
  freshUntil?: string;
};

export type Observation = Evidence & {
  dimension: Dimension;
  value: string;
  explanation?: string;
};

export type Line = {
  id: string; product: string | null; variant: string | null; quantity: number; unit: string;
  requestedQuantity?: number; cancelledQuantity?: number; invoicedQuantity?: number;
  reserved: number | null;
  reservationEvidence?: Evidence[];
  stockLocation?: string;
};

/** Structural subset of Product & Stock V2 profile metrics for an exact subject/location. */
export type Stock = {
  product: string; variant: string | null; location: string; unit: string;
  orderLineId?: string;
  metrics: { available: { value: number | null; unit: string; kind: "observed" | "derived" | "estimate" } };
  conflicts: string[];
  projection?: { coverage: "verified" | "incomplete"; shortageOn: string | null; nextArrival: string | null };
  incoming: { quantity: number; expectedAt: string | null; evidence: Evidence }[] | null;
  evidence: Evidence;
};
export type AllocationCheck = {
  reservationId: string; stockId: string; observedAt: string; reasons: string[]; evidence: Evidence;
};
export type AllocationReview = {
  subject: string; location: string; variant: string | null; complete: boolean; checks: AllocationCheck[];
};
export type TrackedAllocation = Pick<AllocationCheck, "reservationId" | "stockId" | "observedAt" | "reasons"> & {
  state: "conflict" | "verified" | "unverified";
};
export type Shipment = {
  id: string; account: string; courier: string; service: string;
  trackingIds: string[]; destinationGroup?: string; lines: { id: string; quantity: number }[];
  mapping: "verified" | "unverified"; evidence: Evidence;
  observations: Observation[];
  commitments?: Partial<Record<"pickupBy" | "deliveryBy", { at: string; evidence: Evidence }>>;
  estimate?: { at: string; evidence: Evidence };
  fixtureReattempt?: boolean;
};
export type OrderInput = Scope & {
  reference: string; revision: string; createdAt: string; acceptedAt: string | null;
  commercial: "open" | "cancelled" | "completed";
  fulfillment: "shipping" | "collection" | "unknown";
  commerceId?: { id: string; evidence: Evidence };
  location?: string;
  lines: Line[];
  orderEvidence: Evidence;
  coverage: "available" | "unavailable" | "revoked";
  observations: Observation[];
  stock: Stock[];
  allocationReviews?: AllocationReview[];
  shipments: Shipment[];
  policy?: { evidence: Evidence; fulfillBy?: string; trackingMaxAgeHours?: number; allowFixtureReattempt?: boolean };
};

export type State = {
  value: string | null; freshness: "current" | "stale" | "missing"; conflict: boolean;
  verified: boolean; evidence: Observation[];
};
const millis = (value: string) => Date.parse(value);
const usable = (e: Evidence, now: number) =>
  (e.coverage === "complete" || e.coverage === "partial") &&
  millis(e.observedAt) <= now && millis(e.retrievedAt) <= now &&
  (e.freshUntil === undefined || millis(e.freshUntil) >= now);

function identity(e: Evidence) {
  return JSON.stringify([e.source, e.account, e.record, e.version]);
}

export function current(observations: Observation[], dimension: Dimension, now: number): State {
  const unique = new Map<string, Observation>();
  for (const row of observations.filter(item => item.dimension === dimension)) {
    const key = JSON.stringify([identity(row), row.value, row.explanation]);
    const old = unique.get(key);
    if (!old || millis(row.retrievedAt) > millis(old.retrievedAt)) unique.set(key, row);
  }
  const evidence = [...unique.values()].sort((a, b) =>
    millis(b.observedAt) - millis(a.observedAt) || identity(a).localeCompare(identity(b)) || a.value.localeCompare(b.value));
  const latestBySource = new Map<string, number>();
  const heads = evidence.filter(row => {
    const key = JSON.stringify([row.source, row.account]);
    const at = millis(row.observedAt);
    if (!Number.isFinite(at) || at > now) return false;
    const latest = latestBySource.get(key);
    if (latest === undefined) latestBySource.set(key, at);
    return latest === undefined || latest === at;
  }).filter(row => usable(row, now));
  const values = new Set(heads.map(row => row.value));
  return {
    value: values.size === 1 ? heads[0].value : null,
    freshness: heads.length ? "current" : evidence.length ? "stale" : "missing",
    conflict: values.size > 1,
    verified: values.size === 1 && heads.some(row => row.trust === "verified" && row.coverage === "complete"),
    evidence,
  };
}

const dimensions: Dimension[] = [
  "payment_method", "payment_eligibility", "payment", "address", "destination", "merchant_review",
  "packing", "booking", "label", "pickup", "handover", "tracking", "delivery",
  "cancellation", "physical_return", "inspection", "inventory_disposition", "refund", "settlement",
];
function states(rows: Observation[], now: number) {
  return Object.fromEntries(dimensions.map(dimension => [dimension, current(rows, dimension, now)])) as Record<Dimension, State>;
}
function readiness(order: OrderInput, line: Line, now: number) {
  if (line.quantity <= 0) return { line, state: "no_demand" as const, available: null, incoming: null, evidence: [] };
  const location = line.stockLocation ?? order.location;
  const matching = line.product ? order.stock.filter(stock => stock.product === line.product && stock.variant === line.variant &&
    stock.location === location && stock.unit === line.unit && (!stock.orderLineId || stock.orderLineId === line.id)) : [];
  const verified = matching.filter(stock => stock.evidence.trust === "verified" &&
    stock.evidence.coverage === "complete" && usable(stock.evidence, now));
  const lineChecks = verified.filter(stock => stock.orderLineId === line.id);
  const shared = verified.filter(stock => !stock.orderLineId);
  const stock = shared.length === 1 ? shared[0] : shared.length === 0 && lineChecks.length === 1 ? lineChecks[0] : undefined;
  const available = stock && stock.metrics.available.kind !== "estimate" && stock.metrics.available.unit === line.unit
    ? stock.metrics.available.value : null;
  const incoming = stock?.incoming?.filter(arrival => usable(arrival.evidence, now) && arrival.evidence.trust === "verified") ?? null;
  const review = order.allocationReviews?.find(row => row.subject === line.id);
  const nativeConflicts = review?.checks.filter(row => row.reasons.length && usable(row.evidence, now)) ?? [];
  const conflicts = verified.filter(row => row.conflicts.length);
  if (conflicts.length || nativeConflicts.length)
    return { line, state: "conflict" as const, available, incoming, evidence: [
      ...conflicts.map(row => row.evidence), ...nativeConflicts.map(row => row.evidence),
    ], lineConflict: nativeConflicts.length > 0 || conflicts.some(row => row.orderLineId === line.id) };

  // A line-specific allocation check must itself be current when one is supplied.
  const allocation = matching.some(row => row.orderLineId) ? (lineChecks.length === 1 ? lineChecks[0] : undefined) : stock;
  const clean = review?.complete && review.checks.length && review.checks.every(row => !row.reasons.length && usable(row.evidence, now))
    ? [...review.checks].sort((left,right) => millis(right.observedAt) - millis(left.observedAt))[0] : undefined;
  const resolution = clean ? { evidence: clean.evidence, orderLineId: line.id }
    : allocation && { evidence: allocation.evidence, orderLineId: allocation.orderLineId };
  if (line.reserved !== null && line.reserved >= line.quantity) {
    if (order.allocationReviews && !clean)
      return { line, state: "unknown" as const, available, incoming, evidence: line.reservationEvidence ?? [] };
    return { line, state: "reserved" as const, available: null, incoming: null, evidence: line.reservationEvidence ?? [], resolution };
  }
  if (!line.product) return { line, state: "unverified_mapping" as const, available: null, incoming: null, evidence: [] };
  // A product-level available balance is shared by all open lines of the same exact variant/unit.
  const needed = order.lines.filter(row => row.product === line.product && row.variant === line.variant && row.unit === line.unit && (row.stockLocation ?? order.location) === location)
    .reduce((total, row) => total + Math.max(0, row.quantity - (row.reserved ?? 0)), 0);
  const state = available === null ? "unknown" : available < needed ? "shortage" : "available";
  return { line, state, available, incoming, evidence: verified.map(row => row.evidence),
    resolution: state === "available" ? resolution : undefined };
}
export type CaseKind =
  | "evidence_gap" | "tracking_conflict" | "failed_delivery" | "tracking_stale" | "delivery_overdue" | "pickup_overdue"
  | "preparation_stalled" | "fulfillment_overdue" | "payment_review" | "stock_blocked" | "product_mapping"
  | "address_review" | "destination_review" | "packing_review" | "merchant_review" | "cancellation"
  | "return_pending" | "inspection_pending" | "refund_review";
export type Finding = {
  kind: CaseKind; subject: string; severity: "blocker" | "concern";
  message: string; recommendation: string;
  owner: "fulfillment" | "sales" | "inventory" | "cash";
  unknown: string[];
  dueAt?: string;
  requiresOrderLineCheck?: boolean;
  evidence: Evidence[];
  proposal: "staff_task" | "fixture_reattempt";
};
export type Outcome = { kind: CaseKind; subject: string; evidence: Evidence; orderLineId?: string };

export function analyze(order: OrderInput, now: number) {
  const lifecycle = states(order.observations, now);
  const inventory = order.lines.map(line => readiness(order, line, now));
  const findings: Finding[] = [];
  const outcomes: Outcome[] = [];
  const policy = order.policy && order.policy.evidence.trust === "verified" && usable(order.policy.evidence, now) ? order.policy : undefined;
  const shipments = order.shipments.map(shipment => ({ ...shipment, lifecycle: states(shipment.observations, now) }));
  const add = (kind: CaseKind, message: string, recommendation: string, owner: Finding["owner"],
    options: Partial<Pick<Finding, "subject" | "severity" | "unknown" | "dueAt" | "requiresOrderLineCheck" | "evidence" | "proposal">> = {}) => {
    findings.push({ kind, message, recommendation, owner, subject: "", severity: "concern",
      unknown: [], evidence: [order.orderEvidence], proposal: "staff_task", ...options });
  };
  if (order.coverage !== "available")
    add("evidence_gap", "Connected evidence is unavailable for this order.",
      "Review source access and obtain a current observation.", "fulfillment", { unknown: ["Current connected state"] });

  const proof = (state: State, values: string[]) =>
    state.verified && values.includes(state.value ?? "")
      ? state.evidence.find(row => row.value === state.value && row.trust === "verified" &&
        row.coverage === "complete" && usable(row, now) &&
        !state.evidence.some(other => other.source === row.source && other.account === row.account &&
          millis(other.observedAt) <= now && millis(other.observedAt) > millis(row.observedAt)))
      : undefined;
  const resolves = (kind: CaseKind, state: State, values: string[], subject = "") => {
    const verified = proof(state, values);
    if (verified && order.coverage === "available") outcomes.push({ kind, subject, evidence: verified });
  };

  const availableProof = order.observations.filter(row => row.trust === "verified" && row.coverage === "complete" && usable(row, now))
    .sort((left, right) => millis(right.observedAt) - millis(left.observedAt))[0];
  if (order.coverage === "available" && availableProof) outcomes.push({ kind: "evidence_gap", subject: "", evidence: availableProof });

  const canProceed = lifecycle.payment_eligibility.value === "eligible" && lifecycle.payment_eligibility.verified;
  const shipmentEvidencePending = !shipments.length || shipments.some(row => row.mapping !== "verified" ||
    !row.lifecycle.handover.verified && !row.lifecycle.delivery.verified);
  const awaitingFulfillment = order.commercial === "open" && Boolean(order.acceptedAt) && shipmentEvidencePending && order.coverage === "available";
  for (const row of inventory) {
    if ((awaitingFulfillment || (order.commercial === "open" && order.allocationReviews?.some(review => review.subject === row.line.id))) &&
      (row.state === "shortage" || row.state === "conflict"))
      add("stock_blocked", row.state === "shortage" ? "Required stock is unavailable." : "The required stock has an allocation conflict.",
        "Review exact variant availability and reservations in Product & Stock.", "inventory",
        { subject: row.line.id, severity: "blocker", evidence: row.evidence,
          requiresOrderLineCheck: row.state === "conflict" ? row.lineConflict : undefined });
    if (awaitingFulfillment && row.state === "unverified_mapping")
      add("product_mapping", "A required line lacks an exact product mapping.",
        "Review the product and variant for this order line.", "inventory", { subject: row.line.id, unknown: ["Exact product identity"] });
  }
  if (awaitingFulfillment) {
    if (!canProceed) add("payment_review", "Payment eligibility requires review.",
      "Check the applicable policy and exact payment or COD evidence.", "cash", {
        evidence: lifecycle.payment_eligibility.evidence,
        severity: lifecycle.payment_eligibility.verified && lifecycle.payment_eligibility.value === "ineligible" ? "blocker" : "concern",
        unknown: canProceed ? [] : ["Eligible payment or COD approval"],
      });
    if (order.fulfillment === "shipping") {
      if (lifecycle.address.value !== "valid") add("address_review", "Shipping address needs review.",
        "Check the original address in the authorised order source and prepare a staff confirmation task.", "sales", {
          evidence: lifecycle.address.evidence, unknown: ["Verified shipping address"],
          severity: lifecycle.address.verified && lifecycle.address.value === "incomplete" ? "blocker" : "concern",
        });
      if (lifecycle.destination.value === "unsupported") add("destination_review", "The recorded destination is outside the available service.",
        "Review the applicable courier or merchant service policy.", "fulfillment", { evidence: lifecycle.destination.evidence,
          severity: lifecycle.destination.verified ? "blocker" : "concern" });
      if (lifecycle.packing.value === null) add("packing_review", "Packing information is missing.",
        "Record packing progress in its owning workflow.", "fulfillment", { unknown: ["Current packing stage"] });
      if (policy?.fulfillBy && millis(policy.fulfillBy) < now && shipmentEvidencePending)
        add("fulfillment_overdue", "The reviewed fulfillment deadline has passed.",
          "Check fulfillment progress and coordinate dispatch.", "fulfillment", { evidence: [policy.evidence], dueAt: policy.fulfillBy });
      if (policy?.fulfillBy && millis(policy.fulfillBy) < now && lifecycle.packing.value === "preparing")
        add("preparation_stalled", "Preparation remains open past the reviewed fulfillment deadline.",
          "Ask the packing owner to confirm readiness and remaining work.", "fulfillment", { evidence: [policy.evidence, ...lifecycle.packing.evidence], dueAt: policy.fulfillBy });
    }
    if (lifecycle.merchant_review.value === "required") add("merchant_review", "Merchant policy requires a review.",
      "Review the recorded policy before proceeding.", "sales", { evidence: lifecycle.merchant_review.evidence });
  }
  resolves("payment_review", lifecycle.payment_eligibility, ["eligible"]);
  resolves("address_review", lifecycle.address, ["valid"]);
  resolves("destination_review", lifecycle.destination, ["supported"]);
  resolves("packing_review", lifecycle.packing, ["preparing", "packed"]);
  resolves("preparation_stalled", lifecycle.packing, ["packed"]);
  resolves("merchant_review", lifecycle.merchant_review, ["cleared"]);
  for (const item of inventory) {
    if (item.resolution) outcomes.push({
      kind: "stock_blocked", subject: item.line.id, ...item.resolution,
    });
    if (item.line.product) outcomes.push({ kind: "product_mapping", subject: item.line.id, evidence: order.orderEvidence });
  }
  const cancellationOutstanding = order.lines.some(line => (line.reserved ?? 0) > 0) || shipments.some(row =>
    row.lifecycle.handover.value === "handed_over" && !["received", "intercepted"].includes(row.lifecycle.physical_return.value ?? ""));
  if (lifecycle.cancellation.value === "requested" || order.commercial === "cancelled" && cancellationOutstanding)
    add("cancellation", "Cancellation needs coordination with fulfillment.",
      "Review dispatch, interception, reservation release and any separate refund requirement.", "fulfillment",
      { evidence: [order.orderEvidence, ...lifecycle.cancellation.evidence],
        unknown: ["Physical disposition, reservation release and financial completion"] });
  resolves("cancellation", lifecycle.cancellation, ["coordination_complete"]);
  if (["required", "requested", "processing"].includes(lifecycle.refund.value ?? ""))
    add("refund_review", "Refund coordination is still open.", "Send the evidence and shared action reference to Cash & Reconciliation.", "cash",
      { evidence: lifecycle.refund.evidence, unknown: ["Verified refund completion"] });
  resolves("refund_review", lifecycle.refund, ["refunded"]);

  for (const shipment of shipments) {
    const state = shipment.lifecycle;
    const subject = shipment.id;
    if (shipment.mapping !== "verified" || shipment.evidence.trust !== "verified" || shipment.evidence.coverage !== "complete" || !usable(shipment.evidence, now) || order.coverage !== "available") {
      add("evidence_gap", "The shipment lacks current, verified order evidence.",
        "Confirm the exact order-to-shipment link and source access.", "fulfillment", { subject, evidence: [shipment.evidence],
          unknown: ["Current shipment state or exact association"] });
      continue;
    }
    outcomes.push({ kind: "evidence_gap", subject, evidence: shipment.evidence });
    if (state.tracking.conflict || state.delivery.conflict) {
      add("tracking_conflict", "Current delivery observations disagree.", "Compare the carrier reports and confirm the physical outcome.",
        "fulfillment", { subject, evidence: [...state.delivery.evidence, ...state.tracking.evidence], unknown: ["Verified physical outcome"] });
      continue;
    }
    const delivered = proof(state.delivery, ["delivered"]);
    if (delivered) resolves("tracking_conflict", state.delivery, ["delivered"], subject);
    if (!delivered && state.delivery.value === "failed_attempt") {
      const eligible = shipment.fixtureReattempt && policy?.allowFixtureReattempt && lifecycle.address.value === "valid" &&
        lifecycle.address.verified && order.commercial === "open" && canProceed;
      add("failed_delivery", "The courier reported an unsuccessful delivery attempt.",
        eligible ? "Review and request a synthetic reattempt." : "Confirm the address and review reattempt or escalation options with fulfillment.",
        "fulfillment", {
          subject, evidence: state.delivery.evidence, proposal: eligible ? "fixture_reattempt" : "staff_task",
          unknown: ["Whether the reported reason was independently confirmed", "Reattempt or delivery outcome"],
        });
    }
    const pickupBy = shipment.commitments?.pickupBy;
    if (pickupBy && usable(pickupBy.evidence, now) && millis(pickupBy.at) < now &&
        !delivered && !proof(state.handover, ["handed_over"]) && state.pickup.value !== "collected")
      add("pickup_overdue", "The documented pickup window has ended.", "Confirm courier pickup or arrange the next staff step.",
        "fulfillment", { subject, dueAt: pickupBy.at, evidence: [pickupBy.evidence, ...state.pickup.evidence] });
    const deliveryBy = shipment.commitments?.deliveryBy;
    if (deliveryBy && usable(deliveryBy.evidence, now) && millis(deliveryBy.at) < now && !delivered)
      add("delivery_overdue", "The documented delivery commitment has passed.", "Check current tracking and escalate the delivery.",
        "fulfillment", { subject, dueAt: deliveryBy.at, evidence: [deliveryBy.evidence, ...state.delivery.evidence] });
    if (policy?.trackingMaxAgeHours && shipment.lifecycle.handover.value === "handed_over" && !delivered &&
        state.tracking.evidence[0] && now - millis(state.tracking.evidence[0].observedAt) > policy.trackingMaxAgeHours * 3600000)
      add("tracking_stale", "Tracking has not refreshed within the reviewed interval.", "Investigate the missing tracking update.",
        "fulfillment", { subject, evidence: [policy.evidence, ...state.tracking.evidence] });
    if (["rto", "in_transit", "approved", "requested"].includes(state.physical_return.value ?? ""))
      add("return_pending", "Physical return receipt is outstanding.", "Coordinate receipt using the authorised returns workflow.", "fulfillment",
        { subject, evidence: state.physical_return.evidence, unknown: ["Physical receipt"] });
    if (state.physical_return.value === "received" && !proof(state.inspection, ["passed", "failed"]))
      add("inspection_pending", "A returned parcel requires inspection.", "Record the inspection in the authorised workflow.",
        "inventory", { subject, evidence: state.physical_return.evidence, unknown: ["Inspection and inventory eligibility"] });
    resolves("inspection_pending", state.inspection, ["passed", "failed"], subject);
    resolves("return_pending", state.physical_return, ["received"], subject);
    resolves("failed_delivery", state.delivery, ["delivered"], subject);
    resolves("delivery_overdue", state.delivery, ["delivered"], subject);
    resolves("tracking_stale", state.delivery, ["delivered"], subject);
    resolves("pickup_overdue", state.handover, ["handed_over"], subject);
    resolves("fulfillment_overdue", state.handover, ["handed_over"]);
  }
  return { order, lifecycle, inventory, shipments, findings, outcomes };
}
export type OrderProfile = ReturnType<typeof analyze>;
