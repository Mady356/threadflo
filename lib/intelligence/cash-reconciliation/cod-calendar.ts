import {
  type Caveat,
  dayNumber,
  isoDay,
  paiseValue,
  proposalIdentity,
  quantile,
  rupees,
} from "../proposal-identity";
import type { CodAllocation } from "./cod-payout";

/**
 * COD cash calendar (INT-AGT-008, build-for-review).
 *
 * From delivered COD shipments not yet remitted, and each courier's observed
 * remittance lag (delivery date → courier payout date, from past remittances in the
 * same input), this lays out when that cash usually arrives, as date ranges.
 *
 * This is a schedule from observed lags, not a forecast: it assumes the courier keeps
 * paying the way it has, and says so. Couriers with too few past remittances abstain
 * with `insufficient_history`. It writes nothing and marks nothing as received.
 *
 * Proposed adapter contract:
 * - `DeliveredCodShipment` ← Order Operations shipments whose `payment_method` is COD and
 *   whose `delivery` observation is verified delivered (AWB, courier account, date, COD amount).
 * - `CourierRemittances` ← the existing `cod_allocations` import (`CodAllocation` rows, the
 *   same shape `readCodPayout` reads), grouped by the import's courier account, plus the
 *   latest report date for that account.
 */

export type DeliveredCodShipment = {
  shipmentReference: string;
  courierAccount: string;
  orderReference: string | null;
  deliveredOn: string | null;
  /** COD amount collected from the customer, integer paise as a string (gross of courier deductions). */
  codPaise: string;
};

export type CourierRemittances = {
  courierAccount: string;
  allocations: CodAllocation[];
  /** Date of the latest courier remittance report imported for this account; null when unknown. */
  reportedThrough: string | null;
};

/** This agent's choice, not calibrated on real data. */
export const COD_CALENDAR_CONFIG = {
  /** Fully remitted shipments needed per courier before a lag pattern is used. */
  minLagSamples: 8,
  /** Only remittances for shipments delivered in this many days before asOf count toward the lag. */
  lagLookbackDays: 180,
  /** Usual window is between these nearest-rank quantiles of observed lag. */
  windowLowQuantile: 0.25,
  windowHighQuantile: 0.75,
  /** Later than this quantile of observed lag is "later than usual". */
  lateQuantile: 0.9,
  /** A courier report older than this (days) is `source_stale`; late flags are then withheld. */
  reportStaleDays: 7,
};
export type CodCalendarConfig = typeof COD_CALENDAR_CONFIG;

export type LagPattern = {
  samples: number;
  medianDays: number;
  lowDays: number;
  highDays: number;
  lateAfterDays: number;
  minDays: number;
  maxDays: number;
};

export type ScheduledShipment = {
  shipmentReference: string;
  orderReference: string | null;
  deliveredOn: string;
  state: "not_remitted" | "courier_pending" | "partly_remitted";
  outstandingPaise: string | null;
  basis: "gross_cod" | "courier_awaiting";
  window: { from: string; to: string } | null;
  daysSinceDelivery: number;
  late: boolean;
};

export type CourierCalendar = {
  courierAccount: string;
  status: "scheduled" | "insufficient_history";
  fingerprint: string;
  revision: string;
  lag: LagPattern | null;
  outstandingKnownPaise: string;
  outstandingUnknownCount: number;
  /** Cumulative range: by each date, between low and high is expected to have arrived. */
  calendar: { by: string; lowPaise: string; highPaise: string }[];
  late: {
    shipmentReference: string;
    daysSinceDelivery: number;
    usualByDays: number;
    outstandingPaise: string | null;
  }[];
  shipments: ScheduledShipment[];
  caveats: Caveat[];
  summary: string;
  authorizedActions: [];
};

export type CodCalendarResult = {
  kind: "cod_cash_calendar";
  basis: "schedule_from_observed_lags";
  label: string;
  asOf: string;
  couriers: CourierCalendar[];
  caveats: Caveat[];
  authorizedActions: [];
};

const LABEL =
  "Schedule from each courier's observed remittance lag. Not a forecast: it assumes the courier keeps paying as it has.";

type ShipmentState = {
  state: ScheduledShipment["state"] | "remitted" | "unknown";
  outstanding: bigint | null;
  basis: ScheduledShipment["basis"];
  remittedOn: number | null;
};

