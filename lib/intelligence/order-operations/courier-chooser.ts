import {
  type CourierRateCard,
  type ZoneTable,
  expectedCodFeePaise,
  expectedFreightPaise,
  zoneFor,
} from "../courier-rates";
import {
  type Caveat,
  dayNumber,
  paiseValue,
  proposalIdentity,
  quantile,
  rupees,
} from "../proposal-identity";
import { validPin } from "./pin-places";
import type { PastShipment, PendingCodOrder } from "./rto-risk";

/**
 * Courier chooser (INT-AGT-008, build-for-review).
 *
 * For each order awaiting dispatch it ranks the couriers the shop already uses by the
 * shop's OWN past results for the destination PIN: delivery success, RTO rate and median
 * days to deliver. When no PIN-level comparison is possible it falls back to the PIN
 * prefix and says so. When neither has enough shipments it says "not enough history
 * for this PIN" and ranks nothing.
 *
 * Stand-alone: one shipment export with courier, PIN, outcome and dates is enough.
 * A rate card and zone table add a cost line when the shop supplies them.
 *
 * It describes what happened before. It is not a forecast, and it never books,
 * assigns or cancels a shipment.
 *
 * Adapter contract: `CourierShipment` is rto-risk's `PastShipment` (Order Operations
 * shipments with their final outcome) plus the courier account and dispatch date.
 */

export type CourierShipment = PastShipment & {
  courierAccount: string | null;
  /** Date the parcel was handed to the courier; null when unknown. */
  shippedAt: string | null;
};

export type DispatchOrder = Pick<
  PendingCodOrder,
  | "orderId"
  | "reference"
  | "revision"
  | "paymentMethod"
  | "dispatchState"
  | "orderValuePaise"
> & {
  /** Destination PIN. Only the PIN is needed; no address is read. */
  pin: string | null;
  /** Packed weight in grams, used only for the rate-card cost; null when unknown. */
  weightGrams: number | null;
};

export type CourierChooserInput = {
  asOf: string;
  orders: DispatchOrder[];
  shipments: CourierShipment[];
  /** Latest date the shipment history is complete through; null when unknown. */
  shipmentsThrough: string | null;
  /** Couriers the shop uses now. When omitted, every courier in the history is considered. */
  couriers?: string[];
  /** The shop's pickup PIN, for zone lookup. */
  originPin?: string | null;
  rateCards?: CourierRateCard[];
  zoneTables?: ZoneTable[];
  config?: Partial<CourierChooserConfig>;
};

/** This agent's choice, not calibrated on real data. */
export const COURIER_CHOOSER_CONFIG = {
  /** Closed shipments a courier needs to the exact PIN (same as rto-risk's PIN gate). */
  pinMinClosedShipments: 8,
  /** Leading PIN digits used for the fallback area (3 = India Post sorting district). */
  prefixDigits: 3,
  /** Closed shipments a courier needs across the PIN prefix. */
  prefixMinClosedShipments: 20,
  /** Only shipments closed in this many days before asOf count. */
  lookbackDays: 180,
  /** Delivered shipments with both dates needed before a median delivery time is shown. */
  minDeliveryDaySamples: 5,
  /** Top two success rates within this many percentage points are a close call. */
  closeCallPoints: 5,
  /** History older than this (days before asOf) is flagged `source_stale`. */
  historyStaleDays: 14,
};
export type CourierChooserConfig = typeof COURIER_CHOOSER_CONFIG;

export type CourierStanding = {
  rank: number;
  courierAccount: string;
  closed: number;
  delivered: number;
  returnedOrRefused: number;
  /** Shares of closed shipments, 0–1. */
  deliverySuccessRate: number;
  rtoRate: number;
  medianDeliveryDays: number | null;
  deliveryDaySamples: number;
  /** Forward freight plus COD fee from the supplied rate card; null when it cannot be worked out. */
  rateCardCostPaise: string | null;
  reasons: string[];
};

export type CourierProposal = {
  kind: "courier_choice";
  orderId: string;
  reference: string;
  orderRevision: string;
  fingerprint: string;
  revision: string;
  status: "ranked" | "single_courier" | "not_enough_history";
  /** Which history the ranking rests on. `pin_prefix` is the labelled fallback. */
  basis: "pin" | "pin_prefix" | null;
  basisLabel: string | null;
  ranked: CourierStanding[];
  /** Top of the ranking; null unless at least two couriers could be compared. */
  recommended: string | null;
  closeCall: boolean;
  /** Couriers left out of the ranking for lack of history, with what they have. */
  notRanked: { courierAccount: string; closed: number; needed: number }[];
  message: string;
  caveats: Caveat[];
  effect: "advisory_only";
  /** The engine never books or assigns a shipment. */
  booksShipment: false;
  authorizedActions: [];
};

