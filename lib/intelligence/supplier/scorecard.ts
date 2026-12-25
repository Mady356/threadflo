/**
 * Supplier scorecard.
 *
 * Counts from receipts, QC outcomes, returns and price history, inside a recency
 * window. Each component is reported as "x of y" and only when it has enough
 * samples; otherwise it says how many it had. Wording is factual. There is no
 * overall number unless every component is measured.
 */
import {
  type Caveat,
  NO_ACTIONS,
  type NoActions,
  addDays,
  basisPoints,
  fingerprint,
  formatBps,
  isIsoDate,
  isPaise,
  normaliseName,
  normaliseUnit,
  quote,
  revision,
} from "./shared";

export type ScoreReceipt = {
  supplier: string;
  receiptId: string;
  receivedDate: string | null;
  /** The date promised for this delivery. null = none recorded. */
  expectedDate: string | null;
  orderedQty: number | null;
  receivedQty: number | null;
};
export type ScoreQc = {
  supplier: string;
  date: string | null;
  inspectedQty: number | null;
  defectQty: number | null;
};
export type ScoreReturn = {
  supplier: string;
  date: string | null;
  qty: number | null;
  /** Did the supplier accept the return? null = not recorded. */
  accepted: boolean | null;
};
export type ScorePrice = {
  supplier: string;
  item: string;
  unit: string | null;
  date: string | null;
  ratePaise: number | null;
};

export type ScorecardThresholds = {
  /** Only records dated within this many days up to asOf are counted. */
  windowDays: number;
  /** Fewest samples for a component to be reported as a rate. */
  minSamples: number;
};
export const SCORECARD_DEFAULTS: ScorecardThresholds = {
  windowDays: 180,
  minSamples: 5,
};

export type ScorecardInput = {
  asOf: string;
  receipts?: ScoreReceipt[];
  qc?: ScoreQc[];
  returns?: ScoreReturn[];
  prices?: ScorePrice[];
  thresholds?: Partial<ScorecardThresholds>;
};

export type Component = {
  status: "measured" | "insufficient_history" | "source_missing";
  /** Events counted (e.g. on-time receipts). null unless measured. */
  count: number | null;
  /** Samples the rate is out of. Always reported, including when too few. */
  samples: number;
  rateBps: number | null;
  statement: string;
};

export type SupplierScorecard = {
  supplier: string;
  fingerprint: string;
  revision: string;
  onTime: Component;
  shortSupply: Component;
  defects: Component;
  returns: Component & {
    accepted: number;
    refused: number;
    outcomeNotRecorded: number;
  };
  priceDrift: Component & {
    items: {
      item: string;
      unit: string;
      firstDate: string;
      lastDate: string;
      firstRatePaise: number;
      lastRatePaise: number;
      changeBps: number | null;
    }[];
  };
  /** Present only when every component is measured. Equal weights; this agent's choice. */
  overall: { scoreBps: number; method: string } | null;
  caveats: Caveat[];
};

