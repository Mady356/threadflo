export const REPORT_VERSION = "recorded-v2";
/**
 * Calculation rules applied by the current server. Saved definitions keep the
 * `recorded-v2` schema; each result records the rules that produced it so a
 * historical snapshot is never reinterpreted.
 * v2.1: calendar-aligned month comparisons, unsold ageing, slow movers, karigar grouping.
 */
export const REPORT_RULES = "recorded-v2.1";
export const REPORTS = [
  {kind:"unsold",title:"Unsold inventory",description:"Available stock with no recorded sales",domain:"inventory"},
  {
    kind: "sales",
    title: "Sales summary",
    description: "By day, product or customer",
    domain: "sales",
  },
  {
    kind: "payments",
    title: "Payments due",
    description: "Suppliers and customers",
    domain: "business",
  },
  {
    kind: "stock",
    title: "Stock on hand",
    description: "As of today, by location",
    domain: "inventory",
  },
  {
    kind: "jobs",
    title: "Jobs in progress",
    description: "What’s out, what’s back",
    domain: "production",
  },
  {
    kind: "suppliers",
    title: "Supplier performance",
    description: "Recorded value; evidence-based measures",
    domain: "purchase",
  },
  {
    kind: "purchases",
    title: "Purchase register",
    description: "Recorded purchases by date and supplier",
    domain: "purchase",
  },
  {
    kind: "slow",
    title: "Slow-moving stock",
    description: "High available stock, few recorded sales",
    domain: "inventory",
  },
] as const;
export type ReportKind = (typeof REPORTS)[number]["kind"];
export type Period = "last7" | "last30" | "last60" | "month" | "lastMonth" | "fixed";
/** Documented defaults for the slow-mover rule. Owners can change them per report. */
export const SLOW_DEFAULTS = { minStock: 10, maxSold: 2 } as const;
export type Definition = {
  version: typeof REPORT_VERSION;
  kind: ReportKind;
  period: Period;
  from?: string;
  to?: string;
  group:
    | "day"
    | "week"
    | "category"
    | "type"
    | "customer"
    | "product"
    | "location"
    | "supplier"
    | "karigar"
    | "none";
  measure: "invoice_total" | "outstanding" | "quantity" | "jobs";
  location: string | null;
  category: string;
  compare: boolean;
  side: "both" | "customers" | "suppliers";
  overdue: boolean;
  /** Slow movers only: minimum available quantity in one unit. */
  minStock?: number;
  /** Slow movers only: maximum recorded quantity sold in the lookback period. */
  maxSold?: number;
};
export type SourceRow = {
  id: string;
  label: string;
  href: string;
  date?: string;
  amount?: number;
  quantity?: number;
  unit?: string;
  group: string;
  detail?: string;
  /** Unsold/slow: earliest recorded stock date and how it was established. */
  since?: string;
  sinceSource?: "received_date" | "record_created";
  ageing?: "whole_period" | "arrived_during_period";
  /** Slow movers: recorded quantity sold in the lookback, same unit. */
  sold?: number;
  /** Jobs: structured fields used by insights, tables and exports. */
  due?: string | null;
  karigar?: string;
  pending?: string;
  overdue?: boolean;
};
export type Finding = {
  /** fact: arithmetic from this snapshot. review: a condition worth checking. limitation: affects interpretation. */
  kind: "fact" | "review" | "limitation";
  text: string;
  values?: Record<string, number | string | null>;
};
export type ReportResult = {
  id: string;
  definition: Definition;
  title: string;
  measure: string;
  total: number | null;
  count: number;
  groups: { label: string; total: number; previous: number | null }[];
  previous: number | null;
  change: number | null;
  asOf: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  timezone: string;
  how: string;
  warnings: string[];
  sources: SourceRow[];
  sourceCount: number;
  entityId: string;
  currency: "INR" | null;
  partial: boolean;
  /** Optional on snapshots created before recorded-v2.1. */
  rules?: string;
  comparison?: string;
  findings?: Finding[];
  filters?: string[];
  entityName?: string;
};
const day = 86400000;
export const dateAdd = (s: string, n: number) =>
  new Date(Date.parse(s + "T12:00:00Z") + n * day).toISOString().slice(0, 10);
