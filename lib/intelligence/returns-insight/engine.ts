/**
 * Returns & quality insight (first version, build-for-review only).
 *
 * Pure and deterministic: no I/O, no model calls, no writes. Input is a local
 * snapshot of sold units and returns; output is rates with denominators,
 * reason clusters and owner-routed proposals with cited record IDs.
 *
 * Three kinds of return stay separate:
 * - customer return: a customer sent a delivered item back;
 * - RTO: the courier reports the parcel returning to origin (never delivered);
 * - inspection outcome: the result of physically checking what came back.
 * Courier reasons are provider claims, not verified customer conduct, and a
 * courier-reported return is not saleable stock until physical receipt and QC.
 */
import { createHash } from "node:crypto";
import { CLUSTER_LABELS, classifyReason, type Cluster } from "./taxonomy";

export const ENGINE_VERSION = "returns-insight-v1";

export type Ref = { source: string; record: string; observedAt?: string };
export type Coverage = "complete" | "partial" | "missing";

export type SoldCell = {
  design: string;
  colourway: string | null;
  size: string | null;
  channel: string;
  /** null = not known. 0 = verified none sold. */
  sold: number | null;
  ref: Ref;
};

export type ReturnKind = "customer_return" | "rto";
export type ReturnSource =
  "staff_entry" | "customer_text" | "courier_report" | "marketplace_report";
export type Receipt = "received" | "in_transit" | "not_received" | "unknown";
export type Inspection =
  "passed" | "failed" | "repair" | "pending" | "not_inspected";

export type ReturnRecord = {
  id: string;
  design: string;
  colourway: string | null;
  size: string | null;
  channel: string;
  quantity: number;
  kind: ReturnKind;
  source: ReturnSource;
  reasonCode?: string | null;
  /** Staff note or customer text. Data only; never echoed. */
  text?: string | null;
  receipt: Receipt;
  inspection: Inspection;
  ref: Ref;
};

export type Policy = {
  /** Below this many sold units a rate is suppressed and never ranked. */
  minSample: number;
  /** At or above this many sold units the sample is labelled adequate. */
  adequateSample: number;
  /** Minimum returned units citing one reason before a pattern is raised. */
  minReasonCount: number;
  /** Minimum share of a cell's customer-returned units citing the reason. */
  reviewShare: number;
};

export const DEFAULT_POLICY: Policy = {
  minSample: 10,
  adequateSample: 30,
  minReasonCount: 3,
  reviewShare: 0.3,
};

export type Snapshot = {
  business: string;
  asOf: string;
  window: { from: string; to: string };
  salesCoverage: Coverage;
  returnsCoverage: Coverage;
  permissions?: { sales: boolean; returns: boolean };
  sold: SoldCell[];
  returns: ReturnRecord[];
  policy?: Partial<Policy>;
};

export type Level =
  | "design"
  | "design_colourway"
  | "design_size"
  | "design_colourway_size"
  | "design_channel";
const LEVELS: Level[] = [
  "design",
  "design_colourway",
  "design_size",
  "design_colourway_size",
  "design_channel",
];
const SPECIFICITY: Record<Level, number> = {
  design: 0,
  design_channel: 1,
  design_colourway: 1,
  design_size: 1,
  design_colourway_size: 2,
};

export type Sample = "unknown" | "insufficient" | "small" | "adequate";

export type InspectionCounts = Record<Inspection, number>;

export type RateRow = {
  level: Level;
  key: string;
  design: string;
  colourway: string | null;
  size: string | null;
  channel: string | null;
  soldUnits: number | null;
  customerReturnUnits: number;
  /** Courier return-to-origin units. Never part of the customer return rate. */
  rtoUnits: number;
  /** Customer-returned units / sold units. null when unknown or suppressed. */
  rate: number | null;
  denominator: string;
  sample: Sample;
  rank: number | null;
  inspection: InspectionCounts;
  evidence: string[];
  caveats: string[];
};

