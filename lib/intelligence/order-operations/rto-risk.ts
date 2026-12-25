import {
  type Caveat,
  dayNumber,
  paiseValue,
  proposalIdentity,
  rupees,
  staffSlot,
} from "../proposal-identity";
import { cityState, pinStates, stateCode, validPin } from "./pin-places";

/**
 * RTO risk before dispatch (INT-AGT-008, build-for-review).
 *
 * A transparent, rule-based score for COD orders awaiting dispatch. No ML: each
 * factor adds documented points from `RTO_RISK_CONFIG`. The engine proposes a staff
 * action (a confirmation call or a prepaid-nudge draft). It never blocks, holds or
 * cancels an order, and it never contacts the customer.
 *
 * Proposed adapter contract (projections, not new tables):
 * - `PendingCodOrder` ← `sales_orders` (id, reference, revision, verified `customer_id`)
 *   + the Order Operations `payment_method` observation + the order's delivery address
 *   as held by the owning order workflow. The address is read for rule checks only and
 *   never copied into the output.
 * - `PastShipment` ← Order Operations `Shipment` records with their final `delivery` /
 *   `physical_return` observations (Shiprocket, Delhivery or manual), one row per shipment.
 * - `PastOrder` ← `sales_orders` for the same verified customers (value and status).
 */

export type PaymentMethod = "cod" | "prepaid" | "unknown";
export type ShipmentOutcome =
  "delivered" | "rto" | "refused" | "in_transit" | "cancelled" | "unknown";

export type DeliveryAddress = {
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  city: string | null;
  state: string | null;
  pin: string | null;
};

export type PendingCodOrder = {
  orderId: string;
  reference: string;
  revision: string;
  /** Threadflo customer id. Used only when `customerVerified` is true. */
  customerId: string | null;
  customerVerified: boolean;
  paymentMethod: PaymentMethod;
  dispatchState: "awaiting_dispatch" | "dispatched" | "cancelled" | "unknown";
  orderValuePaise: number;
  createdAt: string;
  address: DeliveryAddress | null;
};

export type PastShipment = {
  shipmentId: string;
  orderId: string;
  customerId: string | null;
  customerVerified: boolean;
  pin: string | null;
  paymentMethod: PaymentMethod;
  outcome: ShipmentOutcome;
  closedAt: string | null;
};

export type PastOrder = {
  orderId: string;
  customerId: string | null;
  customerVerified: boolean;
  valuePaise: number;
  createdAt: string;
  status: "open" | "completed" | "cancelled";
};

export type RtoRiskInput = {
  asOf: string;
  orders: PendingCodOrder[];
  shipments: PastShipment[];
  pastOrders: PastOrder[];
  /** Latest date the shipment history is complete through; null when unknown. */
  shipmentsThrough: string | null;
  config?: Partial<RtoRiskConfig>;
};

/**
 * Weights and thresholds. This agent's choice, not calibrated on real data: review
 * them against the merchant's own RTO history before trusting the bands.
 */
export const RTO_RISK_CONFIG = {
  /** Closed (delivered/RTO/refused) shipments needed before a PIN rate counts. */
  pinMinClosedShipments: 8,
  pinHighRate: 0.3,
  pinHighPoints: 30,
  pinElevatedRate: 0.15,
  pinElevatedPoints: 15,
  customerOneFailurePoints: 25,
  customerRepeatFailurePoints: 40,
  /** Verified past delivered orders before "reliable repeat" applies. */
  reliableRepeatMinDelivered: 2,
  reliableRepeatPoints: -10,
  firstOrderPoints: 10,
  noHouseNumberPoints: 10,
  noLandmarkPoints: 5,
  shortAddressMinChars: 15,
  shortAddressPoints: 15,
  invalidPinPoints: 20,
  pinStateMismatchPoints: 20,
  cityStateMismatchPoints: 10,
  /** Completed orders needed before value-against-history applies. */
  valueMinPastOrders: 3,
  valueMultipleOfMedian: 3,
  valueAboveHistoryPoints: 15,
  /** First COD order at or above this value (paise) adds points. ₹10,000. */
  firstOrderHighValuePaise: 1_000_000,
  firstOrderHighValuePoints: 10,
  mediumBandAt: 25,
  highBandAt: 50,
  /** At least this many of the four factor groups must be known to band at all. */
  minKnownFactorGroups: 2,
  /** History older than this (days before asOf) is flagged `source_stale`. */
  historyStaleDays: 14,
};
export type RtoRiskConfig = typeof RTO_RISK_CONFIG;

