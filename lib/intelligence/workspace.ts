import {
  calculate,
  number,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";

export const INTELLIGENCE_RULES = "purchase-delivery-v1";
export const DUE_DATE_RULES = "production-due-date-v1";
export const ACTIONS = {
  "purchase.delivery": {
    label: "Apply delivery charge",
    field: "freight",
    permission: "purchase_entry",
    stages: ["received"],
    effects:
      "Delivery charge and calculated totals only. No stock movement, posting, payment or message.",
  },
  "production.due_date": {
    label: "Change due date",
    field: "due",
    permission: "job_issue",
    stages: ["active"],
    effects:
      "The job’s recorded due date only, as a Production revision with its own event. No stock, issue, receipt, rate, payment or message.",
  },
} as const;
export type Totals = {
  delivery: number;
  taxable: number;
  tax: number;
  round: number;
  total: number;
};
export function purchaseTotals(doc: VoucherDocument): Totals {
  const t = calculate(doc, invoiceInterstate(doc)),
    paise = (n: number) => Math.round(n * 100) / 100;
  return {
    delivery: number(doc.h.freight),
    taxable: paise(t.taxable),
    tax: paise(t.igst + t.cgst + t.sgst),
    round: paise(t.round),
    total: paise(t.net),
  };
}
export function previewDelivery(doc: VoucherDocument, amount: unknown) {
  if (
    !doc ||
    doc.form !== "pe" ||
    doc.confirmed ||
    doc.h.purchase_stage !== "received"
  )
    throw Error(
      "Only received, unposted purchases support this correction. Posted bills require an amendment.",
    );
  if (
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > 10000000 ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001
  )
    throw Error(
      "Enter a non-negative delivery charge with at most two decimals.",
    );
  const proposed = structuredClone(doc);
  proposed.h.freight = amount;
  const before = purchaseTotals(doc),
    after = purchaseTotals(proposed);
  if (Object.values(after).some((n) => !Number.isFinite(n)) || after.total < 0)
    throw Error("The proposed invoice totals are invalid.");
  return { proposed, before, after, rules: INTELLIGENCE_RULES };
}
export const PROPOSAL_LABELS: Record<string, string> = {
  ready: "Ready to review",
  awaiting: "Awaiting approval",
  applied: "Applied",
  declined: "Declined",
  discarded: "Discarded",
  stale: "Needs refresh",
  expired: "Needs refresh",
};
export type ReportDefinition = {
  kind: "sales";
  from: string;
  to: string;
  group: "day" | "none";
  view: "list" | "chart";
};
export function validateReport(value: unknown): ReportDefinition {
  const validDate = (s: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  const v = value as ReportDefinition;
  if (
    !v ||
    v.kind !== "sales" ||
    !validDate(v.from) ||
    !validDate(v.to) ||
    v.from > v.to ||
    !["day", "none"].includes(v.group) ||
    !["list", "chart"].includes(v.view)
  )
    throw Error("Choose a valid date range, grouping and view.");
  return { kind: v.kind, from: v.from, to: v.to, group: v.group, view: v.view };
}
export function recordedSales(
  rows: Array<{
    id: string;
    invoice_number: string;
    total: number | null;
    sale_date: string;
  }>,
  definition: ReportDefinition,
) {
  if (
    rows.some(
      (row) => row.total === null || !Number.isFinite(Number(row.total)),
    )
  )
    throw Error(
      "Some bills have missing totals; a complete total cannot be calculated.",
    );
  const groups = new Map<string, number>();
  for (const row of rows) {
    const group = definition.group === "day" ? row.sale_date : "All bills";
    groups.set(
      group,
      (groups.get(group) || 0) + Math.round(Number(row.total) * 100),
    );
  }
  return {
    label: "Recorded sale totals · including tax",
    total:
      rows.reduce((sum, r) => sum + Math.round(Number(r.total) * 100), 0) / 100,
    count: rows.length,
    groups: Array.from(groups).map(([label, paise]) => ({
      label,
      total: paise / 100,
    })),
    rows,
    definition,
    how: "Confirmed bills, each counted once, using their recorded tax-inclusive total. Not cash collected or profit; returns are not netted against this gross-bill measure.",
  };
}
