/**
 * Costing & pricing (first version, build-for-review only).
 *
 * Pure and deterministic: no I/O, no model calls, no writes. Builds a cost per
 * piece from explicit merchant inputs, then proposes prices at the merchant's
 * stated target markup, channel-fee-aware price floors, and slow-stock
 * markdown or bundle proposals that never go below the listed cost.
 *
 * `finance.profit` is disabled (lib/intelligence/capabilities.ts), so this
 * engine never reports a full-cost result. The only derived figure is
 * "contribution from listed costs": price minus channel fee minus the listed
 * cost lines, with the caveat that unlisted costs are not included.
 * GST is never computed: the reviewed tax profile reference is carried through.
 */
import { createHash } from "node:crypto";
import { REVIEW_POLICY } from "../product-stock/profile";

export const ENGINE_VERSION = "costing-pricing-v1";

export type Source = {
  kind:
    | "merchant_input"
    | "production_job"
    | "purchase_invoice"
    | "tax_profile"
    | "merchant_policy"
    | "product_stock";
  id: string;
  at?: string;
};
/** Explicitly not part of this design's cost (for example no embellishment). */
export type NotApplicable = { notApplicable: true; source: Source };
export type PieceAmount =
  { minorPerPiece: number | null; source: Source } | NotApplicable;
export type KarigarJob = {
  jobId: string;
  /** Owner-agreed piece rate in minor units. 0 is the database default and is treated as unknown. */
  ownerAgreedRateMinor: number | null;
  karigarQuotedRateMinor?: number | null;
  receivedAt: string;
};

export type DesignInput = {
  id: string;
  fabric?:
    | {
        metres: number | null;
        rateMinorPerMetre: number | null;
        source: Source;
      }
    | NotApplicable
    | null;
  dyeingPrinting?: PieceAmount | null;
  karigar?: { jobs: KarigarJob[] } | NotApplicable | null;
  embellishment?: PieceAmount | null;
  trims?: PieceAmount | null;
  packaging?: PieceAmount | null;
  overhead?:
    | { percentOfDirect: number; source: Source }
    | { perPieceMinor: number; source: Source }
    | NotApplicable
    | null;
  gst?: {
    profileId: string;
    status: string;
    treatment: string;
    reference: string;
    source: Source;
  } | null;
  /** Basis on which the merchant states prices. Comparisons are withheld unless "gst_exclusive". */
  priceBasis?: "gst_exclusive" | "gst_inclusive" | null;
  prices?: {
    retailMinor: number | null;
    wholesaleMinor: number | null;
    source: Source;
  } | null;
  stock?: {
    available: number | null;
    oldestAvailableDays: number | null;
    soldInWindow: number | null;
    salesCoverage: "complete_recorded_window" | "partial" | "missing";
    source: Source;
  } | null;
  /** Free-text merchant note. Data only; never echoed or interpreted. */
  note?: string | null;
};

export type Channel = {
  id: string;
  feePercent: number;
  fixedFeeMinor: number;
  source: Source;
};

export type Policy = {
  currency: string;
  targetMarkupPercent?: number | null;
  targetMultiple?: number | null;
  wholesaleMarkupPercent?: number | null;
  /** Rupee endings a proposed price must use, for example [49, 99]. Empty = whole rupees. */
  priceEndings: number[];
  channels: Channel[];
  slowStock?: {
    minSlowAge: number;
    maxSlowSold: number;
    minSlowAvailable: number;
  };
  markdownStepsPercent: number[];
  bundle?: { pieces: number; discountPercent: number } | null;
  source: Source;
};

export type Snapshot = {
  business: string;
  asOf: string;
  policy: Policy;
  designs: DesignInput[];
};

export type CostLine = {
  component:
    | "fabric"
    | "dyeing_printing"
    | "karigar"
    | "embellishment"
    | "trims"
    | "packaging"
    | "overhead";
  minor: number | null;
  status: "known" | "not_applicable" | "missing";
  formula: string;
  sources: Source[];
  notes: string[];
};

