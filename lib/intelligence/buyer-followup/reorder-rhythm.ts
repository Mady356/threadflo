/**
 * Buyer reorder rhythm (build-for-review, INT-AGT-008). Pure and deterministic.
 *
 * From each wholesale buyer's own dated purchase history, by category and (when recorded) design family,
 * it describes the buyer's buying CADENCE: median gap, spread and last purchase, and whether the buyer is
 * "early", "due" or "overdue" against that cadence. It is a description of recorded behaviour, NOT a
 * demand forecast: `forecast.demand` stays disabled (lib/intelligence/capabilities.ts). It never predicts
 * quantities.
 *
 * Buyers whose purchases cluster before festivals in a supplied calendar are marked "seasonal" and timed
 * against their next festival instead of a gap. Below `minOrders` distinct order dates it abstains with
 * `insufficient_history`; irregular gaps abstain with `irregular_cadence`.
 *
 * Due or overdue buyers become reorder-nudge candidates for Buyer Follow-up, except when a buyer is on
 * credit hold, has an overdue or held balance, is over the credit limit, or payment status cannot be read.
 * Those are held and the payment follow-up is surfaced instead. Nothing is sent or written.
 */
import {
  addDays,
  cleanText,
  daysBetween,
  hash,
  isIsoDate,
} from "../wholesale-catalogue/text";
import { rhythmNudge, type RhythmNudgeItem } from "./drafts";
import { buildFollowups } from "./engine";
import type {
  BuyerPosition,
  Draft,
  FollowupCase,
  FollowupResult,
  FollowupSnapshot,
  WholesaleBuyer,
} from "./types";

export type RhythmPurchase = {
  id: string;
  buyerId: string;
  /** YYYY-MM-DD in the merchant's reporting day. */
  date: string;
  /** Merchant category (e.g. "Kurtas"). DATA only. null = not recorded (excluded with a caveat). */
  category: string | null;
  /** Optional design family within the category (e.g. "Chikankari"). DATA only. */
  designFamily?: string | null;
};

export type FestivalWindow = {
  id: string;
  /** Festival name, e.g. "Diwali". Used to match a buyer's festivals across years. */
  name: string;
  start: string;
  end: string;
};

export type RhythmPolicy = {
  /** Distinct order dates needed before a cadence is described. Default 4 (three gaps). */
  minOrders?: number;
  /** A purchase this many days before a festival's start (up to its end) counts as festival-linked. Default 30. */
  festivalLeadDays?: number;
  /** Seasonal when at least this share of orders is festival-linked. Default 0.75. */
  seasonalShare?: number;
  /** ...and that share beats the share of calendar days inside festival windows by at least this. Default 0.25. */
  seasonalLift?: number;
  /** Steady when the median absolute deviation of gaps is at most this fraction of the median gap. Default 0.35. */
  steadySpreadRatio?: number;
  /** Tolerance around the median gap is max(this, 20% of median, MAD). Default 7 days. */
  minToleranceDays?: number;
};

export type ReorderRhythmInput = {
  /** The Buyer Follow-up snapshot: buyers (incl. optional `creditHold`), invoices, payments, access, asOf. */
  followup: FollowupSnapshot;
  purchases: RhythmPurchase[];
  /** Festival calendar. null/empty = not supplied: no buyer can be marked seasonal (caveat). */
  festivals: FestivalWindow[] | null;
  policy?: RhythmPolicy;
};

export type RhythmPattern = "steady" | "seasonal" | "irregular" | "unknown";
export type RhythmStatus =
  | "early"
  | "due"
  | "overdue"
  | "covered_this_season"
  | "insufficient_history"
  | "irregular_cadence"
  | "no_upcoming_festival";

export type BuyerRhythm = {
  buyerId: string;
  level: "category" | "design_family";
  category: string;
  designFamily: string | null;
  orders: number;
  firstOrderOn: string | null;
  lastOrderOn: string | null;
  daysSinceLast: number | null;
  medianGapDays: number | null;
  spread: { minGapDays: number; maxGapDays: number; madDays: number } | null;
  toleranceDays: number | null;
  usualNextOn: string | null;
  pattern: RhythmPattern;
  festivalLinkedShare: number | null;
  nextFestival: { id: string; name: string; start: string } | null;
  status: RhythmStatus;
  /** Always says "cadence" and "not a forecast". */
  label: string;
  evidence: string[];
};