const CURRENT_ONLY = ["stock", "jobs", "payments"];
export const isCurrentSnapshot = (kind: string) => CURRENT_ONLY.includes(kind);
export const GROUPS: Record<ReportKind, Definition["group"][]> = {
  sales: ["day", "week", "category", "type", "customer", "product", "none"],
  purchases: ["day", "week", "supplier", "none"],
  suppliers: ["supplier"],
  stock: ["location"],
  jobs: ["none", "karigar"],
  payments: ["none"],
  unsold: ["none"],
  slow: ["none"],
};
const bounded = (value: unknown, fallback: number, min: number, max: number, label: string) => {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max)
    throw Error(`${label} must be a whole number from ${min} to ${max}`);
  return n;
};
export function reportDefinition(value: unknown): Definition {
  const v = value as Partial<Definition> & { view?: string };
  if (!v || !REPORTS.some((r) => r.kind === v.kind))
    throw Error("Unsupported report family");
  if (v.version && v.version !== REPORT_VERSION)
    throw Error(
      "This saved report uses an unsupported metric version. Save a reviewed replacement.",
    );
  const kind = v.kind!,
    period = v.period || (v.from && v.to ? "fixed" : kind === "slow" ? "last60" : "last30");
  if (
    isCurrentSnapshot(kind) &&
    (period !== "last30" || v.from || v.to)
  )
    throw Error(
      "This report supports current records only, not historical snapshots.",
    );
  if (!["last7", "last30", "last60", "month", "lastMonth", "fixed"].includes(period))
    throw Error("Invalid period");
  const valid = (s?: string) =>
    !!s &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  if (period === "fixed" && (!valid(v.from) || !valid(v.to) || v.from! > v.to!))
    throw Error("Choose valid dates");
  const groups = GROUPS[kind];
  const group = v.group || groups[0];
  if (!groups.includes(group))
    throw Error("Grouping is not supported for this report");
  const measure =
    kind === "stock" || kind === "unsold" || kind === "slow"
      ? "quantity"
      : kind === "jobs"
        ? "jobs"
        : kind === "payments"
          ? "outstanding"
          : "invoice_total";
  if (v.measure && v.measure !== measure)
    throw Error("Measure is not supported for this report");
  if (v.location && !/^[0-9a-f-]{36}$/i.test(v.location))
    throw Error("Invalid location");
  if (v.side && !["both", "customers", "suppliers"].includes(v.side))
    throw Error("Invalid liability side");
  return {
    version: REPORT_VERSION,
    kind,
    period,
    from: period === "fixed" ? v.from : undefined,
    to: period === "fixed" ? v.to : undefined,
    group: group as Definition["group"],
    measure,
    location: v.location || null,
    category: String(v.category || "")
      .trim()
      .slice(0, 80),
    compare: ["sales", "purchases"].includes(kind) && v.compare !== false,
    side: v.side || "both",
    overdue: Boolean(v.overdue),
    // Only slow movers carry thresholds, so existing saved definitions stay byte-identical.
    ...(kind === "slow"
      ? {
          minStock: bounded(v.minStock, SLOW_DEFAULTS.minStock, 1, 100000, "Minimum stock"),
          maxSold: bounded(v.maxSold, SLOW_DEFAULTS.maxSold, 0, 100000, "Maximum sold"),
        }
      : {}),
  };
}
const monthEnd = (month: string) => dateAdd(dateAdd(month.slice(0, 8) + "01", 32).slice(0, 8) + "01", -1);
export function resolvePeriod(
  spec: Definition,
  now = new Date(),
  timezone = "Asia/Kolkata",
) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const to =
    spec.period === "fixed"
      ? spec.to!
      : spec.period === "lastMonth"
        ? dateAdd(today.slice(0, 8) + "01", -1)
        : today;
  const from =
    spec.period === "fixed"
      ? spec.from!
      : spec.period === "month"
        ? today.slice(0, 8) + "01"
        : spec.period === "lastMonth"
          ? to.slice(0, 8) + "01"
          : dateAdd(to, spec.period === "last7" ? -6 : spec.period === "last60" ? -59 : -29);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / day) + 1;
  if (days > 366 || days < 1)
    throw Error("Choose a period of at most 366 days");
  // Calendar periods compare with the matching calendar window, not an
  // arbitrary equal-length window that splits two months.
  if (spec.period === "month" || spec.period === "lastMonth") {
    const previousFrom = dateAdd(from, -1).slice(0, 8) + "01";
    const previousEnd = monthEnd(previousFrom);
    const previousTo =
      spec.period === "lastMonth"
        ? previousEnd
        : [dateAdd(previousFrom, days - 1), previousEnd].sort()[0];
    return {
      from,
      to,
      today,
      previousFrom,
      previousTo,
      comparison:
        spec.period === "lastMonth"
          ? "Previous calendar month"
          : "Same days of the previous month",
    };
  }
  return {
    from,
    to,
    today,
    previousFrom: dateAdd(from, -days),
    previousTo: dateAdd(from, -1),
    comparison: `Previous ${days} days`,
  };
}
export const cents = (n: unknown) => {
  if (n === null || n === undefined || !Number.isFinite(Number(n)))
    throw Error(
      "A source amount is missing; a complete result cannot be calculated",
    );
  return Math.round(Number(n) * 100);
};
/** Integer percent change; null when there is no prior value to compare with. */
export function percentChange(current: number, prior: number | null) {
  if (prior === null || !Number.isFinite(prior) || prior === 0) return null;
  return Math.round(((current - prior) / prior) * 100);
}
export function aggregate(
  rows: SourceRow[],
  previous: SourceRow[],
  compare: boolean,
) {
  const keys = new Set([...rows, ...previous].map((r) => r.group));
  const total = rows.reduce((n, r) => n + cents(r.amount), 0) / 100,
    prior = previous.reduce((n, r) => n + cents(r.amount), 0) / 100;
  return {
    total,
    previous: compare ? prior : null,
    change: compare ? percentChange(total, prior) : null,
    groups: Array.from(keys).map((label) => ({
      label,
      total:
        rows
          .filter((r) => r.group === label)
          .reduce((n, r) => n + cents(r.amount), 0) / 100,
      previous: compare
        ? previous
            .filter((r) => r.group === label)
            .reduce((n, r) => n + cents(r.amount), 0) / 100
        : null,
    })),
  };
}
const singular = (s: string) =>
  s.trim().toLowerCase().replace(/\s+/g, " ").replace(/(es|s)$/, "");
