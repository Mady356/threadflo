/**
 * Stock-count planner (INT-AGT-008 capability 10, build-for-review only).
 *
 * Two steps, each usable on its own:
 *
 *  1. `planStockCount` proposes which bins, shelves or item groups to count today
 *     within a time budget. It ranks by value at risk, days since the last count,
 *     movement since the last count, past variance, and negative or conflicting
 *     stock, and it rotates so that everything is counted within a set horizon.
 *  2. `explainStockCount` takes count results and, for each variance, lists the
 *     recent movements that could account for it (unposted returns, pieces out on
 *     approval, open transfers, pending production receipts, unposted sales) and
 *     proposes an adjustment FOR REVIEW.
 *
 * It stands alone: a shelf list with rough piece counts is enough to plan, and a
 * count sheet with book and counted quantities is enough to explain. Pieces out on
 * approval can come straight from the approval tracker's result.
 *
 * Rules that always hold:
 *  - it never posts an adjustment. Every proposal says `posted: false`;
 *  - an unknown quantity, value or date is unknown, never zero;
 *  - the rotation is arithmetic on the budget supplied. It is a schedule check,
 *    not a forecast;
 *  - labels are untrusted data and are echoed only bounded.
 */
import {
  addCalendarDays,
  businessTimezone,
} from "../../threadflo/business-calendar";
import {
  piecesOutByItem,
  type ApprovalTrackerResult,
} from "./approval-tracker";
import {
  businessDate,
  caveat,
  code,
  daysBetween,
  hash,
  label,
  whole,
  type ShopFloorCaveat,
} from "./shared";

export const STOCK_COUNT_PLAN_SCHEMA = "stock-count-plan-snapshot-v1";
export const STOCK_COUNT_RESULT_SCHEMA = "stock-count-result-snapshot-v1";
export const STOCK_COUNT_VERSION = "stock-count-v1";
export const STOCK_COUNT_NOTICE =
  "A proposal for staff to review. No adjustment is posted and no stock figure is changed.";

/** This agent's choice, not calibrated on real data. A shop can replace them in `policy.weights`. */
export const DEFAULT_COUNT_WEIGHTS = {
  value: 0.35,
  age: 0.25,
  movement: 0.2,
  variance: 0.2,
};
export type CountWeights = typeof DEFAULT_COUNT_WEIGHTS;

export type CountGroup = {
  id: string;
  /** Untrusted display text, echoed bounded. */
  label?: string | null;
  kind: "bin" | "shelf" | "item_group";
  /** Pieces the books show here. May be negative when the books are wrong. `null` = unknown. */
  bookPieces: number | null;
  /** Pieces staff expect to handle, when the book figure cannot be used to size the count. */
  estimatedPieces?: number | null;
  /** Stock value here in paise. `null` = unknown. */
  valuePaise: number | null;
  lastCountedOn: string | null;
  /** Pieces moved in or out since the last count. `null` = unknown. */
  movedSinceLastCount: number | null;
  /** Absolute variance found at the last count, and the pieces counted then. */
  lastVariancePieces?: number | null;
  lastCountedPieces?: number | null;
  /** An item here shows negative stock in the books. */
  negativeStock?: boolean;
  /** Two sources disagree about the stock here. */
  conflictingStock?: boolean;
};

export type StockCountPlanSnapshot = {
  schema: typeof STOCK_COUNT_PLAN_SCHEMA;
  businessId: string;
  timezone?: string | null;
  asOf: string;
  policy: {
    piecesPerHour: number;
    minutesAvailable: number;
    /** Everything should be counted at least once every this many days. */
    horizonDays: number;
    /**
     * A group counted fewer than this many days ago is not proposed again unless its
     * stock is negative or conflicting. Default: a quarter of the horizon, at least 1.
     */
    minDaysBetweenCounts?: number;
    weights?: Partial<CountWeights>;
  };
  groups: CountGroup[];
};

export type CountReason =
  | "negative_stock"
  | "conflicting_stock"
  | "never_counted"
  | "rotation_due"
  | "value_at_risk"
  | "days_since_count"
  | "movement_since_count"
  | "past_variance";