function stateFor(
  shipment: DeliveredCodShipment,
  rows: CodAllocation[],
): ShipmentState {
  const gross = paiseValue(shipment.codPaise);
  if (!rows.length)
    return {
      state: "not_remitted",
      outstanding: gross,
      basis: "gross_cod",
      remittedOn: null,
    };
  const completed = rows.filter(
    (r) =>
      r.payout_status === "completed" && dayNumber(r.processed_at) !== null,
  );
  if (!completed.length) {
    if (rows.some((r) => r.payout_status === null))
      return {
        state: "unknown",
        outstanding: null,
        basis: "gross_cod",
        remittedOn: null,
      };
    return {
      state: "courier_pending",
      outstanding: gross,
      basis: "gross_cod",
      remittedOn: null,
    };
  }
  const latestDay = Math.max(
    ...completed.map((r) => dayNumber(r.processed_at)!),
  );
  const latest = completed.filter(
    (r) => dayNumber(r.processed_at) === latestDay,
  );
  const awaiting = new Set(latest.map((r) => r.awaiting_paise));
  if (awaiting.size !== 1)
    return {
      state: "unknown",
      outstanding: null,
      basis: "courier_awaiting",
      remittedOn: null,
    };
  const value = paiseValue([...awaiting][0]);
  if (value === null)
    return {
      state: "unknown",
      outstanding: null,
      basis: "courier_awaiting",
      remittedOn: null,
    };
  if (value === 0n)
    return {
      state: "remitted",
      outstanding: 0n,
      basis: "courier_awaiting",
      remittedOn: latestDay,
    };
  return {
    state: "partly_remitted",
    outstanding: value,
    basis: "courier_awaiting",
    remittedOn: null,
  };
}