export type RiskReason = {
  code:
    | "high_rto_pin"
    | "elevated_rto_pin"
    | "customer_past_rto"
    | "customer_repeat_rto"
    | "reliable_repeat_customer"
    | "first_order"
    | "first_order_high_value"
    | "no_house_number"
    | "no_landmark"
    | "short_address"
    | "invalid_pin"
    | "pin_state_mismatch"
    | "pin_city_mismatch"
    | "city_state_mismatch"
    | "value_above_history";
  points: number;
  detail: string;
};

export type FactorGroup =
  "pin_history" | "customer_history" | "address" | "order_value";

export type RtoRiskAssessment = {
  kind: "rto_risk";
  orderId: string;
  reference: string;
  orderRevision: string;
  fingerprint: string;
  revision: string;
  band: "low" | "medium" | "high" | "abstain";
  score: number | null;
  reasons: RiskReason[];
  knownFactors: FactorGroup[];
  unknownFactors: FactorGroup[];
  caveats: Caveat[];
  pinHistory: { closed: number; failed: number; rate: number | null } | null;
  proposal: RtoProposal | null;
  /** Advisory only: the engine never holds, blocks or cancels. */
  effect: "advisory_only";
  authorizedActions: [];
};

export type RtoProposal =
  | { action: "confirmation_call"; checklist: string[] }
  | { action: "prepaid_nudge"; draft: string; checklist: string[] };

export type RtoRiskResult = {
  asOf: string;
  assessments: RtoRiskAssessment[];
  skipped: {
    orderId: string;
    reason:
      | "not_cod"
      | "payment_method_unknown"
      | "not_awaiting_dispatch"
      | "invalid_order";
  }[];
  caveats: Caveat[];
  authorizedActions: [];
};

const FAILED: ShipmentOutcome[] = ["rto", "refused"];
const CLOSED: ShipmentOutcome[] = ["delivered", "rto", "refused"];

