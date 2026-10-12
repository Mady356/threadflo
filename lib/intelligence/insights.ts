import { JOB_OVERDUE_RULE, SLOW_DEFAULTS, isCurrentSnapshot, type Definition, type ReportResult, type SourceRow } from "./reports";

/**
 * Deterministic insight rules. Each rule is a saved report definition plus a
 * documented condition; insights reuse the report calculation, never a second one.
 */
export type InsightSeverity = "info" | "review" | "attention";
export type InsightRule = {
  id: string;
  version: string;
  enabled: boolean;
  title: string;
  /** Every domain must be authorised to see the insight, its counts or its records. */
  domains: string[];
  definition?: Partial<Definition>;
  condition: string;
  nextStep: string;
  blocker?: string;
};
export const INSIGHT_RULES: InsightRule[] = [
  {
    id: "jobs-overdue",
    version: JOB_OVERDUE_RULE,
    enabled: true,
    title: "Overdue karigar work",
    domains: ["production"],
    definition: { kind: "jobs", overdue: true, group: "none" },
    condition: "A sent (active) job whose recorded due date has passed in the reporting timezone and which still has output to come back. Drafts and jobs without a due date are never overdue.",
    nextStep: "Check the expected completion date for this job.",
  },
  {
    id: "unsold-stock",
    version: "unsold-stock-v1",
    enabled: true,
    title: "Stock with no recorded sales in 60 days",
    domains: ["inventory", "sales"],
    definition: { kind: "unsold", period: "last60" },
    condition: "Available stock (not reserved or held) with zero recorded gross sales in the last 60 days, counted only when the stock is dated on or before the start of those 60 days. Newer stock is reported separately and never called aged.",
    nextStep: "Review these products before placing another order.",
  },
  {
    id: "slow-movers",
    version: "slow-movers-v1",
    enabled: true,
    title: "High stock, few recorded sales",
    domains: ["inventory", "sales"],
    definition: { kind: "slow", period: "last60", ...SLOW_DEFAULTS },
    condition: `At least ${SLOW_DEFAULTS.minStock} available in one unit and at most ${SLOW_DEFAULTS.maxSold} recorded as sold in the same unit over the last 60 days, for stock held throughout. A review list, not a forecast.`,
    nextStep: "Review these products before placing another order.",
  },
  {
    id: "customer-balances",
    version: "customer-balances-v1",
    enabled: true,
    title: "Customer balances",
    domains: ["sales"],
    definition: { kind: "payments", side: "customers" },
    condition: "Recorded sale balance (total − returns − payments) above zero. Overdue only when the sale records a ‘balance due by’ date that has passed; otherwise outstanding.",
    nextStep: "Open these outstanding bills.",
  },
  {
    id: "supplier-quality",
    version: "supplier-quality-v0",
    enabled: false,
    title: "Supplier quality",
    domains: ["purchase"],
    condition: "Not defined.",
    nextStep: "",
    blocker: "Inspection outcomes, promised dates and a validated denominator per supplier are not recorded consistently.",
  },
  {
    id: "return-rate",
    version: "return-rate-v0",
    enabled: false,
    title: "Return-rate anomalies",
    domains: ["sales"],
    condition: "Not defined.",
    nextStep: "",
    blocker: "Returns are recorded per sale, but line-level return lifecycle and a validated baseline per product are not established.",
  },
];
export type InsightCandidate = {
  fingerprint: string;
  subjectKind: string;
  subjectId: string;
  severity: InsightSeverity;
  title: string;
  summary: string;
  nextStep: string;
  evidence: {
    records: SourceRow[];
    recordCount: number;
    inputs: Record<string, string | number | null>;
    snapshot: { from: string; to: string; asOf: string; timezone: string; rules: string | undefined; how: string; current: boolean };
  };
  coverage: string[];
};
const records = (rows: SourceRow[]) => rows.slice(0, 25);
const snapshot = (r: Omit<ReportResult, "id">) => ({
  from: r.from,
  to: r.to,
  asOf: r.asOf,
  timezone: r.timezone,
  rules: r.rules,
  how: r.how,
  current: isCurrentSnapshot(r.definition.kind),
});
const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