export type NudgeHold =
  | "credit_hold"
  | "payment_overdue"
  | "credit_over_limit"
  | "invoice_held_for_review"
  | "payment_status_unknown"
  | "no_marketing"
  | "recently_contacted";

export type ReorderNudgeCandidate = {
  /** Same fingerprint Buyer Follow-up uses for this buyer's reorder_nudge case. */
  fingerprint: string;
  revision: string;
  buyerId: string;
  status: "ready_for_staff" | "held";
  holds: NudgeHold[];
  reasons: string[];
  rhythms: Array<{
    category: string;
    designFamily: string | null;
    status: "due" | "overdue";
  }>;
  /** When held for money reasons: the payment follow-up to surface instead. */
  paymentFollowup: {
    kind: "payment_reminder" | "review_flag" | "credit_hold_review";
    fingerprint: string | null;
    reason: string;
  } | null;
  evidence: string[];
  draft: Draft | null;
};

export type ReorderRhythmResult = {
  agent: "buyer-followup.reorder-rhythm";
  status: "described" | "abstained";
  merchantId: string;
  asOf: string;
  /** Always present: this output is a cadence, not a forecast. */
  kind: "cadence_not_forecast";
  rhythms: BuyerRhythm[];
  candidates: ReorderNudgeCandidate[];
  caveats: string[];
  authorizedActions: [];
};

const DAY_CAP = 3660;