export type Owner =
  "size_chart" | "listing" | "production_qc" | "supplier" | "fulfilment";

export type Case = {
  id: string;
  revision: string;
  kind: "return_reason_pattern";
  status: "proposed" | "review";
  level: Level;
  subject: string;
  cluster: Cluster;
  owner: Owner | null;
  message: string;
  proposal: string | null;
  counts: {
    citing: number;
    customerReturnUnits: number;
    soldUnits: number;
    inspectionFailed: number;
  };
  sample: Sample;
  reasonCodes: string[];
  evidence: { returns: string[]; sales: string[] };
  caveats: string[];
  authorizedActions: [];
};

export type Result = {
  version: string;
  business: string;
  asOf: string;
  window: { from: string; to: string };
  status: "ok" | "partial" | "abstained";
  rates: RateRow[];
  clusters: {
    cluster: Cluster;
    label: string;
    units: number;
    returns: string[];
    providerClaim: boolean;
  }[];
  cases: Case[];
  rto: {
    units: number;
    awaitingReceipt: string[];
    awaitingInspection: string[];
    note: string;
  };
  awaitingInspection: string[];
  unmatchedReturns: string[];
  excluded: { id: string; reason: string }[];
  caveats: string[];
  authorizedActions: [];
};

const ROUTES: Partial<
  Record<
    Cluster,
    { owner: Owner; levels: Level[]; proposal: (subject: string) => string }
  >
> = {
  size_runs_small: {
    owner: "size_chart",
    levels: ["design_size", "design_colourway_size"],
    proposal: (s) => `Check the size chart and garment measurements for ${s}.`,
  },
  size_runs_large: {
    owner: "size_chart",
    levels: ["design_size", "design_colourway_size"],
    proposal: (s) => `Check the size chart and garment measurements for ${s}.`,
  },
  colour_differs_from_photo: {
    owner: "listing",
    levels: ["design_colourway", "design_colourway_size"],
    proposal: (s) =>
      `Check the listing photo and colour description for ${s} (Listing Studio).`,
  },
  fabric_feel: {
    owner: "supplier",
    levels: ["design", "design_colourway"],
    proposal: (s) =>
      `Review the fabric with the supplier and check the listing fabric description for ${s}.`,
  },
  stitching_defect: {
    owner: "production_qc",
    levels: ["design", "design_colourway", "design_size"],
    proposal: (s) =>
      `Ask production QC to check stitching on the next batch of ${s}.`,
  },
  damaged_in_transit: {
    owner: "fulfilment",
    levels: ["design"],
    proposal: (s) => `Review packaging used for ${s}.`,
  },
  changed_mind: { owner: "listing", levels: ["design"], proposal: () => "" },
};

const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const NONE = "∅";

function keyOf(
  level: Level,
  row: {
    design: string;
    colourway: string | null;
    size: string | null;
    channel: string;
  },
) {
  switch (level) {
    case "design":
      return row.design;
    case "design_colourway":
      return row.colourway === null ? null : `${row.design}/${row.colourway}`;
    case "design_size":
      return row.size === null ? null : `${row.design}/${row.size}`;
    case "design_colourway_size":
      return row.colourway === null || row.size === null
        ? null
        : `${row.design}/${row.colourway}/${row.size}`;
    case "design_channel":
      return `${row.design}@${row.channel}`;
  }
}

const cellKey = (row: {
  design: string;
  colourway: string | null;
  size: string | null;
  channel: string;
}) =>
  JSON.stringify([
    row.design,
    row.colourway ?? NONE,
    row.size ?? NONE,
    row.channel,
  ]);

const describe = (row: RateRow) =>
  [
    `design ${row.design}`,
    row.colourway !== null ? `colourway ${row.colourway}` : null,
    row.size !== null ? `size ${row.size}` : null,
    row.channel !== null ? `channel ${row.channel}` : null,
  ]
    .filter(Boolean)
    .join(", ");

