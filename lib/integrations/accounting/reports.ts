/**
 * Provider-independent report view.
 * Figures are returned only from rows already retrieved into the accounting cache.
 * Operational sales totals are not treated as recognized revenue.
 */

export type AccountingReportKind =
  | "profit_and_loss"
  | "balance_sheet"
  | "receivables"
  | "payables"
  | "sales_register"
  | "purchase_register"
  | "tax_summary"
  | "payments"
  | "cash_flow";

export type AccountingReportLine = {
  remoteId: string;
  label: string;
  amount: number;
};

export type AccountingReport = {
  kind: AccountingReportKind;
  source: "provider_cache" | "unavailable";
  provider: string | null;
  organizationId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  basis: "accrual" | "cash" | null;
  currency: string | null;
  lastSyncedAt: string | null;
  figures: Record<string, number> | null;
  lines: AccountingReportLine[] | null;
  note: string;
};

export type CachedFinancialRow = {
  provider: string;
  organization_id: string | null;
  remote_id: string;
  remote_type: string;
  currency: string | null;
  basis: string | null;
  period_start: string | null;
  period_end: string | null;
  retrieved_at: string;
  normalized: Record<string, unknown>;
};

const REPORT_REMOTE_TYPE: Record<AccountingReportKind, string> = {
  profit_and_loss: "report_profit_and_loss",
  balance_sheet: "report_balance_sheet",
  receivables: "report_receivables",
  payables: "report_payables",
  sales_register: "report_sales_register",
  purchase_register: "report_purchase_register",
  tax_summary: "report_tax_summary",
  payments: "report_payments",
  cash_flow: "report_cash_flow",
};

function asNumberMap(value: unknown): Record<string, number> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
    out[key] = raw;
  }
  return Object.keys(out).length ? out : null;
}

function asLines(value: unknown): AccountingReportLine[] | null {
  if (!Array.isArray(value)) return null;
  const lines: AccountingReportLine[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") return null;
    const record = row as Record<string, unknown>;
    if (typeof record.remoteId !== "string" || typeof record.label !== "string" || typeof record.amount !== "number") {
      return null;
    }
    lines.push({ remoteId: record.remoteId, label: record.label, amount: record.amount });
  }
  return lines;
}

export function reportFromCache(kind: AccountingReportKind, rows: CachedFinancialRow[]): AccountingReport {
  const remoteType = REPORT_REMOTE_TYPE[kind];
  const match = rows.find((row) => row.remote_type === remoteType);
  if (!match) {
    return {
      kind,
      source: "unavailable",
      provider: null,
      organizationId: null,
      periodStart: null,
      periodEnd: null,
      basis: null,
      currency: null,
      lastSyncedAt: null,
      figures: null,
      lines: null,
      note: "No retrieved ledger report is stored for this period. Operational sales are not shown as recognized revenue.",
    };
  }
  const basis = match.basis === "cash" || match.basis === "accrual" ? match.basis : null;
  return {
    kind,
    source: "provider_cache",
    provider: match.provider,
    organizationId: match.organization_id,
    periodStart: match.period_start,
    periodEnd: match.period_end,
    basis,
    currency: match.currency,
    lastSyncedAt: match.retrieved_at,
    figures: asNumberMap(match.normalized.figures),
    lines: asLines(match.normalized.lines),
    note: "Figures come from the retrieved accounting cache, not from threadflo operational totals.",
  };
}

/** Zoho Books report paths. Not called unless a connected test organization is selected. */
export const ZOHO_REPORT_PATHS: Partial<Record<AccountingReportKind, string>> = {
  profit_and_loss: "/reports/profitandloss",
  balance_sheet: "/reports/balancesheet",
  receivables: "/reports/receivabledetails",
  payables: "/reports/payabledetails",
  payments: "/customerpayments",
};