export type Proposal = {
  kind:
    | "price_at_target_markup"
    | "wholesale_at_target_markup"
    | "markdown"
    | "bundle";
  label: string;
  priceMinor: number;
  basis: string;
  notes: string[];
};

export type Case = {
  id: string;
  revision: string;
  kind:
    | "cost_unknown"
    | "price_proposal"
    | "price_below_floor"
    | "slow_stock_proposal"
    | "gst_unreviewed"
    | "input_conflict";
  status: "proposed" | "review" | "blocked";
  design: string;
  message: string;
  reasonCodes: string[];
  evidence: string[];
  authorizedActions: [];
};

export type DesignResult = {
  design: string;
  currency: string;
  cost: { perPieceMinor: number | null; lines: CostLine[]; missing: string[] };
  gst: {
    reference: string | null;
    treatment: string | null;
    reviewed: boolean;
    note: string;
  };
  floors: { channel: string; floorMinor: number | null; formula: string }[];
  proposals: Proposal[];
  current: {
    channel: string;
    priceMinor: number;
    feeMinor: number;
    contributionFromListedCostsMinor: number | null;
    belowFloor: boolean | null;
    note: string;
  }[];
  slowStock: { slow: boolean | null; basis: string };
  cases: Case[];
  caveats: string[];
};

export type Result = {
  version: string;
  business: string;
  asOf: string;
  designs: DesignResult[];
  caveats: string[];
  authorizedActions: [];
};

const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const isNA = (value: unknown): value is NotApplicable =>
  typeof value === "object" &&
  value !== null &&
  (value as NotApplicable).notApplicable === true;
const isMoney = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;
const ref = (s: Source) => `${s.kind}:${s.id}`;
const CONTRIBUTION_NOTE =
  "Contribution from listed costs: price minus channel fee minus the listed cost lines. Costs not listed here are not included.";

/** Smallest price at or above `minor` whose rupee value ends in one of `endings`. */
export function roundUpToPricePoint(minor: number, endings: number[]): number {
  let rupees = Math.ceil(minor / 100);
  if (!endings.length) return rupees * 100;
  while (!endings.includes(rupees % 100)) rupees += 1;
  return rupees * 100;
}

/** Largest price at or below `minor` whose rupee value ends in one of `endings`, or null. */
export function roundDownToPricePoint(
  minor: number,
  endings: number[],
): number | null {
  let rupees = Math.floor(minor / 100);
  if (!endings.length) return rupees > 0 ? rupees * 100 : null;
  while (rupees > 0 && !endings.includes(rupees % 100)) rupees -= 1;
  return rupees > 0 ? rupees * 100 : null;
}

function pieceLine(
  component: CostLine["component"],
  input: PieceAmount | null | undefined,
): CostLine {
  if (isNA(input))
    return {
      component,
      minor: 0,
      status: "not_applicable",
      formula: "Stated not applicable",
      sources: [input.source],
      notes: [],
    };
  if (!input || !isMoney(input.minorPerPiece))
    return {
      component,
      minor: null,
      status: "missing",
      formula: "Amount per piece",
      sources: input ? [input.source] : [],
      notes: [],
    };
  return {
    component,
    minor: Math.round(input.minorPerPiece),
    status: "known",
    formula: "Amount per piece",
    sources: [input.source],
    notes: [],
  };
}

function fabricLine(input: DesignInput["fabric"]): CostLine {
  const component = "fabric" as const;
  if (isNA(input))
    return {
      component,
      minor: 0,
      status: "not_applicable",
      formula: "Stated not applicable",
      sources: [input.source],
      notes: [],
    };
  const formula = "Metres per piece × rate per metre";
  if (
    !input ||
    !isMoney(input.metres) ||
    !isMoney(input.rateMinorPerMetre) ||
    input.metres === 0
  )
    return {
      component,
      minor: null,
      status: "missing",
      formula,
      sources: input ? [input.source] : [],
      notes: [],
    };
  return {
    component,
    minor: Math.round(input.metres * input.rateMinorPerMetre),
    status: "known",
    formula,
    sources: [input.source],
    notes: [],
  };
}