/** Turn one rule's calculated report into insight candidates. Empty means the condition is resolved. */
export function insightsFromReport(rule: InsightRule, r: Omit<ReportResult, "id">): InsightCandidate[] {
  const coverage = r.warnings.slice(0, 5);
  if (rule.id === "jobs-overdue")
    return r.sources
      .filter((s) => s.overdue)
      .map((s) => ({
        fingerprint: `${rule.id}:${s.id}`,
        subjectKind: "job",
        subjectId: s.id,
        severity: "attention" as const,
        title: `${s.label} is past its due date`,
        summary: `${s.karigar || "Karigar on record"} · due ${s.due} · ${s.pending} still to come back.`,
        nextStep: rule.nextStep,
        evidence: {
          records: [s],
          recordCount: 1,
          inputs: { due: s.due ?? null, today: r.to, pending: s.pending ?? null },
          snapshot: snapshot(r),
        },
        coverage,
      }));
  if (rule.id === "unsold-stock") {
    const aged = r.sources.filter((s) => s.ageing === "whole_period");
    const products = new Set(aged.map((s) => s.id)).size;
    const newer = new Set(r.sources.filter((s) => s.ageing === "arrived_during_period").map((s) => s.id)).size;
    if (!products) return [];
    return [
      {
        fingerprint: `${rule.id}:entity`,
        subjectKind: "report",
        subjectId: "unsold",
        severity: "review",
        title: `${products} product${products === 1 ? "" : "s"} unsold for 60 days`,
        summary: `In stock throughout ${r.from} – ${r.to} with no recorded sales.${newer ? ` ${newer} newer product${newer === 1 ? "" : "s"} also unsold, but they arrived during the period.` : ""}`,
        nextStep: rule.nextStep,
        evidence: { records: records(aged), recordCount: aged.length, inputs: { products, newerProducts: newer, lookbackDays: 60 }, snapshot: snapshot(r) },
        coverage,
      },
    ];
  }
  if (rule.id === "slow-movers") {
    const products = new Set(r.sources.map((s) => s.id)).size;
    if (!products) return [];
    return [
      {
        fingerprint: `${rule.id}:entity`,
        subjectKind: "report",
        subjectId: "slow",
        severity: "review",
        title: `${products} product${products === 1 ? "" : "s"} with high stock and few sales`,
        summary: `At least ${r.definition.minStock} available and at most ${r.definition.maxSold} sold (same unit) during ${r.from} – ${r.to}.`,
        nextStep: rule.nextStep,
        evidence: {
          records: records(r.sources),
          recordCount: r.sources.length,
          inputs: { products, minStock: r.definition.minStock ?? null, maxSold: r.definition.maxSold ?? null, lookbackDays: 60 },
          snapshot: snapshot(r),
        },
        coverage,
      },
    ];
  }
  if (rule.id === "customer-balances") {
    if (!r.sources.length || r.total === null) return [];
    const overdue = r.sources.filter((s) => s.overdue);
    const overdueTotal = Math.round(overdue.reduce((n, s) => n + (s.amount || 0), 0) * 100) / 100;
    return [
      overdue.length
        ? {
            fingerprint: `${rule.id}:overdue`,
            subjectKind: "report",
            subjectId: "payments",
            severity: "attention" as const,
            title: `${overdue.length} customer balance${overdue.length === 1 ? "" : "s"} past the due date`,
            summary: `${inr(overdueTotal)} is past a recorded ‘balance due by’ date.`,
            nextStep: rule.nextStep,
            evidence: { records: records(overdue), recordCount: overdue.length, inputs: { overdue: overdue.length, overdueTotal }, snapshot: snapshot(r) },
            coverage,
          }
        : {
            fingerprint: `${rule.id}:outstanding`,
            subjectKind: "report",
            subjectId: "payments",
            severity: "info" as const,
            title: `${inr(r.total)} outstanding from customers`,
            summary: `${r.count} sale${r.count === 1 ? "" : "s"} with a recorded balance. No due dates are recorded, so none is classified overdue.`,
            nextStep: rule.nextStep,
            evidence: { records: records(r.sources), recordCount: r.sources.length, inputs: { outstanding: r.total, sales: r.count }, snapshot: snapshot(r) },
            coverage,
          },
    ];
  }
  return [];
}
export const SEVERITY_ORDER: Record<InsightSeverity, number> = { attention: 0, review: 1, info: 2 };