/** Fold duplicate shipment rows; rows for the same shipment that disagree are excluded. */
function foldShipments(rows: PastShipment[]) {
  const byId = new Map<string, PastShipment[]>();
  for (const row of rows)
    byId.set(row.shipmentId, [...(byId.get(row.shipmentId) ?? []), row]);
  const usable: PastShipment[] = [];
  const conflicted: string[] = [];
  for (const [id, list] of byId) {
    const outcomes = new Set(list.map((r) => r.outcome));
    const pins = new Set(list.map((r) => r.pin));
    const customers = new Set(
      list.map((r) => `${r.customerVerified}:${r.customerId}`),
    );
    if (outcomes.size > 1 || pins.size > 1 || customers.size > 1)
      conflicted.push(id);
    else usable.push(list[0]);
  }
  return { usable, conflicted: conflicted.sort() };
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function addressChecks(address: DeliveryAddress, config: RtoRiskConfig) {
  const reasons: RiskReason[] = [];
  const caveats: Caveat[] = [];
  const text = [address.line1, address.line2 ?? ""]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/\d/.test(text))
    reasons.push({
      code: "no_house_number",
      points: config.noHouseNumberPoints,
      detail: "No house, flat or plot number in the address lines.",
    });
  const landmark = (address.landmark ?? "").trim();
  if (
    !landmark &&
    !/\b(near|opp|opposite|behind|beside|next to|landmark)\b/i.test(text)
  )
    reasons.push({
      code: "no_landmark",
      points: config.noLandmarkPoints,
      detail: "No landmark given.",
    });
  if (text.length < config.shortAddressMinChars)
    reasons.push({
      code: "short_address",
      points: config.shortAddressPoints,
      detail: `Address lines are under ${config.shortAddressMinChars} characters.`,
    });

  const pin = (address.pin ?? "").replace(/\s+/g, "");
  if (!validPin(pin)) {
    reasons.push({
      code: "invalid_pin",
      points: config.invalidPinPoints,
      detail: "PIN code is missing or not a valid 6-digit PIN.",
    });
    return { reasons, caveats };
  }
  const plausible = pinStates(pin);
  const stated = stateCode(address.state);
  const ofCity = cityState(address.city);
  if (!plausible)
    caveats.push({
      code: "pin_prefix_unknown",
      detail:
        "This PIN's prefix is not in the postal-circle table; state checks skipped.",
    });
  if (address.state && !stated)
    caveats.push({
      code: "place_unresolved",
      detail: "The state label did not resolve to a known state.",
    });
  if (address.city && !ofCity)
    caveats.push({
      code: "place_unresolved",
      detail:
        "The city label is unknown or shared by several states; city checks skipped.",
    });
  if (plausible && stated && !plausible.includes(stated))
    reasons.push({
      code: "pin_state_mismatch",
      points: config.pinStateMismatchPoints,
      detail: "The PIN code cannot belong to the stated state.",
    });
  else if (plausible && ofCity && !plausible.includes(ofCity))
    reasons.push({
      code: "pin_city_mismatch",
      points: config.pinStateMismatchPoints,
      detail: "The PIN code cannot belong to the stated city's state.",
    });
  if (stated && ofCity && stated !== ofCity)
    reasons.push({
      code: "city_state_mismatch",
      points: config.cityStateMismatchPoints,
      detail: "The city belongs to a different state than the one stated.",
    });
  return { reasons, caveats };
}

const NUDGE = (reference: string, value: bigint) =>
  [
    `Namaste ${staffSlot("customer name")},`,
    `Thank you for your order ${reference} (${rupees(value)}, cash on delivery). Before we dispatch, would you prefer to pay online?`,
    `Payment link: ${staffSlot("payment link")}. ${staffSlot("any prepaid benefit the store offers, or delete this sentence")}`,
    `If you would rather pay cash on delivery, that is fine: please confirm your full address with house number and a landmark.`,
    `— ${staffSlot("store name")}`,
  ].join("\n");