function karigarLine(
  input: DesignInput["karigar"],
  conflicts: string[],
): CostLine {
  const component = "karigar" as const;
  const formula =
    "Owner-agreed piece rate from the latest received production job";
  if (isNA(input))
    return {
      component,
      minor: 0,
      status: "not_applicable",
      formula: "Stated not applicable",
      sources: [input.source],
      notes: [],
    };
  const jobs = (input?.jobs ?? [])
    .filter(
      (j) => isMoney(j.ownerAgreedRateMinor) && j.ownerAgreedRateMinor > 0,
    )
    .sort(
      (a, b) =>
        b.receivedAt.localeCompare(a.receivedAt) ||
        a.jobId.localeCompare(b.jobId),
    );
  if (!jobs.length) {
    const note = input?.jobs?.length
      ? ["Recorded jobs carry no owner-agreed rate (0 is the unset default)."]
      : [];
    return {
      component,
      minor: null,
      status: "missing",
      formula,
      sources: [],
      notes: note,
    };
  }
  const latest = jobs[0];
  const notes: string[] = [];
  const rates = new Set(jobs.map((j) => j.ownerAgreedRateMinor));
  if (rates.size > 1) {
    const sorted = [...rates].map(Number).sort((a, b) => a - b);
    const msg = `Owner-agreed piece rate varies across jobs (${sorted[0]}–${sorted[sorted.length - 1]} minor); the latest job is used.`;
    notes.push(msg);
    conflicts.push(msg);
  }
  if (
    isMoney(latest.karigarQuotedRateMinor) &&
    latest.karigarQuotedRateMinor > 0 &&
    latest.karigarQuotedRateMinor !== latest.ownerAgreedRateMinor
  )
    notes.push(
      "The karigar's quoted rate differs from the owner-agreed rate; the owner-agreed rate is used.",
    );
  return {
    component,
    minor: Math.round(latest.ownerAgreedRateMinor!),
    status: "known",
    formula,
    sources: jobs.map((j) => ({
      kind: "production_job" as const,
      id: j.jobId,
      at: j.receivedAt,
    })),
    notes,
  };
}

function overheadLine(
  input: DesignInput["overhead"],
  direct: number | null,
): CostLine {
  const component = "overhead" as const;
  if (isNA(input))
    return {
      component,
      minor: 0,
      status: "not_applicable",
      formula: "Stated not applicable",
      sources: [input.source],
      notes: [],
    };
  if (input && "perPieceMinor" in input && isMoney(input.perPieceMinor))
    return {
      component,
      minor: Math.round(input.perPieceMinor),
      status: "known",
      formula: "Merchant-stated amount per piece",
      sources: [input.source],
      notes: [],
    };
  if (input && "percentOfDirect" in input && isMoney(input.percentOfDirect)) {
    const formula = `Merchant-stated ${input.percentOfDirect}% of direct cost lines`;
    if (direct === null)
      return {
        component,
        minor: null,
        status: "missing",
        formula,
        sources: [input.source],
        notes: ["Direct cost lines are incomplete."],
      };
    return {
      component,
      minor: Math.round((direct * input.percentOfDirect) / 100),
      status: "known",
      formula,
      sources: [input.source],
      notes: [],
    };
  }
  return {
    component,
    minor: null,
    status: "missing",
    formula: "Merchant-stated overhead allocation",
    sources: input ? [input.source] : [],
    notes: [],
  };
}

/** The lowest price at which price minus the channel fee still covers the listed cost. */
export function channelFloor(cost: number, channel: Channel): number | null {
  if (
    !isMoney(channel.feePercent) ||
    channel.feePercent >= 100 ||
    !isMoney(channel.fixedFeeMinor)
  )
    return null;
  return Math.ceil(
    (cost + channel.fixedFeeMinor) / (1 - channel.feePercent / 100),
  );
}
export const feeFor = (price: number, channel: Channel) =>
  Math.round((price * channel.feePercent) / 100) + channel.fixedFeeMinor;