/**
 * Resolve an owner's category wording against categories that actually occur in
 * the scoped records. Only an exact or a unique singular/plural match is used,
 * and the match is reported; anything else asks instead of guessing.
 */
export function resolveCategory(requested: string, available: string[]) {
  const wanted = requested.trim();
  const labels = Array.from(new Set(available.filter(Boolean)));
  if (!wanted) return { status: "any" as const };
  const exact = labels.filter((l) => l.toLowerCase() === wanted.toLowerCase());
  if (exact.length === 1) return { status: "exact" as const, label: exact[0] };
  const near = labels.filter((l) => singular(l) === singular(wanted));
  if (near.length === 1) return { status: "normalized" as const, label: near[0] };
  if (near.length > 1) return { status: "ambiguous" as const, options: near };
  return { status: "none" as const, options: labels.slice(0, 12) };
}
/** Remaining (not yet returned) output on an authoritative Production job document. */
export function jobRemaining(workspace: {
  outputs?: { quantity: number; returned: number; unit: string }[];
} | null) {
  const totals = new Map<string, number>();
  for (const o of workspace?.outputs || []) {
    const left = Math.max(0, Number(o.quantity) - Number(o.returned));
    if (left > 0) totals.set(o.unit, Math.round(((totals.get(o.unit) || 0) + left) * 1000) / 1000);
  }
  return Array.from(totals, ([unit, quantity]) => ({ unit, quantity }));
}
/**
 * Overdue Production rule (jobs-overdue-v1): an issued (active) job, a recorded
 * due date before today in the reporting timezone, and output still to return.
 * Drafts were never sent; a missing due date is never overdue.
 */
export const JOB_OVERDUE_RULE = "jobs-overdue-v1";
export function jobOverdue(
  job: { status: string; workspace?: { due?: string; outputs?: { quantity: number; returned: number; unit: string }[] } | null },
  today: string,
) {
  const due = job.workspace?.due || "";
  return (
    job.status === "active" &&
    !!job.workspace &&
    /^\d{4}-\d{2}-\d{2}$/.test(due) &&
    due < today &&
    jobRemaining(job.workspace).length > 0
  );
}