export type RankedGroup = {
  fingerprint: string;
  revision: string;
  groupId: string;
  label: string | null;
  kind: CountGroup["kind"];
  rank: number;
  /** 0 = stock known to be wrong, 1 = needed now to keep the rotation, 2 = by score. */
  tier: 0 | 1 | 2;
  /** 0 to 1, from the components that are known. */
  score: number;
  components: {
    value: number | null;
    age: number | null;
    movement: number | null;
    variance: number | null;
  };
  reasons: CountReason[];
  /** Pieces to handle; `null` when the count cannot be sized. */
  pieces: number | null;
  minutes: number | null;
  daysSinceCount: number | null;
  /** Date by which this group must be counted to stay within the horizon. */
  dueBy: string;
  decision:
    | "count_today"
    | "later"
    | "counted_recently"
    | "does_not_fit_today"
    | "exceeds_budget"
    | "cannot_size";
  caveats: ShopFloorCaveat[];
  authorizedActions: [];
};

export type StockCountPlan = {
  version: typeof STOCK_COUNT_VERSION;
  fingerprint: string;
  revision: string;
  businessId: string;
  asOf: string;
  notice: string;
  budget: {
    piecesPerHour: number;
    minutesAvailable: number;
    capacityPieces: number;
    plannedPieces: number;
    plannedMinutes: number;
  };
  today: RankedGroup[];
  notToday: RankedGroup[];
  rotation: {
    horizonDays: number;
    totalPieces: number | null;
    /** Days needed to count everything once at today's budget. `null` when a size is unknown. */
    daysNeededAtThisBudget: number | null;
    withinHorizon: boolean | null;
    statement: string;
  };
  caveats: ShopFloorCaveat[];
  authorizedActions: [];
};