export function codCashCalendar(input: {
  asOf: string;
  delivered: DeliveredCodShipment[];
  remittances: CourierRemittances[];
  config?: Partial<CodCalendarConfig>;
}): CodCalendarResult {
  const config: CodCalendarConfig = { ...COD_CALENDAR_CONFIG, ...input.config };
  const today = dayNumber(input.asOf);
  const base: Omit<CodCalendarResult, "couriers" | "caveats"> = {
    kind: "cod_cash_calendar",
    basis: "schedule_from_observed_lags",
    label: LABEL,
    asOf: input.asOf,
    authorizedActions: [],
  };
  if (today === null)
    return {
      ...base,
      couriers: [],
      caveats: [{ code: "invalid_as_of", detail: "asOf is not a valid date." }],
    };
  const caveats: Caveat[] = [];

  // Fold delivered rows; the same AWB with different facts is a conflict and is excluded.
  const byAwb = new Map<string, DeliveredCodShipment[]>();
  for (const row of input.delivered)
    byAwb.set(`${row.courierAccount}\u0000${row.shipmentReference}`, [
      ...(byAwb.get(`${row.courierAccount}\u0000${row.shipmentReference}`) ??
        []),
      row,
    ]);
  const delivered: DeliveredCodShipment[] = [];
  const conflicted: string[] = [];
  let undated = 0;
  for (const rows of byAwb.values()) {
    if (new Set(rows.map((r) => `${r.deliveredOn}|${r.codPaise}`)).size > 1)
      conflicted.push(rows[0].shipmentReference);
    else if (
      dayNumber(rows[0].deliveredOn) === null ||
      paiseValue(rows[0].codPaise) === null
    )
      undated++;
    else delivered.push(rows[0]);
  }
  if (conflicted.length)
    caveats.push({
      code: "source_conflict",
      detail: `Shipments with disagreeing delivery facts are excluded: ${conflicted.sort().join(", ")}.`,
    });
  if (undated)
    caveats.push({
      code: "source_missing",
      detail: `${undated} delivered COD shipment(s) lack a valid delivery date or amount and are excluded.`,
    });

  const reports = new Map<string, CourierRemittances[]>();
  for (const report of input.remittances)
    reports.set(report.courierAccount, [
      ...(reports.get(report.courierAccount) ?? []),
      report,
    ]);
  const couriers = [...new Set(delivered.map((d) => d.courierAccount))].sort();
  const result: CourierCalendar[] = [];

  for (const courier of couriers) {
    const courierCaveats: Caveat[] = [];
    const sets = reports.get(courier) ?? [];
    const allocations = sets.flatMap((s) => s.allocations);
    const through = sets
      .map((s) => dayNumber(s.reportedThrough))
      .filter((d): d is number => d !== null);
    const latestReport = through.length ? Math.max(...through) : null;
    if (!sets.length)
      courierCaveats.push({
        code: "source_missing",
        detail: "No courier remittance report for this account.",
      });
    else if (latestReport === null)
      courierCaveats.push({
        code: "source_missing",
        detail: "The courier report date is unknown.",
      });
    const stale =
      latestReport === null || today - latestReport > config.reportStaleDays;
    if (sets.length && latestReport !== null && stale)
      courierCaveats.push({
        code: "source_stale",
        detail: `The latest courier report is from ${isoDay(latestReport)}; recent payouts may be missing and late flags are withheld.`,
      });

    const mine = delivered
      .filter((d) => d.courierAccount === courier)
      .sort((a, b) => (a.shipmentReference < b.shipmentReference ? -1 : 1));
    const lags: number[] = [];
    let negative = 0;
    const open: {
      shipment: DeliveredCodShipment;
      state: ShipmentState;
      day: number;
    }[] = [];
    let unknownState = 0;
    for (const shipment of mine) {
      const day = dayNumber(shipment.deliveredOn)!;
      const state = stateFor(
        shipment,
        allocations.filter(
          (a) => a.shipment_reference === shipment.shipmentReference,
        ),
      );
      if (state.state === "remitted") {
        const lag = state.remittedOn! - day;
        if (lag < 0) negative++;
        else if (today - day <= config.lagLookbackDays) lags.push(lag);
      } else if (state.state === "unknown") unknownState++;
      else open.push({ shipment, state, day });
    }
    if (negative)
      courierCaveats.push({
        code: "source_conflict",
        detail: `${negative} remittance(s) are dated before delivery and are left out of the lag pattern.`,
      });
    if (unknownState)
      courierCaveats.push({
        code: "unverified",
        detail: `${unknownState} shipment(s) have an unclear courier balance (blank or disagreeing); they are not counted as paid or unpaid.`,
      });

    const enough = lags.length >= config.minLagSamples;
    const lag: LagPattern | null = enough
      ? {
          samples: lags.length,
          medianDays: quantile(lags, 0.5),
          lowDays: quantile(lags, config.windowLowQuantile),
          highDays: quantile(lags, config.windowHighQuantile),
          lateAfterDays: quantile(lags, config.lateQuantile),
          minDays: Math.min(...lags),
          maxDays: Math.max(...lags),
        }
      : null;
    if (!enough)
      courierCaveats.push({
        code: "insufficient_history",
        detail: `${lags.length} fully remitted shipment(s) in the lookback; ${config.minLagSamples} needed for a lag pattern.`,
      });
    if (open.some((o) => o.state.basis === "gross_cod"))
      courierCaveats.push({
        code: "gross_before_deductions",
        detail:
          "Amounts for unremitted shipments are COD collected, before courier fees and deductions.",
      });

    const shipments: ScheduledShipment[] = open.map(
      ({ shipment, state, day }) => {
        const since = today - day;
        let window: ScheduledShipment["window"] = null;
        let late = false;
        if (lag) {
          late = !stale && since > lag.lateAfterDays;
          if (!late) {
            const from = Math.max(today, day + lag.lowDays);
            const to =
              day + lag.highDays >= today
                ? Math.max(from, day + lag.highDays)
                : Math.max(from, day + lag.lateAfterDays);
            window = { from: isoDay(from), to: isoDay(to) };
          }
        }
        return {
          shipmentReference: shipment.shipmentReference,
          orderReference: shipment.orderReference,
          deliveredOn: shipment.deliveredOn!,
          state: state.state as ScheduledShipment["state"],
          outstandingPaise: state.outstanding?.toString() ?? null,
          basis: state.basis,
          window,
          daysSinceDelivery: since,
          late,
        };
      },
    );

    let knownTotal = 0n;
    let unknownCount = 0;
    for (const s of shipments) {
      if (s.outstandingPaise === null) unknownCount++;
      else knownTotal += BigInt(s.outstandingPaise);
    }
    const scheduled = shipments.filter(
      (s) => s.window && s.outstandingPaise !== null,
    );
    const breakpoints = [
      ...new Set(scheduled.flatMap((s) => [s.window!.from, s.window!.to])),
    ].sort();
    const calendar = breakpoints.map((by) => {
      let low = 0n;
      let high = 0n;
      for (const s of scheduled) {
        if (s.window!.to <= by) low += BigInt(s.outstandingPaise!);
        if (s.window!.from <= by) high += BigInt(s.outstandingPaise!);
      }
      return { by, lowPaise: low.toString(), highPaise: high.toString() };
    });
    const late = lag
      ? shipments
          .filter((s) => s.late)
          .map((s) => ({
            shipmentReference: s.shipmentReference,
            daysSinceDelivery: s.daysSinceDelivery,
            usualByDays: lag.lateAfterDays,
            outstandingPaise: s.outstandingPaise,
          }))
      : [];

    const summary = !lag
      ? `${shipments.length} delivered COD shipment(s), ${rupees(knownTotal)} outstanding; no schedule (too few past remittances).`
      : `${shipments.length} delivered COD shipment(s), ${rupees(knownTotal)} outstanding. This courier usually pays ${lag.lowDays}–${lag.highDays} days after delivery (median ${lag.medianDays}, ${lag.samples} remittances).${late.length ? ` ${late.length} later than usual.` : ""}`;
    const id = proposalIdentity(
      "cod_cash_calendar",
      { courier },
      {
        lag,
        shipments: shipments.map((s) => [
          s.shipmentReference,
          s.state,
          s.outstandingPaise,
          s.window,
          s.late,
        ]),
        caveats: courierCaveats.map((c) => c.code),
      },
    );
    result.push({
      courierAccount: courier,
      status: lag ? "scheduled" : "insufficient_history",
      ...id,
      lag,
      outstandingKnownPaise: knownTotal.toString(),
      outstandingUnknownCount: unknownCount,
      calendar,
      late,
      shipments,
      caveats: courierCaveats,
      summary,
      authorizedActions: [],
    });
  }
  return { ...base, couriers: result, caveats };
}
