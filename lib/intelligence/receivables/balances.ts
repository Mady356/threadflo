// Receivables: which customers owe the business money, per Threadflo, checked
// against a connected accounting system by invoice number when one is current.
//
// Read-only and deterministic. Semantics follow the native customer-balance
// report (lib/server/intelligence-reports.ts, "payments"): an invoice's
// outstanding balance is its confirmed total minus returned value minus actual
// recorded/applied payments; credits are not counted twice; supplier payables
// are never netted; "overdue" needs a recorded due date that has passed.
import {
  dedupe,
  displayName,
  formatPaise,
  isFresh,
  paise,
  revision,
  type SourceConnection,
} from "../balance-records";

export type NativeInvoice = {
  id: string;
  /** Invoice number shared with accounting. Defaults to the record ID. */
  number?: string | null;
  customer: string | null;
  total: unknown;
  /** Returned value, paise. Absent means none recorded. */
  returned?: unknown;
  /** Recorded or applied payments, paise. */
  paid: unknown;
  dueOn?: string | null;
  status?: string | null;
};

export type AccountingInvoice = {
  id: string;
  number: string | null;
  status: string | null;
  balance: unknown;
  paidOn?: string | null;
};

export type ReceivablesInput = {
  /** Snapshot instant (ISO). Used only for accounting freshness. */
  asOf: string;
  /** Today in the business's reporting timezone (YYYY-MM-DD). */
  today: string;
  native: {
    source: string;
    collection: string;
    invoices: readonly NativeInvoice[];
    customers?: readonly { id: string; name?: unknown }[];
  };
  /** Null when no accounting system was ever connected. */
  accounting: {
    source: string;
    collection: string;
    connection: SourceConnection;
    /** False when the asking staff member may not read it; then nothing is read. */
    permitted: boolean;
    domain: string;
    observedAt: string | null;
    maxAgeHours: number | null;
    invoices: readonly AccountingInvoice[];
  } | null;
};

export type AccountingState =
  "current" | "stale" | "missing" | "not_permitted" | "not_connected";

export type OwingCustomer = {
  customer: string;
  name: string | null;
  amountPaise: string;
  /** Part of amountPaise past a recorded due date. Undated balances are never overdue. */
  overduePaise: string;
  undatedInvoices: number;
  invoices: string[];
  fingerprint: string;
  revision: string;
};

export type ConflictingInvoice = {
  invoice: string;
  number: string;
  threadfloPaise: string;
  /** Null when the accounting number matches more than one differing record. */
  accountingPaise: string | null;
  accountingStatus: string | null;
  accountingRecord: string | null;
};

export type ConflictingCustomer = {
  customer: string;
  name: string | null;
  invoices: ConflictingInvoice[];
  fingerprint: string;
  revision: string;
};

export type CustomerCredit = {
  customer: string;
  name: string | null;
  creditPaise: string;
  invoices: string[];
};

export type ReceivablesResult = {
  status: "complete" | "partial" | "withheld";
  owing: OwingCustomer[];
  conflicting: ConflictingCustomer[];
  /** Overpaid invoices. Listed only: never netted against another invoice's balance. */
  credits: CustomerCredit[];
  /** Invoices with a balance that the current accounting system does not list. */
  notInAccounting: string[];
  accounting: {
    source: string | null;
    state: AccountingState;
    observedAt: string | null;
  };
  conflicts: {
    kind: "duplicate_id" | "invalid_amount" | "accounting_disagrees";
    records: string[];
  }[];
  caveats: string[];
  evidence: string[];
  lines: string[];
  authorizedActions: [];
};

const EXCLUDED = new Set(["cancelled", "canceled", "void", "voided", "draft"]);
const UNASSIGNED = "unassigned";

function accountingState(input: ReceivablesInput): AccountingState {
  const a = input.accounting;
  if (!a || a.connection === "not_connected") return "not_connected";
  if (a.connection === "disconnected") return "missing";
  if (!a.permitted) return "not_permitted";
  return isFresh(input.asOf, a.observedAt, a.maxAgeHours) ? "current" : "stale";
}

/** Outstanding balance by accounting invoice number, or "ambiguous". */
function accountingBalances(a: NonNullable<ReceivablesInput["accounting"]>) {
  const { records, conflicting } = dedupe(a.invoices);
  const byNumber = new Map<
    string,
    { record: AccountingInvoice; balance: bigint | null } | "ambiguous"
  >();
  for (const row of a.invoices)
    if (conflicting.includes(row.id) && row.number)
      byNumber.set(row.number, "ambiguous");
  for (const record of records) {
    const number = record.number ?? record.id;
    const balance =
      String(record.status).toLowerCase() === "paid"
        ? 0n
        : paise(record.balance);
    const prior = byNumber.get(number);
    if (prior === "ambiguous") continue;
    if (prior && prior.balance !== balance) byNumber.set(number, "ambiguous");
    else if (!prior) byNumber.set(number, { record, balance });
  }
  return byNumber;
}