export function planStockCount(
  snapshot: StockCountPlanSnapshot,
): StockCountPlan {
  if (snapshot?.schema !== STOCK_COUNT_PLAN_SCHEMA)
    throw new Error("stock count: unsupported plan snapshot schema");
  const tz = businessTimezone(snapshot.timezone);
  const asOf = businessDate(snapshot.asOf, tz);
  if (!asOf) throw new Error("stock count: asOf is not a date");
  const { policy } = snapshot;
  for (const key of [
    "piecesPerHour",
    "minutesAvailable",
    "horizonDays",
  ] as const)
    if (!whole(policy?.[key]) || policy[key] === 0)
      throw new Error(
        `stock count: policy.${key} must be a whole number above zero`,
      );
  const weights = { ...DEFAULT_COUNT_WEIGHTS, ...policy.weights };
  for (const value of Object.values(weights))
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      throw new Error("stock count: weights must be non-negative numbers");
  const minGap =
    policy.minDaysBetweenCounts ??
    Math.max(1, Math.floor(policy.horizonDays / 4));
  if (!whole(minGap) || minGap > policy.horizonDays)
    throw new Error(
      "stock count: policy.minDaysBetweenCounts must be a whole number no larger than the horizon",
    );
  const capacity = Math.floor(
    (policy.piecesPerHour * policy.minutesAvailable) / 60,
  );
  const caveats: ShopFloorCaveat[] = [];

  const seen = new Set<string>();
  const groups = (snapshot.groups ?? []).filter((g) => {
    const id = code(g?.id);
    const ok = !!id && !seen.has(id);
    if (!ok)
      caveats.push(
        caveat(
          id ? "source_conflict" : "source_missing",
          `A group ${id ? `repeats id ${id}` : "has no id"} and is left out.`,
          id ? [id] : [],
        ),
      );
    seen.add(id);
    return ok;
  });

  const maxValue = Math.max(
    0,
    ...groups.map((g) => (whole(g.valuePaise) ? g.valuePaise : 0)),
  );
  const maxMoved = Math.max(
    0,
    ...groups.map((g) =>
      whole(g.movedSinceLastCount) ? g.movedSinceLastCount : 0,
    ),
  );
  const round = (n: number) => Math.round(n * 10_000) / 10_000;

  const drafts = groups.map((g) => {
    const id = code(g.id);
    const mine: ShopFloorCaveat[] = [];
    const last = businessDate(g.lastCountedOn, tz);
    const lastOk = last !== null && last <= asOf;
    if (g.lastCountedOn && !lastOk)
      mine.push(
        caveat(
          last ? "source_conflict" : "source_missing",
          "The last count date is unreadable or after today; the group is treated as having no count on record.",
          [id],
        ),
      );
    const daysSinceCount = lastOk ? daysBetween(last, asOf) : null;
    const dueBy = lastOk ? addCalendarDays(last, policy.horizonDays) : asOf;
    const pieces = whole(g.estimatedPieces)
      ? g.estimatedPieces
      : whole(g.bookPieces)
        ? g.bookPieces
        : null;
    if (pieces === null)
      mine.push(
        caveat(
          "source_missing",
          "The number of pieces here is not known (or the books show a negative figure) and no estimate was given, so the time needed cannot be worked out.",
          [id],
        ),
      );
    const negative =
      g.negativeStock === true ||
      (typeof g.bookPieces === "number" && g.bookPieces < 0);
    const components = {
      value: whole(g.valuePaise)
        ? maxValue
          ? round(g.valuePaise / maxValue)
          : 0
        : null,
      age:
        daysSinceCount === null
          ? 1
          : round(Math.min(1, daysSinceCount / policy.horizonDays)),
      movement: whole(g.movedSinceLastCount)
        ? maxMoved
          ? round(g.movedSinceLastCount / maxMoved)
          : 0
        : null,
      variance:
        whole(g.lastVariancePieces) &&
        whole(g.lastCountedPieces) &&
        g.lastCountedPieces > 0
          ? round(Math.min(1, g.lastVariancePieces / g.lastCountedPieces))
          : null,
    };
    const unknown = (
      Object.keys(components) as Array<keyof typeof components>
    ).filter((k) => components[k] === null);
    if (unknown.length)
      mine.push(
        caveat(
          "insufficient_history",
          `Not known for this group: ${unknown.join(", ")}. The score uses only what is known; the unknown parts are not counted as zero.`,
          [id],
        ),
      );
    let weightSum = 0;
    let total = 0;
    for (const key of Object.keys(components) as Array<
      keyof typeof components
    >) {
      const c = components[key];
      if (c === null) continue;
      weightSum += weights[key];
      total += weights[key] * c;
    }
    const reasons: CountReason[] = [];
    if (negative) reasons.push("negative_stock");
    if (g.conflictingStock === true) reasons.push("conflicting_stock");
    if (daysSinceCount === null) reasons.push("never_counted");
    if ((components.value ?? 0) >= 0.5) reasons.push("value_at_risk");
    if (daysSinceCount !== null && components.age >= 0.5)
      reasons.push("days_since_count");
    if ((components.movement ?? 0) >= 0.5) reasons.push("movement_since_count");
    if ((components.variance ?? 0) > 0) reasons.push("past_variance");
    return {
      g,
      id,
      mine,
      pieces,
      daysSinceCount,
      dueBy,
      components,
      reasons,
      score: weightSum ? round(total / weightSum) : 0,
      tier: (negative || g.conflictingStock === true ? 0 : 2) as 0 | 1 | 2,
    };
  });

  // Rotation pressure: walking groups in due-date order, if the pieces due by a date
  // are more than the budget can cover on the days after today, they are needed now.
  const byDue = [...drafts].sort(
    (a, b) =>
      a.dueBy.localeCompare(b.dueBy) ||
      b.score - a.score ||
      a.id.localeCompare(b.id),
  );
  let cumulative = 0;
  let pressedUpTo = -1;
  byDue.forEach((d, index) => {
    cumulative += d.pieces ?? 0;
    const daysLeft = Math.max(0, daysBetween(asOf, d.dueBy));
    if (daysLeft === 0 || cumulative > capacity * daysLeft) pressedUpTo = index;
  });
  byDue.slice(0, pressedUpTo + 1).forEach((d) => {
    if (d.tier === 2) d.tier = 1;
    if (d.daysSinceCount !== null && !d.reasons.includes("rotation_due"))
      d.reasons.push("rotation_due");
  });

  drafts.sort(
    (a, b) =>
      a.tier - b.tier ||
      (a.tier === 1 ? a.dueBy.localeCompare(b.dueBy) : 0) ||
      b.score - a.score ||
      a.id.localeCompare(b.id),
  );

  let remaining = capacity;
  const ranked: RankedGroup[] = drafts.map((d, index) => {
    let decision: RankedGroup["decision"];
    if (d.pieces === null) decision = "cannot_size";
    else if (
      d.tier !== 0 &&
      d.daysSinceCount !== null &&
      d.daysSinceCount < minGap
    )
      decision = "counted_recently";
    else if (d.pieces > capacity) decision = "exceeds_budget";
    else if (d.pieces > remaining)
      decision = d.tier === 2 ? "later" : "does_not_fit_today";
    else {
      decision = "count_today";
      remaining -= d.pieces;
    }
    if (decision === "exceeds_budget")
      d.mine.push(
        caveat(
          "exceeds_budget",
          `This group has ${d.pieces} piece(s); today's budget covers ${capacity}. Split it into shelves or plan a longer session.`,
          [d.id],
        ),
      );
    const state = {
      tier: d.tier,
      score: d.score,
      reasons: d.reasons,
      pieces: d.pieces,
      dueBy: d.dueBy,
      decision,
    };
    return {
      fingerprint: hash(["stock-count-group", snapshot.businessId, d.id]),
      revision: hash(state),
      groupId: d.id,
      label: label(d.g.label) || null,
      kind: d.g.kind,
      rank: index + 1,
      tier: d.tier,
      score: d.score,
      components: d.components,
      reasons: d.reasons,
      pieces: d.pieces,
      minutes:
        d.pieces === null
          ? null
          : Math.ceil((d.pieces * 60) / policy.piecesPerHour),
      daysSinceCount: d.daysSinceCount,
      dueBy: d.dueBy,
      decision,
      caveats: d.mine,
      authorizedActions: [],
    };
  });

  const today = ranked.filter((r) => r.decision === "count_today");
  const plannedPieces = today.reduce((t, r) => t + (r.pieces ?? 0), 0);
  const sized = ranked.every((r) => r.pieces !== null);
  const totalPieces = sized
    ? ranked.reduce((t, r) => t + (r.pieces ?? 0), 0)
    : null;
  const daysNeeded =
    totalPieces === null ||
    capacity === 0 ||
    ranked.some((r) => r.decision === "exceeds_budget")
      ? null
      : Math.ceil(totalPieces / capacity);
  const withinHorizon =
    daysNeeded === null ? null : daysNeeded <= policy.horizonDays;
  if (withinHorizon === false)
    caveats.push(
      caveat(
        "rotation_not_feasible",
        `Counting everything once needs about ${daysNeeded} day(s) at this budget; the horizon is ${policy.horizonDays} day(s).`,
      ),
    );

  return {
    version: STOCK_COUNT_VERSION,
    fingerprint: hash(["stock-count-plan", snapshot.businessId, asOf]),
    revision: hash(ranked.map((r) => [r.groupId, r.revision])),
    businessId: snapshot.businessId,
    asOf,
    notice: STOCK_COUNT_NOTICE,
    budget: {
      piecesPerHour: policy.piecesPerHour,
      minutesAvailable: policy.minutesAvailable,
      capacityPieces: capacity,
      plannedPieces,
      plannedMinutes: Math.ceil((plannedPieces * 60) / policy.piecesPerHour),
    },
    today,
    notToday: ranked.filter((r) => r.decision !== "count_today"),
    rotation: {
      horizonDays: policy.horizonDays,
      totalPieces,
      daysNeededAtThisBudget: daysNeeded,
      withinHorizon,
      statement:
        daysNeeded === null
          ? "Whether everything can be counted within the horizon is not known: a group has no size, or is larger than one day's budget."
          : `At this budget every day, counting everything once takes about ${daysNeeded} day(s) against a horizon of ${policy.horizonDays}. This is arithmetic on the budget, not a forecast.`,
    },
    caveats,
    authorizedActions: [],
  };
}

