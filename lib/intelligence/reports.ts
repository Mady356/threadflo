export const REPORT_VERSION = "recorded-v2";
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
] as const;
export type ReportKind = (typeof REPORTS)[number]["kind"];
export type Period = "last7" | "last30" | "last60" | "month" | "lastMonth" | "fixed";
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
    | "none";
  measure: "invoice_total" | "outstanding" | "quantity" | "jobs";
  location: string | null;
  category: string;
  compare: boolean;
  side: "both" | "customers" | "suppliers";
  overdue: boolean;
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
};
const day = 86400000;
export const dateAdd = (s: string, n: number) =>
  new Date(Date.parse(s + "T12:00:00Z") + n * day).toISOString().slice(0, 10);
export function reportDefinition(value: unknown): Definition {
  const v = value as Partial<Definition> & { view?: string };
  if (!v || !REPORTS.some((r) => r.kind === v.kind))
    throw Error("Unsupported report family");
  if (v.version && v.version !== REPORT_VERSION)
    throw Error(
      "This saved report uses an unsupported metric version. Save a reviewed replacement.",
    );
  const kind = v.kind!,
    period = v.period || (v.from && v.to ? "fixed" : "last30");
  if (
    ["stock", "jobs", "payments"].includes(kind) &&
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
  const groups =
    kind === "sales"
      ? ["day", "week", "category", "type", "customer", "product", "none"]
      : kind === "purchases"
        ? ["day", "week", "supplier", "none"]
        : kind === "suppliers"
          ? ["supplier"]
          : kind === "stock"
            ? ["location"]
            : ["none"];
  const group = v.group || groups[0];
  if (!groups.includes(group))
    throw Error("Grouping is not supported for this report");
  const measure =
    kind === "stock" || kind === "unsold"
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
  };
}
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
  return {
    from,
    to,
    today,
    previousFrom: dateAdd(from, -days),
    previousTo: dateAdd(from, -1),
  };
}
export const cents = (n: unknown) => {
  if (n === null || n === undefined || !Number.isFinite(Number(n)))
    throw Error(
      "A source amount is missing; a complete result cannot be calculated",
    );
  return Math.round(Number(n) * 100);
};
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
    change:
      compare && prior !== 0
        ? Math.round(((total - prior) / prior) * 100)
        : null,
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