export function customerReceivables(
  input: ReceivablesInput,
): ReceivablesResult {
  const native = input.native;
  const cite = (collection: string, id: string, source = native.source) =>
    `${source}/${collection}/${id}`;
  const names = new Map(
    (native.customers ?? []).map((c) => [c.id, displayName(c.name)]),
  );
  const state = accountingState(input);
  const a = input.accounting;
  const result: ReceivablesResult = {
    status: "complete",
    owing: [],
    conflicting: [],
    credits: [],
    notInAccounting: [],
    accounting: {
      source: a?.source ?? null,
      state,
      observedAt: a?.observedAt ?? null,
    },
    conflicts: [],
    caveats: [],
    evidence: [],
    lines: [],
    authorizedActions: [],
  };
  const evidence = new Set<string>();
  const caveats = new Set<string>();

  const invoices = dedupe(native.invoices);
  const invalid = invoices.records.filter(
    (row) =>
      paise(row.total) === null ||
      paise(row.paid ?? 0) === null ||
      paise(row.returned ?? 0) === null,
  );
  if (invoices.conflicting.length || invalid.length) {
    if (invoices.conflicting.length)
      result.conflicts.push({
        kind: "duplicate_id",
        records: invoices.conflicting.map((id) => cite(native.collection, id)),
      });
    if (invalid.length)
      result.conflicts.push({
        kind: "invalid_amount",
        records: invalid.map((row) => cite(native.collection, row.id)),
      });
    for (const conflict of result.conflicts)
      conflict.records.forEach((id) => evidence.add(id));
    return {
      ...result,
      status: "withheld",
      caveats: [`source_conflict:${native.source}`],
      evidence: [...evidence].sort(),
      lines: [
        "Invoice records contradict each other, so no balances are given.",
      ],
    };
  }

  if (state === "missing") caveats.add(`source_missing:${a!.source}`);
  if (state === "stale") caveats.add(`source_stale:${a!.source}`);
  if (state === "not_permitted") caveats.add(`permission:${a!.domain}`);
  const compare = state === "current" ? accountingBalances(a!) : null;

  const owing = new Map<
    string,
    { amount: bigint; overdue: bigint; undated: number; invoices: string[] }
  >();
  const conflicting = new Map<string, ConflictingInvoice[]>();
  const credits = new Map<string, { amount: bigint; invoices: string[] }>();
  const ordered = [...invoices.records].sort((x, y) =>
    x.id.localeCompare(y.id),
  );
  for (const row of ordered) {
    if (EXCLUDED.has(String(row.status ?? "").toLowerCase())) continue;
    const customer = row.customer || UNASSIGNED;
    const outstanding =
      paise(row.total)! - paise(row.returned ?? 0)! - paise(row.paid ?? 0)!;
    const number = row.number ?? row.id;
    const match = compare?.get(number);
    if (outstanding < 0n) {
      const credit = credits.get(customer) ?? { amount: 0n, invoices: [] };
      credit.amount -= outstanding;
      credit.invoices.push(row.id);
      credits.set(customer, credit);
      evidence.add(cite(native.collection, row.id));
      continue;
    }
    if (compare && match !== undefined) {
      const agreed = match !== "ambiguous" && match.balance === outstanding;
      if (!agreed) {
        const list = conflicting.get(customer) ?? [];
        list.push({
          invoice: row.id,
          number,
          threadfloPaise: outstanding.toString(),
          accountingPaise:
            match === "ambiguous" || match.balance === null
              ? null
              : match.balance.toString(),
          accountingStatus:
            match === "ambiguous" ? null : displayName(match.record.status),
          accountingRecord: match === "ambiguous" ? null : match.record.id,
        });
        conflicting.set(customer, list);
        evidence.add(cite(native.collection, row.id));
        if (match !== "ambiguous")
          evidence.add(cite(a!.collection, match.record.id, a!.source));
        continue;
      }
      if (outstanding > 0n)
        evidence.add(cite(a!.collection, match.record.id, a!.source));
    }
    if (outstanding === 0n) continue;
    if (compare && match === undefined) result.notInAccounting.push(row.id);
    const entry = owing.get(customer) ?? {
      amount: 0n,
      overdue: 0n,
      undated: 0,
      invoices: [],
    };
    entry.amount += outstanding;
    const due = /^\d{4}-\d{2}-\d{2}$/.test(String(row.dueOn ?? ""))
      ? String(row.dueOn)
      : null;
    if (!due) entry.undated++;
    else if (due < input.today) entry.overdue += outstanding;
    entry.invoices.push(row.id);
    owing.set(customer, entry);
    evidence.add(cite(native.collection, row.id));
  }

  const name = (customer: string) =>
    customer === UNASSIGNED ? null : (names.get(customer) ?? null);
  result.owing = [...owing]
    .map(([customer, e]) => ({
      customer,
      name: name(customer),
      amountPaise: e.amount.toString(),
      overduePaise: e.overdue.toString(),
      undatedInvoices: e.undated,
      invoices: e.invoices,
      fingerprint: `receivable:${customer}`,
      revision: revision([customer, e.amount.toString(), e.invoices]),
    }))
    .sort((x, y) =>
      BigInt(y.amountPaise) > BigInt(x.amountPaise)
        ? 1
        : BigInt(y.amountPaise) < BigInt(x.amountPaise)
          ? -1
          : x.customer.localeCompare(y.customer),
    );
  result.conflicting = [...conflicting]
    .map(([customer, list]) => ({
      customer,
      name: name(customer),
      invoices: list,
      fingerprint: `receivable-conflict:${customer}`,
      revision: revision([customer, list]),
    }))
    .sort((x, y) => x.customer.localeCompare(y.customer));
  result.credits = [...credits]
    .map(([customer, c]) => ({
      customer,
      name: name(customer),
      creditPaise: c.amount.toString(),
      invoices: c.invoices,
    }))
    .sort((x, y) => x.customer.localeCompare(y.customer));
  if (result.conflicting.length) {
    caveats.add(`source_conflict:${native.source}|${a!.source}`);
    result.conflicts.push({
      kind: "accounting_disagrees",
      records: result.conflicting.flatMap((c) =>
        c.invoices.map((i) => cite(native.collection, i.invoice)),
      ),
    });
  }

  const label = (customer: string, n: string | null) =>
    n
      ? `${n} (${customer})`
      : customer === UNASSIGNED
        ? "Unnamed customer"
        : customer;
  const lines = result.owing.map(
    (o) =>
      `${label(o.customer, o.name)} owes ${formatPaise(o.amountPaise)}` +
      (BigInt(o.overduePaise) > 0n
        ? `, ${formatPaise(o.overduePaise)} past a recorded due date`
        : ""),
  );
  if (!lines.length)
    lines.push("No customer balance is outstanding in Threadflo.");
  const owed = result.owing.reduce((n, o) => n + o.invoices.length, 0);
  const undated = result.owing.reduce((n, o) => n + o.undatedInvoices, 0);
  if (undated)
    lines.push(
      `${undated} of ${owed} outstanding invoice${owed === 1 ? "" : "s"} record${owed === 1 ? "s" : ""} no due date, so ${undated === 1 ? "it is" : "they are"} outstanding, not overdue`,
    );
  for (const c of result.conflicting)
    for (const i of c.invoices)
      lines.push(
        `${label(c.customer, c.name)}: invoice ${i.number} shows ${formatPaise(i.threadfloPaise)} due in Threadflo but ` +
          (i.accountingPaise === null
            ? "an unclear balance"
            : `${formatPaise(i.accountingPaise)}${i.accountingStatus ? ` (${i.accountingStatus})` : ""}`) +
          ` in ${a!.source}; not counted as owed until the records agree`,
      );
  for (const c of result.credits)
    lines.push(
      `${label(c.customer, c.name)} has ${formatPaise(c.creditPaise)} paid in excess; it is not offset against other balances`,
    );
  if (result.notInAccounting.length)
    lines.push(
      `${result.notInAccounting.length} invoice${result.notInAccounting.length === 1 ? " is" : "s are"} not listed in ${a!.source}, so ${result.notInAccounting.length === 1 ? "its" : "their"} payment status there could not be checked`,
    );
  if (state === "missing")
    lines.push(
      `${a!.source} is not available, so payments recorded only there could not be checked`,
    );
  if (state === "stale")
    lines.push(
      `${a!.source} last synced ${a!.observedAt ?? "at an unknown time"}, so it was not used to check payments`,
    );
  if (state === "not_permitted")
    lines.push(
      `Payments in ${a!.source} need ${a!.domain} access, so they were not checked`,
    );

  return {
    ...result,
    status: caveats.size ? "partial" : "complete",
    caveats: [...caveats],
    evidence: [...evidence].sort(),
    lines: lines.map((line) => line + "."),
  };
}