export type ScorecardResult = {
  kind: "supplier_scorecard";
  fingerprint: string;
  revision: string;
  asOf: string;
  window: { from: string; to: string; days: number };
  minSamples: number;
  suppliers: SupplierScorecard[];
  caveats: Caveat[];
  authorizedActions: NoActions;
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const num = (value: number | null): value is number =>
  value !== null && Number.isFinite(value) && value >= 0;

export function scoreSuppliers(input: ScorecardInput): ScorecardResult {
  if (!isIsoDate(input.asOf))
    throw new Error("asOf must be an ISO date (YYYY-MM-DD).");
  const t = { ...SCORECARD_DEFAULTS, ...input.thresholds };
  const from = addDays(input.asOf, -t.windowDays);
  const inWindow = (date: string | null): date is string =>
    isIsoDate(date) && date >= from && date <= input.asOf;
  const span = `in the ${t.windowDays} days to ${input.asOf}`;
  const names = new Map<string, string>();
  const note = (supplier: string) => {
    const key = normaliseName(supplier);
    if (key && !names.has(key)) names.set(key, quote(supplier, 60));
    return key;
  };
  const of = <T extends { supplier: string }>(rows: T[] | undefined) => {
    const map = new Map<string, T[]>();
    for (const row of rows ?? []) {
      const key = note(row.supplier);
      if (key) map.set(key, [...(map.get(key) ?? []), row]);
    }
    return map;
  };
  const receipts = of(input.receipts),
    qc = of(input.qc),
    returns = of(input.returns),
    prices = of(input.prices);

  const rate = (
    supplied: boolean,
    count: number,
    samples: number,
    measured: (bps: number) => string,
    what: string,
  ): Component => {
    if (!supplied)
      return {
        status: "source_missing",
        count: null,
        samples: 0,
        rateBps: null,
        statement: `No ${what} were supplied.`,
      };
    if (samples < t.minSamples)
      return {
        status: "insufficient_history",
        count: null,
        samples,
        rateBps: null,
        statement: `Only ${samples} ${what} ${span}; at least ${t.minSamples} are needed before a rate is shown.`,
      };
    const bps = basisPoints(count, samples) ?? 0;
    return {
      status: "measured",
      count,
      samples,
      rateBps: bps,
      statement: measured(bps),
    };
  };

  const suppliers: SupplierScorecard[] = [...names]
    .sort(([a], [b]) => cmp(a, b))
    .map(([key, supplier]) => {
      const caveats: Caveat[] = [];
      const allReceipts = receipts.get(key) ?? [];
      const rec = allReceipts.filter((r) => inWindow(r.receivedDate));
      const undated = allReceipts.filter(
        (r) => !isIsoDate(r.receivedDate),
      ).length;
      if (undated)
        caveats.push({
          code: "source_missing",
          detail: `${undated} receipt(s) had no usable received date and are left out of every count.`,
        });

      const timed = rec.filter((r) => isIsoDate(r.expectedDate));
      const noPromise = rec.length - timed.length;
      const onTimeCount = timed.filter(
        (r) => r.receivedDate! <= r.expectedDate!,
      ).length;
      const onTime = rate(
        input.receipts !== undefined,
        onTimeCount,
        timed.length,
        (bps) =>
          `${onTimeCount} of ${timed.length} receipts with a promised date arrived on or before it (${formatBps(bps)}) ${span}.`,
        "receipts with a promised date",
      );
      if (noPromise)
        caveats.push({
          code: "no_date_promised",
          detail: `${noPromise} receipt(s) had no promised date and are left out of the on-time count.`,
        });

      const measuredQty = rec.filter(
        (r) => num(r.orderedQty) && r.orderedQty > 0 && num(r.receivedQty),
      );
      if (measuredQty.length < rec.length)
        caveats.push({
          code: "source_missing",
          detail: `${rec.length - measuredQty.length} receipt(s) had no ordered or received quantity and are left out of the short-supply count.`,
        });
      const shortCount = measuredQty.filter(
        (r) => r.receivedQty! < r.orderedQty!,
      ).length;
      const shortSupply = rate(
        input.receipts !== undefined,
        shortCount,
        measuredQty.length,
        (bps) =>
          `${shortCount} of ${measuredQty.length} receipts came with less than was ordered (${formatBps(bps)}) ${span}.`,
        "receipts with both quantities",
      );

      const checks = (qc.get(key) ?? []).filter(
        (q) =>
          inWindow(q.date) &&
          num(q.inspectedQty) &&
          q.inspectedQty > 0 &&
          num(q.defectQty),
      );
      const inspected = checks.reduce((n, q) => n + q.inspectedQty!, 0);
      const defective = checks.reduce((n, q) => n + q.defectQty!, 0);
      const defectsBase = rate(
        input.qc !== undefined,
        checks.length,
        checks.length,
        () => "",
        "QC checks with counts",
      );
      const defects: Component =
        defectsBase.status !== "measured"
          ? defectsBase
          : {
              status: "measured",
              count: defective,
              samples: checks.length,
              rateBps: basisPoints(defective, inspected),
              statement: `${defective} of ${inspected} units inspected across ${checks.length} QC checks were marked defective (${formatBps(basisPoints(defective, inspected) ?? 0)}) ${span}.`,
            };

      const ret = (returns.get(key) ?? []).filter((r) => inWindow(r.date));
      const accepted = ret.filter((r) => r.accepted === true).length;
      const refused = ret.filter((r) => r.accepted === false).length;
      const outcomeNotRecorded = ret.length - accepted - refused;
      // Returns are counted against receipts: a supplier with enough receipts and no returns has a real 0.
      const returnsBase = rate(
        input.returns !== undefined && input.receipts !== undefined,
        ret.length,
        rec.length,
        () =>
          `${ret.length} return(s) against ${rec.length} receipts ${span}. ${accepted} accepted by the supplier, ${refused} refused, ${outcomeNotRecorded} with no outcome recorded.`,
        "receipts to count returns against",
      );
      const returnsComponent = {
        ...returnsBase,
        accepted,
        refused,
        outcomeNotRecorded,
      };
      if (returnsBase.status === "source_missing")
        returnsComponent.statement =
          "Returns need both a returns list and receipts to count them against.";

      const series = new Map<
        string,
        { item: string; unit: string; points: { date: string; rate: number }[] }
      >();
      for (const p of prices.get(key) ?? []) {
        const unit = normaliseUnit(p.unit),
          item = normaliseName(p.item);
        if (
          !inWindow(p.date) ||
          !unit ||
          !item ||
          !isPaise(p.ratePaise) ||
          p.ratePaise <= 0
        )
          continue;
        const k = `${item}|${unit}`;
        const entry = series.get(k) ?? {
          item: quote(p.item, 60),
          unit,
          points: [],
        };
        entry.points.push({ date: p.date, rate: p.ratePaise });
        series.set(k, entry);
      }
      const items = [...series]
        .sort(([a], [b]) => cmp(a, b))
        .flatMap(([, entry]) => {
          const points = entry.points.sort((a, b) => cmp(a.date, b.date));
          const first = points[0],
            last = points[points.length - 1];
          if (first.date === last.date) return [];
          return [
            {
              item: entry.item,
              unit: entry.unit,
              firstDate: first.date,
              lastDate: last.date,
              firstRatePaise: first.rate,
              lastRatePaise: last.rate,
              changeBps: basisPoints(last.rate - first.rate, first.rate),
            },
          ];
        });
      const up = items.filter((i) => (i.changeBps ?? 0) > 0).length,
        down = items.filter((i) => (i.changeBps ?? 0) < 0).length;
      const priceDrift = {
        ...(input.prices === undefined
          ? {
              status: "source_missing" as const,
              count: null,
              samples: 0,
              rateBps: null,
              statement: "No price history was supplied.",
            }
          : !items.length
            ? {
                status: "insufficient_history" as const,
                count: null,
                samples: 0,
                rateBps: null,
                statement: `No item has two dated prices in the same unit ${span}, so no price change is shown.`,
              }
            : {
                status: "measured" as const,
                count: up,
                samples: items.length,
                rateBps: null,
                statement: `Of ${items.length} item(s) with two or more dated prices ${span}: ${up} went up, ${down} went down, ${items.length - up - down} unchanged. First and last price are compared; nothing is projected.`,
              }),
        items,
      };

      const parts = [
        onTime,
        shortSupply,
        defects,
        returnsComponent,
        priceDrift,
      ];
      const overall = parts.every((c) => c.status === "measured")
        ? {
            scoreBps: Math.round(
              (onTime.rateBps! +
                (10_000 - shortSupply.rateBps!) +
                (10_000 - (defects.rateBps ?? 0)) +
                (10_000 - Math.min(10_000, returnsComponent.rateBps!))) /
                4,
            ),
            method:
              "Equal-weight mean of on-time rate, (1 − short-supply rate), (1 − defect rate) and (1 − returns per receipt). Price change is not part of it. The weights are this agent's choice and are not calibrated on real data.",
          }
        : null;
      if (!overall)
        caveats.push({
          code: "insufficient_history",
          detail:
            "No overall number is shown because at least one component is not measured.",
        });
      const body = {
        onTime,
        shortSupply,
        defects,
        returns: returnsComponent,
        priceDrift,
        overall,
        caveats,
      };
      return {
        supplier,
        fingerprint: fingerprint("supplier-scorecard", key),
        revision: revision(body),
        ...body,
      };
    });

  const caveats: Caveat[] = [
    {
      code: "records_only",
      detail:
        "Counts come only from the records supplied. They describe what was recorded, not why it happened.",
    },
  ];
  if (!suppliers.length)
    caveats.push({
      code: "source_missing",
      detail: "No supplier records were supplied.",
    });
  return {
    kind: "supplier_scorecard",
    fingerprint: fingerprint(
      "supplier-scorecards",
      suppliers.map((s) => s.fingerprint),
    ),
    revision: revision([input.asOf, t, suppliers.map((s) => s.revision)]),
    asOf: input.asOf,
    window: { from, to: input.asOf, days: t.windowDays },
    minSamples: t.minSamples,
    suppliers,
    caveats,
    authorizedActions: NO_ACTIONS,
  };
}