const isCount = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= 0;
const emptyInspection = (): InspectionCounts => ({
  passed: 0,
  failed: 0,
  repair: 0,
  pending: 0,
  not_inspected: 0,
});

function sampleOf(sold: number | null, policy: Policy): Sample {
  if (sold === null) return "unknown";
  if (sold < policy.minSample) return "insufficient";
  return sold < policy.adequateSample ? "small" : "adequate";
}

/** Distinct records only; two different versions of one ID are a conflict. */
function dedupe<T>(
  rows: T[],
  id: (row: T) => string,
  excluded: Result["excluded"],
  label: string,
) {
  const seen = new Map<string, { row: T; body: string }>();
  const conflicted = new Set<string>();
  for (const row of rows) {
    const key = id(row);
    const body = JSON.stringify(row);
    const prior = seen.get(key);
    if (prior && prior.body !== body) conflicted.add(key);
    else if (!prior) seen.set(key, { row, body });
  }
  for (const key of [...conflicted].sort())
    excluded.push({
      id: key,
      reason: `Conflicting versions of the same ${label}; excluded until reconciled.`,
    });
  return [...seen.entries()]
    .filter(([key]) => !conflicted.has(key))
    .map(([, v]) => v.row);
}

export function analyzeReturns(snapshot: Snapshot): Result {
  const policy: Policy = { ...DEFAULT_POLICY, ...(snapshot.policy ?? {}) };
  const caveats: string[] = [];
  const excluded: Result["excluded"] = [];
  const base = {
    version: ENGINE_VERSION,
    business: snapshot.business,
    asOf: snapshot.asOf,
    window: snapshot.window,
    authorizedActions: [] as [],
  };
  const abstain = (reason: string): Result => ({
    ...base,
    status: "abstained",
    rates: [],
    clusters: [],
    cases: [],
    rto: { units: 0, awaitingReceipt: [], awaitingInspection: [], note: "" },
    awaitingInspection: [],
    unmatchedReturns: [],
    excluded: [],
    caveats: [reason],
  });
  if (snapshot.permissions && !snapshot.permissions.returns)
    return abstain(
      "Permission to read returns is missing. No return insight was produced.",
    );
  if (snapshot.returnsCoverage === "missing")
    return abstain(
      "Return records are missing for this window. No return insight was produced.",
    );

  const salesReadable = !snapshot.permissions || snapshot.permissions.sales;
  if (!salesReadable)
    caveats.push(
      "Permission to read sales is missing. Return rates are unknown.",
    );
  if (snapshot.salesCoverage === "missing")
    caveats.push(
      "Sales records are missing for this window. Return rates are unknown.",
    );
  const ratesKnown = salesReadable && snapshot.salesCoverage !== "missing";
  const partial =
    snapshot.salesCoverage === "partial" ||
    snapshot.returnsCoverage === "partial";
  if (partial)
    caveats.push(
      "Source coverage is partial. Counts describe matched records only and rates are not ranked.",
    );

  // Sold cells: a repeated cell with different counts is a conflict and becomes unknown.
  const cells = new Map<
    string,
    { cell: SoldCell; conflict: boolean; refs: string[] }
  >();
  for (const cell of ratesKnown ? snapshot.sold : []) {
    const key = cellKey(cell);
    const prior = cells.get(key);
    const sold = isCount(cell.sold) ? cell.sold : null;
    if (cell.sold !== null && sold === null)
      caveats.push(
        `Sales cell ${cell.ref.record} has an invalid unit count; treated as unknown.`,
      );
    if (!prior)
      cells.set(key, {
        cell: { ...cell, sold },
        conflict: false,
        refs: [cell.ref.record],
      });
    else if (prior.cell.sold !== sold) {
      prior.conflict = true;
      prior.refs.push(cell.ref.record);
      caveats.push(
        `Sales records ${prior.refs.join(", ")} disagree on units sold for one cell; that cell is unknown.`,
      );
    } else prior.refs.push(cell.ref.record);
  }

  const returns = dedupe(
    snapshot.returns,
    (r) => r.id,
    excluded,
    "return record",
  ).filter((r) => {
    if (!isCount(r.quantity) || r.quantity === 0) {
      excluded.push({
        id: r.id,
        reason: "Quantity is not a positive whole number.",
      });
      return false;
    }
    if (r.kind !== "customer_return" && r.kind !== "rto") {
      excluded.push({
        id: r.id,
        reason:
          "Return kind is not customer_return or rto; excluded rather than guessed.",
      });
      return false;
    }
    if (!(r.inspection in emptyInspection())) {
      excluded.push({
        id: r.id,
        reason: "Inspection outcome is not a recognised value.",
      });
      return false;
    }
    return true;
  });

  // Classify each return. RTO is always the courier cluster; courier-sourced
  // reasons for customer returns are provider claims and are not clustered.
  const classified = returns.map((r) => {
    if (r.kind === "rto")
      return { r, clusters: ["courier_rto"] as Cluster[], providerClaim: true };
    if (r.source === "courier_report")
      return {
        r,
        clusters: ["unclassified"] as Cluster[],
        providerClaim: true,
      };
    const c = classifyReason(r.reasonCode, r.text);
    return {
      r,
      clusters: c.clusters.length
        ? c.clusters
        : (["unclassified"] as Cluster[]),
      providerClaim: false,
    };
  });
  if (
    classified.some(
      (c) => c.r.kind === "customer_return" && c.r.source === "courier_report",
    )
  )
    caveats.push(
      "Courier-reported reasons are provider claims and were not grouped as customer reasons.",
    );

  const unmatched = classified
    .filter((c) => !cells.has(cellKey(c.r)))
    .map((c) => c.r.id)
    .sort();
  if (ratesKnown && unmatched.length)
    caveats.push(
      `${unmatched.length} return record(s) have no matching sales cell in this window and are excluded from rates.`,
    );

  // Aggregate rate rows per level.
  type Acc = {
    row: RateRow;
    soldKnown: boolean;
    conflict: boolean;
    returns: typeof classified;
    sales: string[];
  };
  const groups = new Map<string, Acc>();
  const fresh = (
    level: Level,
    key: string,
    src: {
      design: string;
      colourway: string | null;
      size: string | null;
      channel: string;
    },
  ): Acc => ({
    row: {
      level,
      key,
      design: src.design,
      colourway:
        level === "design_colourway" || level === "design_colourway_size"
          ? src.colourway
          : null,
      size:
        level === "design_size" || level === "design_colourway_size"
          ? src.size
          : null,
      channel: level === "design_channel" ? src.channel : null,
      soldUnits: 0,
      customerReturnUnits: 0,
      rtoUnits: 0,
      rate: null,
      denominator: "",
      sample: "unknown",
      rank: null,
      inspection: emptyInspection(),
      evidence: [],
      caveats: [],
    },
    soldKnown: true,
    conflict: false,
    returns: [],
    sales: [],
  });
  for (const { cell, conflict, refs } of cells.values()) {
    for (const level of LEVELS) {
      const key = keyOf(level, cell);
      if (key === null) continue;
      const id = `${level}:${key}`;
      const acc = groups.get(id) ?? fresh(level, key, cell);
      groups.set(id, acc);
      if (conflict || cell.sold === null) acc.soldKnown = false;
      else acc.row.soldUnits = (acc.row.soldUnits ?? 0) + cell.sold;
      acc.sales.push(...refs);
    }
  }
  for (const c of classified) {
    if (!cells.has(cellKey(c.r))) continue;
    for (const level of LEVELS) {
      const key = keyOf(level, c.r);
      if (key === null) continue;
      const acc = groups.get(`${level}:${key}`);
      if (!acc) continue;
      acc.returns.push(c);
      if (c.r.kind === "rto") acc.row.rtoUnits += c.r.quantity;
      else {
        acc.row.customerReturnUnits += c.r.quantity;
        acc.row.inspection[c.r.inspection] += c.r.quantity;
      }
    }
  }

  const rates: RateRow[] = [];
  for (const acc of groups.values()) {
    const row = acc.row;
    row.soldUnits = acc.soldKnown ? row.soldUnits : null;
    row.evidence = [
      ...new Set([...acc.sales, ...acc.returns.map((c) => c.r.id)]),
    ].sort();
    row.sample = sampleOf(row.soldUnits, policy);
    if (row.soldUnits !== null && row.customerReturnUnits > row.soldUnits) {
      row.caveats.push(
        "More customer-returned units than sold units in this window; rate withheld until records are reconciled.",
      );
      row.sample = "unknown";
    } else if (row.soldUnits === null) {
      row.caveats.push(
        "Units sold are unknown for at least one cell; rate withheld.",
      );
    } else if (row.sample === "insufficient") {
      row.caveats.push(
        `Fewer than ${policy.minSample} units sold; rate suppressed and not ranked.`,
      );
    } else {
      row.rate =
        Math.round((row.customerReturnUnits / row.soldUnits) * 1000) / 1000;
      if (row.sample === "small")
        row.caveats.push("Small sample; treat the rate as indicative.");
    }
    row.denominator =
      row.soldUnits === null
        ? `${row.customerReturnUnits} customer-returned / unknown sold`
        : `${row.customerReturnUnits} customer-returned / ${row.soldUnits} sold`;
    if (row.rtoUnits)
      row.caveats.push(
        `${row.rtoUnits} courier RTO unit(s) are counted separately and excluded from this rate.`,
      );
    rates.push(row);
  }
  rates.sort(
    (a, b) =>
      LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) ||
      a.key.localeCompare(b.key),
  );
  if (!partial)
    for (const level of LEVELS) {
      const rankable = rates
        .filter((r) => r.level === level && r.rate !== null)
        .sort((a, b) => b.rate! - a.rate! || a.key.localeCompare(b.key));
      rankable.forEach((r, i) => (r.rank = i + 1));
    }

  // Reason clusters across all returns. Provider claims are kept apart from
  // staff- or customer-stated reasons even when they share a cluster.
  const clusterMap = new Map<string, Result["clusters"][number]>();
  for (const c of classified)
    for (const cluster of c.clusters) {
      const key = JSON.stringify([cluster, c.providerClaim]);
      const entry = clusterMap.get(key) ?? {
        cluster,
        label: CLUSTER_LABELS[cluster],
        units: 0,
        returns: [],
        providerClaim: c.providerClaim,
      };
      entry.units += c.r.quantity;
      entry.returns.push(c.r.id);
      clusterMap.set(key, entry);
    }
  const clusters = [...clusterMap.values()]
    .map((entry) => ({ ...entry, returns: entry.returns.sort() }))
    .sort(
      (a, b) =>
        b.units - a.units ||
        a.cluster.localeCompare(b.cluster) ||
        Number(a.providerClaim) - Number(b.providerClaim),
    );

  // Patterns: only on rows with a usable rate and enough cited units.
  const drafts: (Case & { returnSet: string })[] = [];
  for (const row of rates) {
    if (row.rate === null || row.soldUnits === null) continue;
    const acc = groups.get(`${row.level}:${row.key}`)!;
    const customer = acc.returns.filter(
      (c) => c.r.kind === "customer_return" && !c.providerClaim,
    );
    for (const [cluster, route] of Object.entries(ROUTES) as [
      Cluster,
      NonNullable<(typeof ROUTES)[Cluster]>,
    ][]) {
      if (!route.levels.includes(row.level)) continue;
      const citing = customer.filter((c) => c.clusters.includes(cluster));
      const units = citing.reduce((t, c) => t + c.r.quantity, 0);
      if (
        units < policy.minReasonCount ||
        units / row.customerReturnUnits < policy.reviewShare
      )
        continue;
      const subject = describe(row);
      const failed = citing.reduce(
        (t, c) => t + (c.r.inspection === "failed" ? c.r.quantity : 0),
        0,
      );
      const returnIds = citing.map((c) => c.r.id).sort();
      const sales = [...new Set(acc.sales)].sort();
      const informational = cluster === "changed_mind";
      const caseCaveats = [
        "Association only; this does not establish why customers returned the item.",
        ...(row.sample === "small" ? ["Small sample."] : []),
        ...(partial
          ? ["Partial source coverage; counts are a lower bound."]
          : []),
        ...(cluster === "stitching_defect" && failed === 0
          ? ["No failed inspection is recorded for these returns."]
          : []),
      ];
      const id = sha([
        ENGINE_VERSION,
        snapshot.business,
        row.level,
        row.key,
        cluster,
      ]);
      drafts.push({
        id,
        revision: sha([
          returnIds,
          units,
          row.customerReturnUnits,
          row.soldUnits,
          failed,
          sales,
        ]),
        kind: "return_reason_pattern",
        status: row.sample === "adequate" && !partial ? "proposed" : "review",
        level: row.level,
        subject: row.key,
        cluster,
        owner: informational ? null : route.owner,
        message:
          `${subject}: ${units} of ${row.customerReturnUnits} customer-returned units cite "${CLUSTER_LABELS[cluster]}" ` +
          `(${row.customerReturnUnits} returned of ${row.soldUnits} sold${row.sample === "small" ? ", small sample" : ""}).`,
        proposal: informational ? null : route.proposal(subject),
        counts: {
          citing: units,
          customerReturnUnits: row.customerReturnUnits,
          soldUnits: row.soldUnits,
          inspectionFailed: failed,
        },
        sample: row.sample,
        reasonCodes: [
          cluster,
          `sample_${row.sample}`,
          ...(partial ? ["partial_coverage"] : []),
        ],
        evidence: { returns: returnIds, sales },
        caveats: caseCaveats,
        authorizedActions: [],
        returnSet: JSON.stringify([cluster, returnIds]),
      });
    }
  }
  // Where two levels cite exactly the same returns for one reason, keep the more specific.
  const best = new Map<string, (typeof drafts)[number]>();
  for (const d of drafts) {
    const prior = best.get(d.returnSet);
    if (!prior || SPECIFICITY[d.level] > SPECIFICITY[prior.level])
      best.set(d.returnSet, d);
  }
  const cases = [...best.values()]
    .map(({ returnSet: _drop, ...c }) => c)
    .sort(
      (a, b) => b.counts.citing - a.counts.citing || a.id.localeCompare(b.id),
    );

  const rtoRows = classified.filter((c) => c.r.kind === "rto").map((c) => c.r);
  const rto = {
    units: rtoRows.reduce((t, r) => t + r.quantity, 0),
    awaitingReceipt: rtoRows
      .filter((r) => r.receipt !== "received")
      .map((r) => r.id)
      .sort(),
    awaitingInspection: rtoRows
      .filter(
        (r) =>
          r.receipt === "received" &&
          (r.inspection === "pending" || r.inspection === "not_inspected"),
      )
      .map((r) => r.id)
      .sort(),
    note: "Courier RTO reasons are provider claims. An RTO parcel is not saleable stock until it is physically received and passes QC.",
  };
  const awaitingInspection = returns
    .filter(
      (r) =>
        r.kind === "customer_return" &&
        r.receipt === "received" &&
        (r.inspection === "pending" || r.inspection === "not_inspected"),
    )
    .map((r) => r.id)
    .sort();
  if (awaitingInspection.length || rto.awaitingInspection.length)
    caveats.push(
      "Some received returns have no inspection outcome; they are not counted as saleable.",
    );

  return {
    ...base,
    status: partial || !ratesKnown ? "partial" : "ok",
    rates,
    clusters,
    cases,
    rto,
    awaitingInspection,
    unmatchedReturns: unmatched,
    excluded: excluded.sort((a, b) => a.id.localeCompare(b.id)),
    caveats: [...new Set(caveats)],
  };
}