// ── Explaining count results ──────────────────────────────────────────────────

export type PendingMovementKind =
  | "unposted_return"
  | "out_on_approval"
  | "open_transfer_out"
  | "open_transfer_in"
  | "pending_production_receipt"
  | "unposted_sale";

/**
 * How a movement that is not yet in the books would move the count against the
 * books: +1 = the shelf holds more than the books say, −1 = fewer.
 */
const EFFECT: Record<PendingMovementKind, 1 | -1> = {
  unposted_return: 1,
  open_transfer_in: 1,
  pending_production_receipt: 1,
  out_on_approval: -1,
  open_transfer_out: -1,
  unposted_sale: -1,
};
const WORDS: Record<PendingMovementKind, string> = {
  unposted_return: "returned by a customer and not yet posted",
  open_transfer_in: "received on a transfer that is still open",
  pending_production_receipt: "received from production and not yet posted",
  out_on_approval: "out on approval or sale-or-return",
  open_transfer_out: "sent on a transfer that is still open",
  unposted_sale: "sold and not yet posted",
};

export type PendingMovement = {
  id: string;
  itemCode: string;
  kind: PendingMovementKind;
  quantity: number;
  on: string;
};

export type CountLine = {
  id: string;
  groupId?: string | null;
  itemCode: string;
  bookQuantity: number | null;
  countedQuantity: number | null;
  countedOn: string;
  unitValuePaise?: number | null;
};