export function assessRtoRisk(input: RtoRiskInput): RtoRiskResult {
  const config: RtoRiskConfig = { ...RTO_RISK_CONFIG, ...input.config };
  const today = dayNumber(input.asOf);
  const globalCaveats: Caveat[] = [];
  const { usable, conflicted } = foldShipments(input.shipments);
  if (conflicted.length)
    globalCaveats.push({
      code: "source_conflict",
      detail: `${conflicted.length} past shipment(s) have disagreeing rows and are excluded: ${conflicted.join(", ")}.`,
    });
  const through = dayNumber(input.shipmentsThrough);
  const historyCaveat: Caveat | null =
    through === null
      ? {
          code: "source_missing",
          detail: "The shipment history's coverage date is unknown.",
        }
      : today !== null && today - through > config.historyStaleDays
        ? {
            code: "source_stale",
            detail: `Shipment history is complete only through ${input.shipmentsThrough}.`,
          }
        : null;
  if (historyCaveat) globalCaveats.push(historyCaveat);

  const closed = usable.filter((s) => CLOSED.includes(s.outcome));
  const skipped: RtoRiskResult["skipped"] = [];
  const assessments: RtoRiskAssessment[] = [];

  for (const order of [...input.orders].sort((a, b) =>
    a.orderId < b.orderId ? -1 : 1,
  )) {
    const value = paiseValue(order.orderValuePaise);
    if (value === null || !order.orderId) {
      skipped.push({ orderId: order.orderId, reason: "invalid_order" });
      continue;
    }
    if (order.paymentMethod === "unknown") {
      skipped.push({
        orderId: order.orderId,
        reason: "payment_method_unknown",
      });
      continue;
    }
    if (order.paymentMethod !== "cod") {
      skipped.push({ orderId: order.orderId, reason: "not_cod" });
      continue;
    }
    if (order.dispatchState !== "awaiting_dispatch") {
      skipped.push({ orderId: order.orderId, reason: "not_awaiting_dispatch" });
      continue;
    }

    const reasons: RiskReason[] = [];
    const caveats: Caveat[] = historyCaveat ? [historyCaveat] : [];
    const known = new Set<FactorGroup>();

    // 1. PIN-code delivery history, sample-gated.
    const pin = (order.address?.pin ?? "").replace(/\s+/g, "");
    let pinHistory: RtoRiskAssessment["pinHistory"] = null;
    if (validPin(pin)) {
      const atPin = closed.filter(
        (s) => s.pin === pin && s.orderId !== order.orderId,
      );
      const failed = atPin.filter((s) => FAILED.includes(s.outcome)).length;
      const enough = atPin.length >= config.pinMinClosedShipments;
      pinHistory = {
        closed: atPin.length,
        failed,
        rate: enough ? failed / atPin.length : null,
      };
      if (enough) {
        known.add("pin_history");
        const rate = failed / atPin.length;
        const pct = Math.round(rate * 100);
        if (rate >= config.pinHighRate)
          reasons.push({
            code: "high_rto_pin",
            points: config.pinHighPoints,
            detail: `${failed} of ${atPin.length} closed shipments to this PIN were returned or refused (${pct}%).`,
          });
        else if (rate >= config.pinElevatedRate)
          reasons.push({
            code: "elevated_rto_pin",
            points: config.pinElevatedPoints,
            detail: `${failed} of ${atPin.length} closed shipments to this PIN were returned or refused (${pct}%).`,
          });
      } else {
        caveats.push({
          code: "insufficient_history",
          detail: `Only ${atPin.length} closed shipment(s) to this PIN; ${config.pinMinClosedShipments} needed for a PIN rate.`,
        });
      }
    }

    // 2. Customer history: verified customer id only, never name or phone matching.
    const customerKnown = order.customerVerified && !!order.customerId;
    if (!customerKnown) {
      caveats.push({
        code: "unverified",
        detail:
          "Customer identity is not verified, so past refusals and order history are not used.",
      });
    } else {
      known.add("customer_history");
      const mine = closed.filter(
        (s) =>
          s.customerVerified &&
          s.customerId === order.customerId &&
          s.orderId !== order.orderId,
      );
      const failures = mine.filter((s) => FAILED.includes(s.outcome)).length;
      const delivered = mine.filter((s) => s.outcome === "delivered").length;
      const priorOrders = input.pastOrders.filter(
        (o) =>
          o.customerVerified &&
          o.customerId === order.customerId &&
          o.orderId !== order.orderId &&
          o.status !== "cancelled",
      );
      if (failures >= 2)
        reasons.push({
          code: "customer_repeat_rto",
          points: config.customerRepeatFailurePoints,
          detail: `This customer refused or returned ${failures} earlier shipments.`,
        });
      else if (failures === 1)
        reasons.push({
          code: "customer_past_rto",
          points: config.customerOneFailurePoints,
          detail: "This customer refused or returned 1 earlier shipment.",
        });
      if (!priorOrders.length && !mine.length) {
        reasons.push({
          code: "first_order",
          points: config.firstOrderPoints,
          detail: "First recorded order from this customer.",
        });
        // A first order's value is judged against the first-order threshold instead of history.
        known.add("order_value");
        if (value >= BigInt(config.firstOrderHighValuePaise))
          reasons.push({
            code: "first_order_high_value",
            points: config.firstOrderHighValuePoints,
            detail: `First order is ${rupees(value)}, at or above ${rupees(BigInt(config.firstOrderHighValuePaise))}.`,
          });
      } else if (
        failures === 0 &&
        delivered >= config.reliableRepeatMinDelivered
      ) {
        reasons.push({
          code: "reliable_repeat_customer",
          points: config.reliableRepeatPoints,
          detail: `${delivered} earlier shipments delivered, none returned.`,
        });
      }

      // 4. Order value against this customer's own completed orders.
      const values = priorOrders
        .filter(
          (o) => o.status === "completed" && paiseValue(o.valuePaise) !== null,
        )
        .map((o) => o.valuePaise);
      if (values.length >= config.valueMinPastOrders) {
        known.add("order_value");
        const typical = median(values);
        if (
          typical > 0 &&
          order.orderValuePaise > typical * config.valueMultipleOfMedian
        )
          reasons.push({
            code: "value_above_history",
            points: config.valueAboveHistoryPoints,
            detail: `Order value is more than ${config.valueMultipleOfMedian}× this customer's median completed order.`,
          });
      } else if (priorOrders.length) {
        caveats.push({
          code: "insufficient_history",
          detail: `Only ${values.length} completed order(s) for this customer; ${config.valueMinPastOrders} needed to compare order value.`,
        });
      }
    }

    // 3. Address quality.
    if (!order.address || !order.address.line1?.trim()) {
      caveats.push({
        code: "source_missing",
        detail: "No delivery address is available to check.",
      });
    } else {
      known.add("address");
      const checked = addressChecks(order.address, config);
      reasons.push(...checked.reasons);
      caveats.push(...checked.caveats);
    }

    const knownFactors = (
      [
        "pin_history",
        "customer_history",
        "address",
        "order_value",
      ] as FactorGroup[]
    ).filter((f) => known.has(f));
    const unknownFactors = (
      [
        "pin_history",
        "customer_history",
        "address",
        "order_value",
      ] as FactorGroup[]
    ).filter((f) => !known.has(f));
    const abstain = knownFactors.length < config.minKnownFactorGroups;
    const score = abstain
      ? null
      : Math.max(
          0,
          reasons.reduce((n, r) => n + r.points, 0),
        );
    const band: RtoRiskAssessment["band"] =
      score === null
        ? "abstain"
        : score >= config.highBandAt
          ? "high"
          : score >= config.mediumBandAt
            ? "medium"
            : "low";
    if (abstain)
      caveats.push({
        code: "insufficient_history",
        detail: `Only ${knownFactors.length} of 4 factor groups are known; no band is given.`,
      });

    const addressFlags = reasons.some((r) =>
      [
        "no_house_number",
        "no_landmark",
        "short_address",
        "invalid_pin",
        "pin_state_mismatch",
        "pin_city_mismatch",
        "city_state_mismatch",
      ].includes(r.code),
    );
    const checklist = [
      "Confirm the customer still wants the order and will accept cash on delivery of " +
        rupees(value) +
        ".",
      ...(addressFlags
        ? [
            "Confirm the full address: house or flat number, street, landmark, city and PIN.",
          ]
        : []),
      "Record the call outcome in the order before dispatch.",
    ];
    const proposal: RtoProposal | null =
      band === "high"
        ? {
            action: "prepaid_nudge",
            draft: NUDGE(order.reference, value),
            checklist,
          }
        : band === "medium" || (band === "abstain" && addressFlags)
          ? { action: "confirmation_call", checklist }
          : null;

    const sortedReasons = reasons.sort(
      (a, b) => b.points - a.points || (a.code < b.code ? -1 : 1),
    );
    const id = proposalIdentity(
      "rto_risk",
      { order: order.orderId },
      {
        orderRevision: order.revision,
        band,
        score,
        reasons: sortedReasons.map((r) => [r.code, r.points]),
        caveats: caveats.map((c) => c.code),
      },
    );
    assessments.push({
      kind: "rto_risk",
      orderId: order.orderId,
      reference: order.reference,
      orderRevision: order.revision,
      ...id,
      band,
      score,
      reasons: sortedReasons,
      knownFactors,
      unknownFactors,
      caveats,
      pinHistory,
      proposal,
      effect: "advisory_only",
      authorizedActions: [],
    });
  }
  return {
    asOf: input.asOf,
    assessments,
    skipped,
    caveats: globalCaveats,
    authorizedActions: [],
  };
}