function analyzeDesign(
  design: DesignInput,
  policy: Policy,
  globalCaveats: string[],
): DesignResult {
  const conflicts: string[] = [];
  const caveats: string[] = [];
  const cases: Case[] = [];
  const endings = policy.priceEndings;

  const direct = [
    fabricLine(design.fabric),
    pieceLine("dyeing_printing", design.dyeingPrinting),
    karigarLine(design.karigar, conflicts),
    pieceLine("embellishment", design.embellishment),
    pieceLine("trims", design.trims),
    pieceLine("packaging", design.packaging),
  ];
  const directKnown = direct.every((l) => l.minor !== null);
  const directMinor = directKnown
    ? direct.reduce((t, l) => t + l.minor!, 0)
    : null;
  const lines = [...direct, overheadLine(design.overhead, directMinor)];
  const missing = lines
    .filter((l) => l.status === "missing")
    .map((l) => l.component);
  const cost = missing.length ? null : lines.reduce((t, l) => t + l.minor!, 0);
  const evidence = [
    ...new Set(lines.flatMap((l) => l.sources.map(ref))),
  ].sort();
  const addCase = (
    kind: Case["kind"],
    status: Case["status"],
    message: string,
    reasonCodes: string[],
    extra: unknown = null,
  ) =>
    cases.push({
      id: sha([ENGINE_VERSION, design.id, kind]),
      revision: sha([message, reasonCodes, evidence, extra]),
      kind,
      status,
      design: design.id,
      message,
      reasonCodes,
      evidence,
      authorizedActions: [],
    });

  if (cost === null)
    addCase(
      "cost_unknown",
      "blocked",
      `Cost per piece is unknown: missing ${missing.join(", ")}. Enter the amount, or mark the line not applicable. No price floor or markdown is proposed until it is known.`,
      missing.map((m) => `missing_${m}`),
    );
  if (conflicts.length)
    addCase("input_conflict", "review", conflicts.join(" "), [
      "rate_varies_across_jobs",
    ]);

  // GST: carried by reference only.
  const gstReviewed = design.gst?.status === "approved";
  const gst = {
    reference: design.gst?.reference ?? null,
    treatment: design.gst?.treatment ?? null,
    reviewed: gstReviewed,
    note: "GST is not computed here. Apply the reviewed tax profile on invoicing.",
  };
  if (!gstReviewed)
    addCase(
      "gst_unreviewed",
      "review",
      "No approved GST tax profile is linked to this design. Review it in the tax profile workflow before relying on these prices.",
      [design.gst ? "gst_profile_not_approved" : "gst_profile_missing"],
    );

  // Channel floors.
  const floors = policy.channels.map((channel) => {
    const raw = cost === null ? null : channelFloor(cost, channel);
    return {
      channel: channel.id,
      floorMinor: raw === null ? null : roundUpToPricePoint(raw, endings),
      formula: `(listed cost + ${channel.fixedFeeMinor} minor fixed fee) ÷ (1 − ${channel.feePercent}%), rounded up to a price point`,
    };
  });
  if (cost !== null && floors.some((f) => f.floorMinor === null))
    caveats.push("A channel fee is invalid; that channel's floor is unknown.");
  const knownFloors = floors
    .map((f) => f.floorMinor)
    .filter((f): f is number => f !== null);
  const floor =
    cost === null
      ? null
      : Math.max(roundUpToPricePoint(cost, endings), ...knownFloors);

  // Target price.
  const proposals: Proposal[] = [];
  const markup = policy.targetMarkupPercent;
  const multiple = policy.targetMultiple;
  let factor: number | null = null;
  if (
    isMoney(markup) &&
    isMoney(multiple) &&
    Math.abs(1 + markup / 100 - multiple) > 1e-9
  )
    caveats.push(
      "Target markup and target multiple disagree; no target price is proposed until one is chosen.",
    );
  else if (isMoney(markup)) factor = 1 + markup / 100;
  else if (isMoney(multiple)) factor = multiple;
  else
    caveats.push(
      "No target markup or multiple is set; no target price is proposed.",
    );
  if (cost !== null && factor !== null) {
    const raw = roundUpToPricePoint(cost * factor, endings);
    const priceMinor = floor !== null ? Math.max(raw, floor) : raw;
    proposals.push({
      kind: "price_at_target_markup",
      label: "Price at target markup",
      priceMinor,
      basis: `Listed cost ${cost} minor × ${factor}, rounded up to a price point; before GST`,
      notes:
        priceMinor > raw ? ["Raised to the highest channel-fee floor."] : [],
    });
    addCase(
      "price_proposal",
      "proposed",
      `Price at target markup: ${priceMinor} minor per piece (listed cost ${cost} minor).`,
      ["price_at_target_markup"],
      priceMinor,
    );
  }
  if (cost !== null && isMoney(policy.wholesaleMarkupPercent)) {
    const priceMinor = roundUpToPricePoint(
      cost * (1 + policy.wholesaleMarkupPercent / 100),
      endings,
    );
    proposals.push({
      kind: "wholesale_at_target_markup",
      label: "Wholesale price at target markup",
      priceMinor,
      basis: `Listed cost ${cost} minor × ${1 + policy.wholesaleMarkupPercent / 100}, rounded up to a price point; before GST`,
      notes: [],
    });
  }

  // Current price comparison: only on a GST-exclusive basis.
  const retail = design.prices?.retailMinor;
  const comparable = design.priceBasis === "gst_exclusive";
  const current: DesignResult["current"] = [];
  if (isMoney(retail)) {
    if (!comparable)
      caveats.push(
        "Prices are not stated as GST-exclusive; comparison with listed cost is withheld because GST is not computed here.",
      );
    for (const channel of policy.channels) {
      const f = floors.find((x) => x.channel === channel.id)!;
      const fee = feeFor(retail, channel);
      const contribution =
        comparable && cost !== null ? retail - fee - cost : null;
      const below =
        comparable && f.floorMinor !== null
          ? retail < channelFloor(cost!, channel)!
          : null;
      current.push({
        channel: channel.id,
        priceMinor: retail,
        feeMinor: fee,
        contributionFromListedCostsMinor: contribution,
        belowFloor: below,
        note: CONTRIBUTION_NOTE,
      });
      if (below)
        addCase(
          "price_below_floor",
          "review",
          `Current retail ${retail} minor on ${channel.id} is below the channel-fee floor for listed costs (${f.floorMinor} minor at a price point).`,
          ["below_channel_floor", `channel_${channel.id}`],
          [channel.id, retail],
        );
    }
  }

  // Slow stock, using the Product & Stock slow-moving notion.
  const thresholds = policy.slowStock ?? REVIEW_POLICY;
  const s = design.stock;
  let slow: boolean | null = null;
  let basis = "Stock and sales evidence is missing.";
  if (
    s &&
    s.salesCoverage === "complete_recorded_window" &&
    isMoney(s.available) &&
    isMoney(s.soldInWindow) &&
    isMoney(s.oldestAvailableDays)
  ) {
    slow =
      s.available >= thresholds.minSlowAvailable &&
      s.soldInWindow <= thresholds.maxSlowSold &&
      s.oldestAvailableDays >= thresholds.minSlowAge;
    basis = `${s.available} available, ${s.soldInWindow} sold in window, oldest available ${s.oldestAvailableDays} days (slow when ≥${thresholds.minSlowAvailable} available, ≤${thresholds.maxSlowSold} sold, ≥${thresholds.minSlowAge} days).`;
  } else if (s)
    basis =
      "Stock or sales coverage is incomplete; slow-stock status is unknown.";

  if (slow) {
    const fresh: Proposal[] = [];
    if (cost === null || floor === null)
      caveats.push(
        "Slow stock: no markdown proposed because the cost per piece is unknown.",
      );
    else if (!isMoney(retail))
      caveats.push(
        "Slow stock: no markdown proposed because the current retail price is unknown.",
      );
    else if (!comparable)
      caveats.push(
        "Slow stock: no markdown proposed because prices are not stated as GST-exclusive and cannot be compared with the listed cost.",
      );
    else {
      for (const step of [...policy.markdownStepsPercent].sort(
        (a, b) => a - b,
      )) {
        const candidate = roundDownToPricePoint(
          retail * (1 - step / 100),
          endings,
        );
        if (candidate === null || candidate < floor || candidate >= retail)
          continue;
        if (fresh.some((p) => p.priceMinor === candidate)) continue;
        fresh.push({
          kind: "markdown",
          label: `Markdown ${step}%`,
          priceMinor: candidate,
          basis: `Retail ${retail} minor less ${step}%, rounded down to a price point`,
          notes: [],
        });
      }
      if (policy.markdownStepsPercent.length && !fresh.length && floor < retail)
        fresh.push({
          kind: "markdown",
          label: "Markdown to floor",
          priceMinor: floor,
          basis:
            "Every configured step fell below the floor; the floor is the lowest price proposed.",
          notes: [],
        });
      const bundle = policy.bundle;
      if (bundle && bundle.pieces >= 2 && isMoney(bundle.discountPercent)) {
        const price = roundDownToPricePoint(
          retail * bundle.pieces * (1 - bundle.discountPercent / 100),
          endings,
        );
        if (price !== null && price / bundle.pieces >= floor)
          fresh.push({
            kind: "bundle",
            label: `Bundle of ${bundle.pieces}`,
            priceMinor: price,
            basis: `${bundle.pieces} × retail less ${bundle.discountPercent}%, rounded down`,
            notes: ["Offer experiment; propose only."],
          });
        else
          caveats.push(
            "Bundle discount would take the per-piece price below the floor; no bundle proposed.",
          );
      }
      proposals.push(...fresh);
      if (fresh.length)
        addCase(
          "slow_stock_proposal",
          "proposed",
          `Slow stock: ${fresh.length} markdown or bundle proposal(s), none below the listed-cost floor of ${floor} minor.`,
          ["slow_stock", ...fresh.map((p) => p.kind)],
          fresh.map((p) => p.priceMinor),
        );
    }
  }

  if (cost !== null) caveats.push(CONTRIBUTION_NOTE);
  if (design.note)
    globalCaveats.push(
      "Merchant notes are stored as data and were not interpreted.",
    );
  return {
    design: design.id,
    currency: policy.currency,
    cost: { perPieceMinor: cost, lines, missing },
    gst,
    floors,
    proposals,
    current,
    slowStock: { slow, basis },
    cases: cases.sort((a, b) => a.kind.localeCompare(b.kind)),
    caveats: [...new Set(caveats)],
  };
}

export function analyzeCosting(snapshot: Snapshot): Result {
  const caveats: string[] = [];
  const seen = new Map<string, { design: DesignInput; body: string }>();
  const conflicted = new Set<string>();
  for (const design of snapshot.designs) {
    const body = JSON.stringify(design);
    const prior = seen.get(design.id);
    if (!prior) seen.set(design.id, { design, body });
    else if (prior.body !== body) conflicted.add(design.id);
  }
  for (const id of [...conflicted].sort())
    caveats.push(
      `Design ${id} appears with conflicting inputs; it was not analysed until the inputs are reconciled.`,
    );
  const designs = [...seen.values()]
    .filter(({ design }) => !conflicted.has(design.id))
    .map(({ design }) => analyzeDesign(design, snapshot.policy, caveats));
  return {
    version: ENGINE_VERSION,
    business: snapshot.business,
    asOf: snapshot.asOf,
    designs: designs.sort((a, b) => a.design.localeCompare(b.design)),
    caveats: [...new Set(caveats)],
    authorizedActions: [],
  };
}