export type StockCountResultSnapshot = {
  schema: typeof STOCK_COUNT_RESULT_SCHEMA;
  businessId: string;
  timezone?: string | null;
  policy: {
    /** A variance of this many pieces or more gets "recount first". */
    recountAtPieces: number;
  };
  counts: CountLine[];
  pendingMovements?: PendingMovement[];
  /** Optional result of the approval tracker; pieces still out become `out_on_approval` candidates. */
  approvals?: ApprovalTrackerResult | null;
};

export type VarianceExplanation = {
  fingerprint: string;
  revision: string;
  countId: string;
  groupId: string | null;
  itemCode: string;
  bookQuantity: number | null;
  countedQuantity: number | null;
  /** counted − book. `null` when either is unknown. */
  variance: number | null;
  varianceValuePaise: number | null;
  status:
    | "no_variance"
    | "could_be_accounted_for"
    | "partly_accounted_for"
    | "nothing_found"
    | "abstained";
  candidates: Array<{
    movementId: string;
    kind: PendingMovementKind;
    quantity: number;
    on: string | null;
    statement: string;
  }>;
  /** A set of candidates whose quantities add up exactly to the variance, when one exists. */
  exactMatchIds: string[];
  couldAccountFor: number;
  notAccountedFor: number | null;
  recountFirst: boolean;
  proposedAdjustment: {
    itemCode: string;
    /** Signed pieces to add to the books. */
    quantity: number;
    status: "for_review";
    posted: false;
    basis: string;
  } | null;
  nextStep: string;
  caveats: ShopFloorCaveat[];
  authorizedActions: [];
};

export type StockCountExplanation = {
  version: typeof STOCK_COUNT_VERSION;
  businessId: string;
  notice: string;
  totals: {
    lines: number;
    withVariance: number;
    abstained: number;
    proposedAdjustments: number;
    /** Always 0: this agent posts nothing. */
    postedAdjustments: 0;
  };
  lines: VarianceExplanation[];
  caveats: ShopFloorCaveat[];
  authorizedActions: [];
};

type Candidate = {
  id: string;
  kind: PendingMovementKind;
  quantity: number;
  on: string | null;
};