function median(sorted: number[]) {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const sortNum = (a: number, b: number) => a - b;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A category / family name fit to show staff and put in a draft: a few plain words, else null. */
export function plainLabel(value: unknown): string | null {
  const { text, redacted } = cleanText(value, 40);
  if (!text || redacted || text.split(" ").length > 4) return null;
  return /^[\p{L}\p{M}][\p{L}\p{M} &'/-]*$/u.test(text) ? text : null;
}

function inWindow(date: string, f: FestivalWindow, lead: number) {
  return date >= addDays(f.start, -lead) && date <= f.end;
}

type Group = {
  buyerId: string;
  level: BuyerRhythm["level"];
  category: string;
  family: string | null;
  dates: string[];
  ids: string[];
};

function describe(
  g: Group,
  asOf: string,
  festivals: FestivalWindow[],
  calendarCovers: (first: string) => boolean,
  p: Required<RhythmPolicy>,
): BuyerRhythm {
  const dates = [...new Set(g.dates)].sort();
  const first = dates[0] ?? null;
  const last = dates.at(-1) ?? null;
  const subject = g.family ? `${g.category} (${g.family})` : g.category;
  const base: BuyerRhythm = {
    buyerId: g.buyerId,
    level: g.level,
    category: g.category,
    designFamily: g.family,
    orders: dates.length,
    firstOrderOn: first,
    lastOrderOn: last,
    daysSinceLast: last ? daysBetween(last, asOf) : null,
    medianGapDays: null,
    spread: null,
    toleranceDays: null,
    usualNextOn: null,
    pattern: "unknown",
    festivalLinkedShare: null,
    nextFestival: null,
    status: "insufficient_history",
    label: `${dates.length} recorded order date${dates.length === 1 ? "" : "s"} for ${subject}; at least ${p.minOrders} are needed to describe a buying cadence.`,
    evidence: [...new Set(g.ids)].sort().map((id) => `purchase:${id}`),
  };
  if (dates.length < p.minOrders) return base;

  const gaps = dates
    .slice(1)
    .map((d, i) => daysBetween(dates[i], d))
    .sort(sortNum);
  const med = median(gaps);
  const mad = median(gaps.map((x) => Math.abs(x - med)).sort(sortNum));
  const tolerance = Math.max(p.minToleranceDays, Math.round(med * 0.2), mad);
  const since = daysBetween(last as string, asOf);
  const out: BuyerRhythm = {
    ...base,
    medianGapDays: med,
    spread: { minGapDays: gaps[0], maxGapDays: gaps.at(-1)!, madDays: mad },
    toleranceDays: tolerance,
  };

  // Seasonal test, only when the calendar covers this history.
  if (festivals.length && calendarCovers(first as string)) {
    const linked = dates.filter((d) =>
      festivals.some((f) => inWindow(d, f, p.festivalLeadDays)),
    );
    const share = linked.length / dates.length;
    let covered = 0;
    const span = Math.min(DAY_CAP, daysBetween(first as string, asOf));
    for (let i = 0; i <= span; i++) {
      const d = addDays(first as string, i);
      if (festivals.some((f) => inWindow(d, f, p.festivalLeadDays))) covered++;
    }
    const baseRate = covered / (span + 1);
    out.festivalLinkedShare = Math.round(share * 100) / 100;
    if (share >= p.seasonalShare && share - baseRate >= p.seasonalLift) {
      out.pattern = "seasonal";
      const names = new Set(
        festivals
          .filter((f) => dates.some((d) => inWindow(d, f, p.festivalLeadDays)))
          .map((f) => f.name),
      );
      const next = festivals
        .filter((f) => names.has(f.name) && f.end >= asOf)
        .sort((a, b) => cmp(a.start, b.start))[0];
      const basis = `${linked.length} of ${dates.length} past orders were in the ${p.festivalLeadDays} days before a festival`;
      if (!next) {
        out.status = "no_upcoming_festival";
        out.label = `Seasonal buyer of ${subject} (${basis}); the calendar has no upcoming festival they usually buy for. Buying cadence from recorded history, not a forecast.`;
        return out;
      }
      out.nextFestival = { id: next.id, name: next.name, start: next.start };
      const windowStart = addDays(next.start, -p.festivalLeadDays);
      const name = plainLabel(next.name) ?? "the next festival";
      if (asOf < windowStart) out.status = "early";
      else if ((last as string) >= windowStart)
        out.status = "covered_this_season";
      else out.status = asOf < next.start ? "due" : "overdue";
      out.usualNextOn = windowStart;
      out.label =
        `Seasonal buyer of ${subject}: ${basis}. ${name} starts ${next.start}; their usual buying window opens ${windowStart}. ` +
        `Last order ${since} days ago. Buying cadence from recorded history, not a forecast.`;
      return out;
    }
  }

  if (mad > med * p.steadySpreadRatio || med === 0) {
    out.pattern = "irregular";
    out.status = "irregular_cadence";
    out.label = `Gaps between ${subject} orders vary too much (${gaps[0]} to ${gaps.at(-1)} days) to describe a steady cadence; no due date is given.`;
    return out;
  }
  out.pattern = "steady";
  out.usualNextOn = addDays(last as string, med);
  out.status =
    since > med + tolerance
      ? "overdue"
      : since >= med - tolerance
        ? "due"
        : "early";
  out.label =
    `Usually reorders ${subject} every ~${med} days (median of ${gaps.length} gaps; range ${gaps[0]} to ${gaps.at(-1)}); ` +
    `last order ${since} days ago (${last}). Buying cadence from recorded history, not a forecast.`;
  return out;
}

function shortReason(r: BuyerRhythm) {
  const cat = plainLabel(r.category)?.toLowerCase() ?? "their usual range";
  const fam = r.designFamily ? plainLabel(r.designFamily) : null;
  const subject = r.designFamily ? `${cat} (${fam ?? "a design family"})` : cat;
  if (r.pattern === "seasonal" && r.nextFestival)
    return `usually stocks ${subject} before ${plainLabel(r.nextFestival.name) ?? "festivals"}; buying window opened ${r.usualNextOn} with no order yet this season; last order ${r.daysSinceLast} days ago`;
  return `usually reorders ${subject} every ~${r.medianGapDays} days; last order ${r.daysSinceLast} days ago`;
}

function abstain(
  input: ReorderRhythmInput,
  caveat: string,
): ReorderRhythmResult {
  return {
    agent: "buyer-followup.reorder-rhythm",
    status: "abstained",
    merchantId: input.followup.merchantId,
    asOf: input.followup.asOf,
    kind: "cadence_not_forecast",
    rhythms: [],
    candidates: [],
    caveats: [caveat],
    authorizedActions: [],
  };
}

export function buildReorderRhythm(
  input: ReorderRhythmInput,
): ReorderRhythmResult {
  const snap = input.followup;
  const asOf = snap.asOf;
  if (!isIsoDate(asOf))
    return abstain(input, "Report date is missing or invalid.");
  if (!snap.access.orders)
    return abstain(
      input,
      "permission: no permission to read order history; no cadence can be described.",
    );
  const p: Required<RhythmPolicy> = {
    minOrders: Math.max(3, Math.floor(input.policy?.minOrders ?? 4)),
    festivalLeadDays: Math.max(0, input.policy?.festivalLeadDays ?? 30),
    seasonalShare: input.policy?.seasonalShare ?? 0.75,
    seasonalLift: input.policy?.seasonalLift ?? 0.25,
    steadySpreadRatio: input.policy?.steadySpreadRatio ?? 0.35,
    minToleranceDays: input.policy?.minToleranceDays ?? 7,
  };
  const caveats: string[] = [
    "This is each buyer's own buying cadence from recorded orders, not a demand forecast (forecast.demand is disabled).",
  ];

  const festivals = (input.festivals ?? [])
    .filter((f) => {
      const ok = isIsoDate(f.start) && isIsoDate(f.end) && f.start <= f.end;
      if (!ok)
        caveats.push(
          `Festival ${cleanText(f.id, 40).text} has invalid dates; ignored.`,
        );
      return ok;
    })
    .sort((a, b) => cmp(a.start, b.start) || cmp(a.id, b.id));
  if (!festivals.length)
    caveats.push(
      "source_missing: no festival calendar supplied; seasonal buyers cannot be told apart from steady ones.",
    );
  const calStart = festivals.length
    ? addDays(festivals[0].start, -p.festivalLeadDays)
    : null;
  const calEnd = festivals.length
    ? festivals.reduce((m, f) => (f.end > m ? f.end : m), festivals[0].end)
    : null;
  if (calEnd && calEnd < asOf)
    caveats.push(
      "festival_calendar_partial: the calendar ends before the report date; upcoming festivals are not known.",
    );
  let partialNoted = false;
  const calendarCovers = (first: string) => {
    const ok = !!calStart && first >= calStart;
    if (!ok && festivals.length && !partialNoted) {
      partialNoted = true;
      caveats.push(
        "festival_calendar_partial: some purchase histories start before the calendar; those are not tested for seasonality.",
      );
    }
    return ok;
  };

  const buyers = new Map(snap.buyers.map((b) => [b.id, b]));
  const groups = new Map<string, Group>();
  const push = (
    buyerId: string,
    level: Group["level"],
    category: string,
    family: string | null,
    pur: RhythmPurchase,
  ) => {
    const key = JSON.stringify([buyerId, level, category, family]);
    const g = groups.get(key) ?? {
      buyerId,
      level,
      category,
      family,
      dates: [],
      ids: [],
    };
    g.dates.push(pur.date);
    g.ids.push(pur.id);
    groups.set(key, g);
  };
  for (const pur of [...input.purchases].sort((a, b) => cmp(a.id, b.id))) {
    const id = cleanText(pur.id, 40).text;
    if (!buyers.has(pur.buyerId)) {
      caveats.push(`Purchase ${id} is for an unknown buyer; ignored.`);
      continue;
    }
    if (!isIsoDate(pur.date)) {
      caveats.push(`Purchase ${id} has an unreadable date; ignored.`);
      continue;
    }
    if (pur.date > asOf) {
      caveats.push(`Purchase ${id} is dated after the report date; ignored.`);
      continue;
    }
    // Category names are merchant data: compared case-insensitively, shown cleaned, never interpreted.
    const category = cleanText(pur.category, 60).text;
    if (!category) {
      caveats.push(
        `category_missing: purchase ${id} has no category; left out of cadences.`,
      );
      continue;
    }
    const family = cleanText(pur.designFamily, 60).text || null;
    push(pur.buyerId, "category", category, null, pur);
    if (family) push(pur.buyerId, "design_family", category, family, pur);
  }
  // Merge case variants of the same category ("kurtas" vs "Kurtas") under the first spelling seen.
  const merged = new Map<string, Group>();
  for (const g of [...groups.values()].sort(
    (a, b) => cmp(a.buyerId, b.buyerId) || cmp(a.category, b.category),
  )) {
    const key = JSON.stringify([
      g.buyerId,
      g.level,
      g.category.toLowerCase(),
      g.family?.toLowerCase() ?? null,
    ]);
    const m = merged.get(key);
    if (m) {
      m.dates.push(...g.dates);
      m.ids.push(...g.ids);
    } else merged.set(key, { ...g, dates: [...g.dates], ids: [...g.ids] });
  }

  const rhythms = [...merged.values()]
    .map((g) => describe(g, asOf, festivals, calendarCovers, p))
    .sort(
      (a, b) =>
        cmp(a.buyerId, b.buyerId) ||
        cmp(a.level, b.level) ||
        cmp(a.category, b.category) ||
        cmp(a.designFamily ?? "", b.designFamily ?? ""),
    );

  // Money position comes from Buyer Follow-up's own engine so the two never disagree.
  const followups = buildFollowups(snap);
  const positions = new Map(followups.positions.map((x) => [x.buyerId, x]));
  const cooldown = snap.policy.contactCooldownDays ?? 7;
  const candidates: ReorderNudgeCandidate[] = [];
  for (const buyer of [...snap.buyers].sort((a, b) => cmp(a.id, b.id))) {
    const due = rhythms.filter(
      (r) =>
        r.buyerId === buyer.id &&
        r.level === "category" &&
        (r.status === "due" || r.status === "overdue"),
    );
    if (!due.length) continue;
    const pos = positions.get(buyer.id);
    const { holds, paymentFollowup } = moneyHolds(
      buyer,
      pos ?? null,
      snap,
      followups,
    );
    if (buyer.noMarketing) holds.push("no_marketing");
    const recent =
      isIsoDate(buyer.lastContactedOn) &&
      buyer.lastContactedOn <= asOf &&
      daysBetween(buyer.lastContactedOn, asOf) < cooldown;
    if (recent) holds.push("recently_contacted");

    const families = rhythms.filter(
      (r) =>
        r.buyerId === buyer.id &&
        r.level === "design_family" &&
        (r.status === "due" || r.status === "overdue"),
    );
    const reasons = due.map(shortReason);
    for (const f of families) reasons.push(`within that, ${shortReason(f)}`);
    reasons.push("Buying cadence from recorded history, not a forecast.");
    if (paymentFollowup)
      reasons.push(
        `Held: ${paymentFollowup.reason} Surface the payment follow-up instead.`,
      );
    else if (holds.includes("no_marketing"))
      reasons.push("Held: buyer asked not to receive marketing notes.");
    else if (recent)
      reasons.push(
        `Held: contacted on ${buyer.lastContactedOn}, within the ${cooldown}-day gap.`,
      );

    const items: RhythmNudgeItem[] = due.map((r) => ({
      label: plainLabel(r.category),
      daysSince: r.daysSinceLast as number,
    }));
    const draft = holds.length
      ? null
      : rhythmNudge(buyer, snap.policy.businessName, items);
    const evidence = [
      `buyer:${buyer.id}`,
      ...due.flatMap((r) => r.evidence),
      ...families.flatMap((r) => r.evidence),
    ];
    const uniq = [...new Set(evidence)].sort();
    const fingerprint = hash([
      "buyer-followup",
      snap.merchantId,
      buyer.id,
      "reorder_nudge",
    ]);
    candidates.push({
      fingerprint,
      revision: hash({
        reasons,
        holds,
        evidence: uniq,
        draft: draft?.text ?? null,
        asOf,
      }),
      buyerId: buyer.id,
      status: holds.length ? "held" : "ready_for_staff",
      holds,
      reasons,
      rhythms: due.map((r) => ({
        category: r.category,
        designFamily: r.designFamily,
        status: r.status as "due" | "overdue",
      })),
      paymentFollowup,
      evidence: uniq,
      draft,
    });
  }

  return {
    agent: "buyer-followup.reorder-rhythm",
    status: "described",
    merchantId: snap.merchantId,
    asOf,
    kind: "cadence_not_forecast",
    rhythms,
    candidates,
    caveats: [...new Set(caveats)],
    authorizedActions: [],
  };
}

function moneyHolds(
  buyer: WholesaleBuyer,
  pos: BuyerPosition | null,
  snap: FollowupSnapshot,
  followups: FollowupResult,
): {
  holds: NudgeHold[];
  paymentFollowup: ReorderNudgeCandidate["paymentFollowup"];
} {
  const holds: NudgeHold[] = [];
  const caseFor = (kind: FollowupCase["kind"]) =>
    followups.followups.find((c) => c.buyerId === buyer.id && c.kind === kind);
  if (buyer.creditHold) holds.push("credit_hold");
  if (!snap.access.receivables || !pos || pos.overduePaise === null)
    holds.push("payment_status_unknown");
  else {
    if (pos.overduePaise > 0) holds.push("payment_overdue");
    if (pos.credit.overLimit === true) holds.push("credit_over_limit");
    if ((pos.heldForReviewPaise ?? 0) > 0 || caseFor("review_flag"))
      holds.push("invoice_held_for_review");
  }
  const reminder = caseFor("payment_reminder");
  const review = caseFor("review_flag");
  let paymentFollowup: ReorderNudgeCandidate["paymentFollowup"] = null;
  if (holds.includes("payment_overdue") && reminder)
    paymentFollowup = {
      kind: "payment_reminder",
      fingerprint: reminder.fingerprint,
      reason: "Buyer has an overdue balance.",
    };
  else if (
    (holds.includes("invoice_held_for_review") ||
      holds.includes("credit_over_limit")) &&
    review
  )
    paymentFollowup = {
      kind: "review_flag",
      fingerprint: review.fingerprint,
      reason: "An invoice or the credit position needs staff review.",
    };
  else if (holds.includes("credit_hold"))
    paymentFollowup = {
      kind: "credit_hold_review",
      fingerprint: null,
      reason: "Buyer is on credit hold.",
    };
  else if (holds.includes("payment_status_unknown"))
    paymentFollowup = {
      kind: "credit_hold_review",
      fingerprint: null,
      reason:
        "Payment status could not be read (no receivables permission), so the nudge waits.",
    };
  // Credit hold always shows, even when an overdue reminder is the surfaced follow-up.
  if (
    paymentFollowup &&
    buyer.creditHold &&
    paymentFollowup.kind !== "credit_hold_review"
  )
    paymentFollowup = {
      ...paymentFollowup,
      reason: `Buyer is on credit hold. ${paymentFollowup.reason}`,
    };
  return { holds, paymentFollowup };
}

/**
 * Feed the rhythm into Buyer Follow-up's list: a ready rhythm candidate replaces that buyer's
 * interval-based reorder_nudge case (same fingerprint, so it is the same case with a new revision);
 * a held candidate removes the reorder_nudge and leaves the payment cases as they are. Ranks are redone.
 */
export function withRhythmNudges(
  result: FollowupResult,
  rhythm: ReorderRhythmResult,
): FollowupResult {
  if (rhythm.status !== "described") return result;
  const byBuyer = new Map(rhythm.candidates.map((c) => [c.buyerId, c]));
  const kept = result.followups.filter(
    (c) => !(c.kind === "reorder_nudge" && byBuyer.has(c.buyerId)),
  );
  for (const c of rhythm.candidates) {
    if (c.status !== "ready_for_staff") continue;
    // A new-collection note for the same buyer gives way to the reorder nudge.
    const i = kept.findIndex(
      (k) => k.buyerId === c.buyerId && k.kind === "new_collection_note",
    );
    if (i >= 0) kept.splice(i, 1);
    kept.push({
      fingerprint: c.fingerprint,
      revision: c.revision,
      buyerId: c.buyerId,
      kind: "reorder_nudge",
      priority: c.rhythms.some((r) => r.status === "overdue") ? 50 : 40,
      rank: 0,
      reasons: c.reasons,
      evidence: c.evidence,
      draft: c.draft,
    });
  }
  const followups = kept
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        cmp(a.buyerId, b.buyerId) ||
        cmp(a.kind, b.kind),
    )
    .map((c, i) => ({ ...c, rank: i + 1 }));
  return { ...result, followups };
}