export type CourierChooserResult = {
  kind: "courier_chooser";
  basis: "own_past_results";
  label: string;
  asOf: string;
  proposals: CourierProposal[];
  skipped: {
    orderId: string;
    reason:
      | "not_awaiting_dispatch"
      | "payment_method_unknown"
      | "invalid_pin"
      | "invalid_order";
  }[];
  caveats: Caveat[];
  authorizedActions: [];
};

const LABEL =
  "Ranked on this shop's own past shipments. A record of what happened, not a forecast of what will.";
const COURIER = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const pct = (rate: number) => `${Math.round(rate * 100)}%`;

type Usable = CourierShipment & { courierAccount: string; pin: string };

export function chooseCouriers(
  input: CourierChooserInput,
): CourierChooserResult {
  const config: CourierChooserConfig = {
    ...COURIER_CHOOSER_CONFIG,
    ...input.config,
  };
  const today = dayNumber(input.asOf);
  const base = {
    kind: "courier_chooser" as const,
    basis: "own_past_results" as const,
    label: LABEL,
    asOf: input.asOf,
    authorizedActions: [] as [],
  };
  if (today === null)
    return {
      ...base,
      proposals: [],
      skipped: [],
      caveats: [{ code: "invalid_as_of", detail: "asOf is not a valid date." }],
    };
  const caveats: Caveat[] = [];

  // Fold duplicate rows; a shipment whose rows disagree is excluded.
  const byId = new Map<string, CourierShipment[]>();
  for (const row of input.shipments)
    byId.set(row.shipmentId, [...(byId.get(row.shipmentId) ?? []), row]);
  const history: Usable[] = [];
  let conflicted = 0;
  let unnamed = 0;
  let undated = 0;
  for (const rows of byId.values()) {
    const facts = new Set(
      rows.map((r) =>
        [
          r.courierAccount,
          r.pin,
          r.outcome,
          r.paymentMethod,
          r.shippedAt,
          r.closedAt,
        ].join("|"),
      ),
    );
    if (facts.size > 1) {
      conflicted++;
      continue;
    }
    const row = rows[0];
    if (!["delivered", "rto", "refused"].includes(row.outcome)) continue;
    const pin = (row.pin ?? "").replace(/\s+/g, "");
    if (!row.courierAccount || !COURIER.test(row.courierAccount)) {
      unnamed++;
      continue;
    }
    if (!validPin(pin)) continue;
    const closed = dayNumber(row.closedAt);
    if (closed === null) {
      undated++;
      continue;
    }
    if (closed > today || today - closed > config.lookbackDays) continue;
    history.push({ ...row, courierAccount: row.courierAccount, pin });
  }
  if (conflicted)
    caveats.push({
      code: "source_conflict",
      detail: `${conflicted} past shipment(s) have disagreeing rows and are excluded.`,
    });
  if (unnamed)
    caveats.push({
      code: "source_missing",
      detail: `${unnamed} closed shipment(s) have no usable courier name and are excluded.`,
    });
  if (undated)
    caveats.push({
      code: "source_missing",
      detail: `${undated} closed shipment(s) have no closing date and are excluded.`,
    });
  const through = dayNumber(input.shipmentsThrough);
  const historyCaveat: Caveat | null =
    through === null
      ? {
          code: "source_missing",
          detail: "The shipment history's coverage date is unknown.",
        }
      : today - through > config.historyStaleDays
        ? {
            code: "source_stale",
            detail: `Shipment history is complete only through ${input.shipmentsThrough}.`,
          }
        : null;
  if (historyCaveat) caveats.push(historyCaveat);

  const allowed = input.couriers
    ? new Set(input.couriers.filter((c) => COURIER.test(c)))
    : null;
  const couriers = [...new Set(history.map((s) => s.courierAccount))]
    .filter((c) => !allowed || allowed.has(c))
    .sort();
  const originPin =
    input.originPin && validPin(input.originPin) ? input.originPin : null;

  const proposals: CourierProposal[] = [];
  const skipped: CourierChooserResult["skipped"] = [];

  for (const order of [...input.orders].sort((a, b) =>
    a.orderId < b.orderId ? -1 : 1,
  )) {
    const value = paiseValue(order.orderValuePaise);
    if (!order.orderId || value === null) {
      skipped.push({ orderId: order.orderId, reason: "invalid_order" });
      continue;
    }
    if (order.dispatchState !== "awaiting_dispatch") {
      skipped.push({ orderId: order.orderId, reason: "not_awaiting_dispatch" });
      continue;
    }
    if (order.paymentMethod === "unknown") {
      skipped.push({
        orderId: order.orderId,
        reason: "payment_method_unknown",
      });
      continue;
    }
    const pin = (order.pin ?? "").replace(/\s+/g, "");
    if (!validPin(pin)) {
      skipped.push({ orderId: order.orderId, reason: "invalid_pin" });
      continue;
    }
    const method = order.paymentMethod;
    const methodLabel = method === "cod" ? "COD" : "prepaid";
    // COD and prepaid parcels return at very different rates, so only like is compared.
    const comparable = history.filter(
      (s) => s.paymentMethod === method && s.orderId !== order.orderId,
    );
    const prefix = pin.slice(0, config.prefixDigits);
    const scopes = {
      pin: {
        rows: comparable.filter((s) => s.pin === pin),
        needed: config.pinMinClosedShipments,
        label: `PIN ${pin}`,
      },
      pin_prefix: {
        rows: comparable.filter((s) => s.pin.startsWith(prefix)),
        needed: config.prefixMinClosedShipments,
        label: `PINs starting ${prefix}`,
      },
    };
    const qualified = (scope: keyof typeof scopes) =>
      couriers.filter(
        (c) =>
          scopes[scope].rows.filter((s) => s.courierAccount === c).length >=
          scopes[scope].needed,
      );
    const atPin = qualified("pin");
    const atPrefix = qualified("pin_prefix");
    // Prefer a real comparison at the PIN, then one across the prefix; otherwise a lone
    // courier's record is shown without a recommendation.
    const basis: CourierProposal["basis"] =
      atPin.length >= 2
        ? "pin"
        : atPrefix.length >= 2
          ? "pin_prefix"
          : atPin.length === 1
            ? "pin"
            : atPrefix.length === 1
              ? "pin_prefix"
              : null;
    const orderCaveats: Caveat[] = historyCaveat ? [historyCaveat] : [];

    const cost = (courier: string): { paise: bigint; zone: string } | null => {
      const cards = (input.rateCards ?? []).filter(
        (c) => c.courierAccount === courier && c.source?.trim(),
      );
      const tables = (input.zoneTables ?? []).filter(
        (t) =>
          (t.courierAccount === courier || t.courierAccount === null) &&
          t.source?.trim(),
      );
      const table =
        tables.find((t) => t.courierAccount === courier) ?? tables[0];
      if (cards.length !== 1 || !table || !originPin) return null;
      const zone = zoneFor(table, originPin, pin);
      const freight = expectedFreightPaise(cards[0], zone, order.weightGrams);
      if (!zone || freight === null) return null;
      if (method !== "cod") return { paise: freight, zone };
      const fee = expectedCodFeePaise(cards[0], value);
      return fee === null ? null : { paise: freight + fee, zone };
    };

    let ranked: CourierStanding[] = [];
    let notRanked: CourierProposal["notRanked"] = [];
    if (basis) {
      const scope = scopes[basis];
      const inScope = basis === "pin" ? atPin : atPrefix;
      const standings = inScope.map((courier) => {
        const rows = scope.rows.filter((s) => s.courierAccount === courier);
        const delivered = rows.filter((s) => s.outcome === "delivered");
        const days = delivered
          .map((s) => {
            const from = dayNumber(s.shippedAt);
            const to = dayNumber(s.closedAt);
            return from === null || to === null || to < from ? null : to - from;
          })
          .filter((d): d is number => d !== null);
        const median =
          days.length >= config.minDeliveryDaySamples
            ? quantile(days, 0.5)
            : null;
        const failed = rows.length - delivered.length;
        const priced = cost(courier);
        const reasons = [
          `Delivered ${delivered.length} of ${rows.length} closed ${methodLabel} shipments to ${scope.label} (${pct(delivered.length / rows.length)}); ${failed} returned or refused (${pct(failed / rows.length)}).`,
          median === null
            ? `Delivery time not shown: only ${days.length} delivered shipment(s) have both dates.`
            : `Median ${median} day(s) from dispatch to delivery (${days.length} deliveries).`,
          ...(priced
            ? [
                `Rate card cost ${rupees(priced.paise)} (zone ${priced.zone}${method === "cod" ? ", including COD fee" : ""}).`,
              ]
            : []),
        ];
        return {
          rank: 0,
          courierAccount: courier,
          closed: rows.length,
          delivered: delivered.length,
          returnedOrRefused: failed,
          deliverySuccessRate: delivered.length / rows.length,
          rtoRate: failed / rows.length,
          medianDeliveryDays: median,
          deliveryDaySamples: days.length,
          rateCardCostPaise: priced?.paise.toString() ?? null,
          reasons,
        };
      });
      const last = Number.MAX_SAFE_INTEGER;
      ranked = standings
        .sort(
          (a, b) =>
            // Compare exact counts, not floats: a/b > c/d  ⇔  a·d > c·b.
            b.delivered * a.closed - a.delivered * b.closed ||
            (a.medianDeliveryDays ?? last) - (b.medianDeliveryDays ?? last) ||
            Number(
              BigInt(a.rateCardCostPaise ?? last) -
                BigInt(b.rateCardCostPaise ?? last),
            ) ||
            (a.courierAccount < b.courierAccount ? -1 : 1),
        )
        .map((s, i) => ({ ...s, rank: i + 1 }));
      notRanked = couriers
        .filter((c) => !inScope.includes(c))
        .map((c) => ({
          courierAccount: c,
          closed: scope.rows.filter((s) => s.courierAccount === c).length,
          needed: scope.needed,
        }));
      if (basis === "pin_prefix")
        orderCaveats.push({
          code: "pin_prefix_fallback",
          detail: `Too few shipments to PIN ${pin} to compare couriers, so this uses all ${scope.label}. Results for the exact PIN may differ.`,
        });
      if (notRanked.length)
        orderCaveats.push({
          code: "insufficient_history",
          detail: `${notRanked.length} courier(s) have under ${scope.needed} closed ${methodLabel} shipments to ${scope.label} and are not ranked.`,
        });
      if (
        (input.rateCards?.length ?? 0) > 0 &&
        ranked.some((r) => r.rateCardCostPaise === null)
      )
        orderCaveats.push({
          code: "cost_not_computed",
          detail:
            "A rate-card cost needs the courier's rate card with its source, a zone table, the pickup PIN and the parcel weight. It is left blank where any is missing.",
        });
    } else
      orderCaveats.push({
        code: "insufficient_history",
        detail: `No courier has ${config.pinMinClosedShipments} closed ${methodLabel} shipments to PIN ${pin} or ${config.prefixMinClosedShipments} to ${scopes.pin_prefix.label} in the last ${config.lookbackDays} days.`,
      });

    const status: CourierProposal["status"] = !basis
      ? "not_enough_history"
      : ranked.length >= 2
        ? "ranked"
        : "single_courier";
    const closeCall =
      status === "ranked" &&
      (ranked[0].deliverySuccessRate - ranked[1].deliverySuccessRate) * 100 <=
        config.closeCallPoints;
    if (closeCall)
      orderCaveats.push({
        code: "close_call",
        detail: `The top two couriers are within ${config.closeCallPoints} percentage points on delivery success. On samples this small the difference may be chance.`,
      });
    const recommended = status === "ranked" ? ranked[0].courierAccount : null;
    const where = basis ? scopes[basis].label : null;
    const message =
      status === "not_enough_history"
        ? "Not enough history for this PIN."
        : status === "single_courier"
          ? `Only ${ranked[0].courierAccount} has enough history for ${where}, so there is nothing to compare it with.`
          : `${recommended} has the best delivery record of ${ranked.length} couriers for ${where}${basis === "pin_prefix" ? " (area fallback, not the exact PIN)" : ""}${closeCall ? "; it is a close call" : ""}.`;

    proposals.push({
      kind: "courier_choice",
      orderId: order.orderId,
      reference: order.reference,
      orderRevision: order.revision,
      ...proposalIdentity(
        "courier_choice",
        { order: order.orderId },
        {
          orderRevision: order.revision,
          status,
          basis,
          ranked: ranked.map((r) => [
            r.courierAccount,
            r.closed,
            r.delivered,
            r.medianDeliveryDays,
            r.rateCardCostPaise,
          ]),
          caveats: orderCaveats.map((c) => c.code),
        },
      ),
      status,
      basis,
      basisLabel: !basis
        ? null
        : basis === "pin"
          ? `This shop's ${methodLabel} shipments to ${where}`
          : `Fallback: this shop's ${methodLabel} shipments to ${where}`,
      ranked,
      recommended,
      closeCall,
      notRanked,
      message,
      caveats: orderCaveats,
      effect: "advisory_only",
      booksShipment: false,
      authorizedActions: [],
    });
  }
  return { ...base, proposals, skipped, caveats };
}