export function explainStockCount(
  snapshot: StockCountResultSnapshot,
): StockCountExplanation {
  if (snapshot?.schema !== STOCK_COUNT_RESULT_SCHEMA)
    throw new Error("stock count: unsupported result snapshot schema");
  if (
    !whole(snapshot.policy?.recountAtPieces) ||
    snapshot.policy.recountAtPieces === 0
  )
    throw new Error(
      "stock count: policy.recountAtPieces must be a whole number above zero",
    );
  const tz = businessTimezone(snapshot.timezone);
  const caveats: ShopFloorCaveat[] = [];

  const pool = new Map<string, Candidate[]>();
  const put = (itemCode: string, candidate: Candidate) =>
    pool.set(itemCode, [...(pool.get(itemCode) ?? []), candidate]);
  const seen = new Set<string>();
  for (const m of snapshot.pendingMovements ?? []) {
    const id = code(m?.id);
    const itemCode = code(m?.itemCode);
    const on = businessDate(m?.on, tz);
    if (
      !id ||
      seen.has(id) ||
      !itemCode ||
      !(m.kind in EFFECT) ||
      !whole(m.quantity) ||
      !m.quantity ||
      !on
    ) {
      caveats.push(
        caveat(
          id && seen.has(id) ? "source_conflict" : "source_missing",
          `Pending movement ${id || "(no id)"} has no id, item, known kind, whole quantity or date (or repeats an id) and is not used.`,
          id ? [id] : [],
        ),
      );
      continue;
    }
    seen.add(id);
    put(itemCode, { id, kind: m.kind, quantity: m.quantity, on });
  }
  let approvalsUnreconciled: string[] = [];
  const approvalsAsOf = snapshot.approvals?.asOf ?? null;
  if (snapshot.approvals) {
    for (const out of piecesOutByItem(snapshot.approvals))
      // Skip when the same pieces were also listed by hand, so they are not offered twice.
      if (
        !(pool.get(out.itemCode) ?? []).some(
          (c) => c.kind === "out_on_approval",
        )
      )
        put(out.itemCode, {
          id: `approval:${out.itemCode}`,
          kind: "out_on_approval",
          quantity: out.quantity,
          on: snapshot.approvals.asOf,
        });
    approvalsUnreconciled = snapshot.approvals.stockPosition
      .filter((p) => p.unreconciledOutwardIds.length)
      .map((p) => p.itemCode);
  }

  const perItem = new Map<string, number>();
  for (const line of snapshot.counts ?? [])
    perItem.set(
      `${code(line?.groupId)}|${code(line?.itemCode)}`,
      (perItem.get(`${code(line?.groupId)}|${code(line?.itemCode)}`) ?? 0) + 1,
    );

  const lines: VarianceExplanation[] = (snapshot.counts ?? []).map((line) => {
    const countId = code(line?.id);
    const itemCode = code(line?.itemCode);
    const groupId = code(line?.groupId) || null;
    const countedOn = businessDate(line?.countedOn, tz);
    const mine: ShopFloorCaveat[] = [];
    const book = Number.isSafeInteger(line?.bookQuantity)
      ? (line.bookQuantity as number)
      : null;
    const counted = whole(line?.countedQuantity) ? line.countedQuantity : null;
    if (!itemCode)
      mine.push(
        caveat("source_missing", "The count line names no item.", [countId]),
      );
    if (book === null)
      mine.push(
        caveat(
          "source_missing",
          "The book quantity is not supplied, so no variance is given.",
          [countId],
        ),
      );
    if (counted === null)
      mine.push(
        caveat(
          "source_missing",
          "The counted quantity is not supplied. It is not assumed to be zero.",
          [countId],
        ),
      );
    if (!countedOn)
      mine.push(
        caveat("source_missing", "The count has no readable date.", [countId]),
      );
    if ((perItem.get(`${groupId ?? ""}|${itemCode}`) ?? 0) > 1)
      mine.push(
        caveat(
          "source_conflict",
          "This item was counted more than once in the same place; the counts are not combined.",
          [countId],
        ),
      );
    const base = {
      fingerprint: hash([
        "stock-count-line",
        snapshot.businessId,
        groupId,
        itemCode,
        countedOn,
      ]),
      countId,
      groupId,
      itemCode,
      bookQuantity: book,
      countedQuantity: counted,
      authorizedActions: [] as [],
    };
    if (mine.length)
      return {
        ...base,
        revision: hash(["abstained", mine.map((c) => c.code)]),
        variance: null,
        varianceValuePaise: null,
        status: "abstained",
        candidates: [],
        exactMatchIds: [],
        couldAccountFor: 0,
        notAccountedFor: null,
        recountFirst: false,
        proposedAdjustment: null,
        nextStep: "Complete or correct the count line, then run this again.",
        caveats: mine,
      };

    const variance = counted! - book!;
    const size = Math.abs(variance);
    const sign = Math.sign(variance);
    if (book! < 0)
      mine.push(
        caveat(
          "source_conflict",
          "The books show negative stock for this item, so the book figure itself needs checking.",
          [countId],
        ),
      );
    const usable = (pool.get(itemCode) ?? []).filter(
      (c) => c.on === null || c.on <= countedOn!,
    );
    if (
      approvalsAsOf &&
      approvalsAsOf !== countedOn &&
      (pool.get(itemCode) ?? []).some((c) => c.id.startsWith("approval:"))
    )
      mine.push(
        caveat(
          approvalsAsOf > countedOn! ? "source_conflict" : "source_stale",
          approvalsAsOf > countedOn!
            ? `The approval register is as of ${approvalsAsOf}, after this count; pieces out on approval are not offered as a reason.`
            : `The approval register is as of ${approvalsAsOf}, before this count on ${countedOn}; pieces may have come back since.`,
          [countId],
        ),
      );
    const candidates =
      variance === 0 ? [] : usable.filter((c) => EFFECT[c.kind] === sign);
    if (variance !== 0 && approvalsUnreconciled.includes(itemCode))
      mine.push(
        caveat(
          "source_conflict",
          "The approval register does not reconcile for this item, so pieces out on approval may be missing from this list.",
          [countId],
        ),
      );
    const available = candidates.reduce((t, c) => t + c.quantity, 0);
    const couldAccountFor = Math.min(size, available);
    const notAccountedFor = size - couldAccountFor;
    const exact = variance === 0 ? [] : exactSubset(candidates, size);
    const recountFirst = size >= snapshot.policy.recountAtPieces;
    const status: VarianceExplanation["status"] =
      variance === 0
        ? "no_variance"
        : couldAccountFor === 0
          ? "nothing_found"
          : notAccountedFor === 0
            ? "could_be_accounted_for"
            : "partly_accounted_for";
    const unit = whole(line.unitValuePaise) ? line.unitValuePaise : null;
    const proposedAdjustment =
      variance !== 0 && notAccountedFor > 0
        ? {
            itemCode,
            quantity: sign * notAccountedFor,
            status: "for_review" as const,
            posted: false as const,
            basis:
              couldAccountFor > 0
                ? `Counted ${counted}, books ${book}. ${couldAccountFor} piece(s) could be accounted for by movements not yet posted; ${notAccountedFor} are not.`
                : `Counted ${counted}, books ${book}. No pending movement was found for this item.`,
          }
        : null;
    const nextStep =
      variance === 0
        ? "Nothing to do."
        : recountFirst
          ? "Recount this item before anything else: the variance is at or above the shop's recount level."
          : notAccountedFor === 0
            ? "Post or confirm the listed movements first, then compare again. No adjustment is proposed, because adjusting as well would count them twice."
            : couldAccountFor > 0
              ? "Post or confirm the listed movements first; then review the proposed adjustment for the rest."
              : "Review the proposed adjustment.";
    const shown = candidates.map((c) => ({
      movementId: c.id,
      kind: c.kind,
      quantity: c.quantity,
      on: c.on,
      statement: `${c.quantity} piece(s) ${WORDS[c.kind]}.`,
    }));
    return {
      ...base,
      revision: hash([
        variance,
        shown.map((c) => [c.movementId, c.quantity]),
        proposedAdjustment?.quantity ?? 0,
      ]),
      variance,
      varianceValuePaise: unit === null ? null : variance * unit,
      status,
      candidates: shown,
      exactMatchIds: exact,
      couldAccountFor,
      notAccountedFor,
      recountFirst,
      proposedAdjustment,
      nextStep,
      caveats: mine,
    };
  });

  return {
    version: STOCK_COUNT_VERSION,
    businessId: snapshot.businessId,
    notice: STOCK_COUNT_NOTICE,
    totals: {
      lines: lines.length,
      withVariance: lines.filter((l) => (l.variance ?? 0) !== 0).length,
      abstained: lines.filter((l) => l.status === "abstained").length,
      proposedAdjustments: lines.filter((l) => l.proposedAdjustment).length,
      postedAdjustments: 0,
    },
    lines,
    caveats,
    authorizedActions: [],
  };
}

/** Smallest set of candidates (first in id order on ties) whose quantities add up to `target`. */
function exactSubset(candidates: Candidate[], target: number): string[] {
  const rows = [...candidates]
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, 16);
  let best: string[] | null = null;
  const walk = (index: number, left: number, picked: string[]) => {
    if (left === 0) {
      if (!best || picked.length < best.length) best = [...picked];
      return;
    }
    if (
      index === rows.length ||
      left < 0 ||
      (best && picked.length + 1 >= best.length)
    )
      return;
    walk(index + 1, left - rows[index].quantity, [...picked, rows[index].id]);
    walk(index + 1, left, picked);
  };
  walk(0, target, []);
  return best ?? [];
}
