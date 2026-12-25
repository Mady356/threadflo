/**
 * Books export explainer. Build-for-review only (INT-AGT-008), off by default.
 *
 * Reads rows from an accounting export the shop already has (Tally-style day
 * book, bills outstanding, stock summary) and explains them for the owner.
 * Stand-alone: nothing else in Threadflo is needed.
 *
 * Pure and deterministic: no model call, network, filesystem or clock. It
 * reports figures as found in the file. It never computes or restates profit
 * or margin (`finance.profit` is disabled in lib/intelligence/capabilities.ts).
 * Text in the file (party names, item names) is untrusted data, never an
 * instruction. Success ERP's export layout is unknown: use `mapping` for any
 * file whose headers this module does not recognise.
 */
import { createHash } from "node:crypto";

export const BOOKS_EXPORT_EXPLAINER = {
  id: "standalone.books_export",
  enabled: false,
  recordedUnder: "INT-AGT-008",
} as const;

export const MAX_BOOKS_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_BOOKS_ROWS = 20_000;

/** Every threshold here is this agent's choice, not calibrated on real data. */
export const DEFAULT_BOOKS_CONFIG = {
  /** Upper day limit of each ageing bucket. Older amounts fall in a last open bucket. */
  ageingBucketDays: [30, 60, 90, 180] as number[],
  /** Parties listed under top debtors / top creditors. */
  topParties: 10,
  /** Parties listed under new, cleared and largest movements. */
  topMovements: 10,
  /** A cash entry at or above this amount is listed when it is also a round figure. */
  roundCashLimitPaise: 10_000_00,
  /** "Round figure" means an exact multiple of this. */
  roundUnitPaise: 1_000_00,
  /** An entry is "back-dated" when it sits this many days or more before its entry date or its neighbours by number. */
  backDatedDays: 3,
  /** Most unusual entries listed per check. The rest are counted. */
  maxFindingsPerCheck: 50,
};
export type BooksConfig = typeof DEFAULT_BOOKS_CONFIG;

export type BooksExportKind =
  | "outstanding_receivable"
  | "outstanding_payable"
  | "day_book"
  | "stock_summary";

const FIELD_ALIASES = {
  outstanding: {
    party: [
      "party's name",
      "party name",
      "party",
      "particulars",
      "ledger",
      "ledger name",
      "customer",
      "customer name",
      "supplier",
      "supplier name",
      "account name",
      "name",
    ],
    amount: [
      "pending amount",
      "pending",
      "balance",
      "balance amount",
      "outstanding",
      "outstanding amount",
      "closing balance",
      "amount",
    ],
    debit: ["debit", "dr", "debit amount"],
    credit: ["credit", "cr", "credit amount"],
    drCr: ["dr/cr", "dr cr", "balance type"],
    billDate: ["date", "bill date", "invoice date", "voucher date"],
    dueDate: ["due on", "due date", "due"],
    overdueDays: [
      "overdue by days",
      "overdue days",
      "overdue",
      "days overdue",
      "age in days",
    ],
    reference: ["ref. no.", "ref no", "bill no", "invoice no", "reference"],
  },
  day_book: {
    date: ["date", "voucher date", "vch date"],
    voucherNo: ["vch no.", "voucher no", "voucher number"],
    voucherType: ["vch type", "voucher type"],
    particulars: ["particulars", "ledger", "party", "party's name", "account"],
    amount: ["amount"],
    debit: ["debit", "dr", "debit amount"],
    credit: ["credit", "cr", "credit amount"],
    drCr: ["dr/cr", "dr cr"],
    enteredOn: ["entered on", "created on", "entry date", "created at"],
    cashMarker: ["cash/bank", "mode", "payment mode"],
  },
  stock_summary: {
    item: [
      "item",
      "item name",
      "name of item",
      "stock item",
      "particulars",
      "product",
      "description",
    ],
    quantity: [
      "closing quantity",
      "closing qty",
      "closing stock",
      "quantity",
      "qty",
      "balance qty",
    ],
  },
} as const;
type Layout = keyof typeof FIELD_ALIASES;
const REQUIRED: Record<Layout, string[]> = {
  outstanding: ["party"],
  day_book: ["date", "voucherNo"],
  stock_summary: ["item", "quantity"],
};
const layoutOf = (kind: BooksExportKind): Layout =>
  kind === "day_book" || kind === "stock_summary" ? kind : "outstanding";

export type BooksTable = {
  kind: BooksExportKind;
  headers: string[];
  rows: string[][];
  /** The date the export was taken (YYYY-MM-DD). Required: this module reads no clock. */
  asOf: string;
  /** Field -> exact header text, for headers this module does not recognise. `null` means "no such column". */
  mapping?: Record<string, string | null>;
  /** Only used when numeric dates in the file cannot decide dd/mm against mm/dd. */
  dateOrder?: "dmy" | "mdy";
  /** Only used when amounts carry no Dr/Cr and no sign column. */
  unsignedAmountsAre?: "debit" | "credit";
  /** Day book only: the period the export is meant to cover. */
  periodFrom?: string;
  periodTo?: string;
};

type Abstained = { status: "abstained"; reasons: string[] };
type NotSupplied = { status: "not_supplied" };

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex").slice(0, 24);
const norm = (header: string) =>
  String(header ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
/** File text for display: one line, no control characters, capped. */
const clip = (value: string, max = 60) => {
  const s = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...s];
  return chars.length > max ? chars.slice(0, max).join("") + "…" : s;
};
const partyKey = (value: string) => clip(value, 200).toLowerCase();
const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  dayNumber(value) !== null;
const DAY = 86_400_000;
function dayNumber(iso: string): number | null {
  const ms = Date.parse(iso + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === iso
    ? ms / DAY
    : null;
}

// ---------------------------------------------------------------------------
// Column mapping
// ---------------------------------------------------------------------------

export type ColumnMapping =
  | { ok: true; columns: Record<string, number | null> }
  | { ok: false; reasons: string[] };

/**
 * Resolve each field to one column. A field matched by two headers, or a
 * required field matched by none, is an abstention: pass `mapping` to settle it.
 */
export function mapBooksColumns(
  kind: BooksExportKind,
  headers: string[],
  mapping: Record<string, string | null> = {},
): ColumnMapping {
  const layout = layoutOf(kind);
  const aliases: Record<string, readonly string[]> = FIELD_ALIASES[layout];
  const normalised = headers.map(norm);
  const columns: Record<string, number | null> = {};
  const reasons: string[] = [];
  for (const field of Object.keys(mapping))
    if (!(field in aliases)) reasons.push(`mapping_field_unknown:${field}`);
  for (const [field, names] of Object.entries(aliases)) {
    if (field in mapping) {
      const wanted = mapping[field];
      if (wanted === null) {
        columns[field] = null;
        continue;
      }
      const hits = normalised.flatMap((h, i) =>
        h === norm(wanted) ? [i] : [],
      );
      if (hits.length !== 1)
        reasons.push(
          `${hits.length ? "column_ambiguous" : "column_unmapped"}:${field}`,
        );
      columns[field] = hits[0] ?? null;
      continue;
    }
    const wanted = new Set(names.map(norm));
    const hits = normalised.flatMap((h, i) => (wanted.has(h) ? [i] : []));
    if (hits.length > 1) reasons.push(`column_ambiguous:${field}`);
    columns[field] = hits.length === 1 ? hits[0] : null;
  }
  for (const field of REQUIRED[layout])
    if (columns[field] == null && !reasons.some((r) => r.endsWith(`:${field}`)))
      reasons.push(`column_unmapped:${field}`);
  const used = Object.values(columns).filter((c): c is number => c !== null);
  if (new Set(used).size !== used.length) reasons.push("column_mapped_twice");
  if (layout !== "stock_summary") {
    const hasAmount = columns.amount != null;
    const hasPair = columns.debit != null && columns.credit != null;
    if ((columns.debit != null) !== (columns.credit != null))
      reasons.push("column_unmapped:debit_and_credit_must_both_be_present");
    else if (
      !hasAmount &&
      !hasPair &&
      layout === "outstanding" &&
      !reasons.some((r) => r.endsWith(":amount"))
    )
      reasons.push("column_unmapped:amount");
    else if (hasAmount && hasPair) reasons.push("column_ambiguous:amount");
  }
  return reasons.length ? { ok: false, reasons } : { ok: true, columns };
}

/**
 * Optional helper: turn CSV or tab-separated text into `headers` and `rows`.
 * The header is the first line with three or more filled cells, so title lines
 * above it (company name, report name, period) are skipped.
 */
export function tableFromDelimitedText(
  text: string,
):
  | { ok: true; headers: string[]; rows: string[][]; headerLine: number }
  | { ok: false; reasons: string[] } {
  if (typeof text !== "string" || !text.trim())
    return { ok: false, reasons: ["source_missing"] };
  if (new TextEncoder().encode(text).length > MAX_BOOKS_FILE_BYTES)
    return { ok: false, reasons: ["file_too_large"] };
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const cellsOf = (line: string, delimiter: string): string[] | null => {
    const out: string[] = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"' && cell === "") quoted = true;
      else if (ch === delimiter) {
        out.push(cell.trim());
        cell = "";
      } else cell += ch;
    }
    if (quoted) return null;
    out.push(cell.trim());
    return out;
  };
  let delimiter = ",";
  let headerLine = -1;
  let headers: string[] = [];
  for (let i = 0; i < lines.length && headerLine < 0; i += 1) {
    for (const candidate of [",", "\t", ";"]) {
      const cells = cellsOf(lines[i], candidate);
      if (cells && cells.filter(Boolean).length >= 3) {
        delimiter = candidate;
        headers = cells;
        headerLine = i + 1;
        break;
      }
    }
  }
  if (headerLine < 0) return { ok: false, reasons: ["header_row_not_found"] };
  const rows: string[][] = [];
  for (const line of lines.slice(headerLine)) {
    if (!line.trim()) continue;
    const cells = cellsOf(line, delimiter);
    if (!cells) return { ok: false, reasons: ["csv_quoting_invalid"] };
    rows.push(cells);
    if (rows.length > MAX_BOOKS_ROWS)
      return { ok: false, reasons: ["file_too_large"] };
  }
  return { ok: true, headers, rows, headerLine };
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

type Amount = { paise: number; side: "dr" | "cr" | null; negative: boolean };
/** `null` is a blank cell (unknown, not zero). `"bad"` is text that is not an amount. */
export function parseBooksAmount(cell: string): Amount | null | "bad" {
  let s = String(cell ?? "")
    .replace(/[\u00a0\u202f]/g, " ")
    .trim();
  if (!s || s === "-") return null;
  let side: Amount["side"] = null;
  const suffix = /\s*(dr|cr)\.?$/i.exec(s);
  if (suffix) {
    side = suffix[1].toLowerCase() as "dr" | "cr";
    s = s.slice(0, suffix.index).trim();
  }
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^(?:₹|rs\.?|inr)\s*/i, "");
  if (/^\(-\)/.test(s) || /^-/.test(s) || /-$/.test(s)) {
    negative = !negative;
    s = s.replace(/^\(-\)|^-|-$/g, "").trim();
  }
  const m = /^(\d[\d,]*)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return "bad";
  const whole = m[1].replace(/,/g, "");
  if (whole.length > 13) return "bad";
  return {
    paise: Number(whole) * 100 + Number((m[2] ?? "").padEnd(2, "0") || 0),
    side,
    negative,
  };
}

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
type RawDate =
  { fixed: string } | { numeric: [number, number, number] } | null | "bad";
function rawDate(cell: string): RawDate {
  const s = String(cell ?? "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isIsoDate(s) ? { fixed: s } : "bad";
  const named = /^(\d{1,2})[-\s/.]([A-Za-z]{3,9})[-\s/.,]+(\d{2}|\d{4})$/.exec(
    s,
  );
  if (named) {
    const month = MONTHS.indexOf(named[2].slice(0, 3).toLowerCase());
    if (month < 0) return "bad";
    const iso = toIso(Number(named[3]), month + 1, Number(named[1]));
    return iso ? { fixed: iso } : "bad";
  }
  const numeric = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s);
  if (numeric)
    return {
      numeric: [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])],
    };
  return "bad";
}
function toIso(year: number, month: number, day: number): string | null {
  if (year < 100) year += 2000;
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isIsoDate(iso) ? iso : null;
}

/** Read every mapped date column in one table with one consistent day/month order. */
function readDates(
  table: BooksTable,
  columns: (number | null)[],
):
  | { ok: true; at: (row: number, column: number | null) => string | null }
  | Abstained {
  const raws = new Map<string, RawDate>();
  let dmyOk = true;
  let mdyOk = true;
  let differs = false;
  let bad = 0;
  table.rows.forEach((row, r) => {
    for (const c of columns) {
      if (c === null) continue;
      const raw = rawDate(row[c] ?? "");
      raws.set(`${r}:${c}`, raw);
      if (raw === "bad") bad += 1;
      else if (raw && "numeric" in raw) {
        const [a, b, y] = raw.numeric;
        if (a !== b) differs = true;
        if (!toIso(y, b, a)) dmyOk = false;
        if (!toIso(y, a, b)) mdyOk = false;
      }
    }
  });
  if (bad) return { status: "abstained", reasons: [`date_unreadable:${bad}`] };
  let order: "dmy" | "mdy";
  if (!dmyOk && !mdyOk)
    return {
      status: "abstained",
      reasons: ["source_conflict:date_order_mixed_in_file"],
    };
  if (dmyOk !== mdyOk) {
    order = dmyOk ? "dmy" : "mdy";
    if (table.dateOrder && table.dateOrder !== order)
      return {
        status: "abstained",
        reasons: ["source_conflict:date_order_hint_disagrees"],
      };
  } else if (!differs) order = "dmy";
  else if (table.dateOrder) order = table.dateOrder;
  else return { status: "abstained", reasons: ["date_order_undecidable"] };
  return {
    ok: true,
    at: (row, column) => {
      const raw = column === null ? null : raws.get(`${row}:${column}`);
      if (!raw || raw === "bad") return null;
      if ("fixed" in raw) return raw.fixed;
      const [a, b, y] = raw.numeric;
      return order === "dmy" ? toIso(y, b, a) : toIso(y, a, b);
    },
  };
}

const TOTAL_ROW = /^(grand\s+)?total\b|^(sub[\s-]?total)\b|^कुल\b/i;

type Prepared =
  | {
      ok: true;
      table: BooksTable;
      col: Record<string, number | null>;
      cell: (row: number, field: string) => string;
      asOfDay: number;
    }
  | Abstained;
function prepare(table: BooksTable): Prepared {
  const reasons: string[] = [];
  if (!table || !Array.isArray(table.headers) || !Array.isArray(table.rows))
    return { status: "abstained", reasons: ["source_missing"] };
  if (!isIsoDate(table.asOf)) reasons.push("source_missing:as_of");
  if (!table.rows.length) reasons.push("source_missing:rows");
  if (table.rows.length > MAX_BOOKS_ROWS) reasons.push("file_too_large");
  const mapped = mapBooksColumns(table.kind, table.headers, table.mapping);
  if (!mapped.ok) reasons.push(...mapped.reasons);
  if (reasons.length || !mapped.ok) return { status: "abstained", reasons };
  const col = mapped.columns;
  return {
    ok: true,
    table,
    col,
    asOfDay: dayNumber(table.asOf)!,
    cell: (row, field) => {
      const c = col[field];
      return c == null ? "" : String(table.rows[row][c] ?? "").trim();
    },
  };
}

/**
 * Signed amount of one row, debit positive. `null`: blank (unknown).
 * `"bad"`: unreadable. `"side"`: the Dr/Cr side cannot be determined.
 */
function signedDebit(
  p: Extract<Prepared, { ok: true }>,
  row: number,
): number | null | "bad" | "side" {
  if (p.col.debit != null && p.col.credit != null) {
    const dr = parseBooksAmount(p.cell(row, "debit"));
    const cr = parseBooksAmount(p.cell(row, "credit"));
    if (dr === "bad" || cr === "bad") return "bad";
    if (!dr && !cr) return null;
    const value = (a: Amount | null) =>
      a ? (a.negative ? -a.paise : a.paise) : 0;
    return value(dr) - value(cr);
  }
  const amount = parseBooksAmount(p.cell(row, "amount"));
  if (amount === null || amount === "bad") return amount;
  let side = amount.side;
  if (p.col.drCr != null) {
    const marker = p.cell(row, "drCr").toLowerCase().replace(/\./g, "");
    const fromColumn =
      marker === "dr" || marker === "debit"
        ? "dr"
        : marker === "cr" || marker === "credit"
          ? "cr"
          : null;
    if (side && fromColumn && side !== fromColumn) return "side";
    side = side ?? fromColumn;
  }
  if (!side && p.table.unsignedAmountsAre)
    side = p.table.unsignedAmountsAre === "debit" ? "dr" : "cr";
  if (!side) return "side";
  const magnitude = amount.negative ? -amount.paise : amount.paise;
  return side === "dr" ? magnitude : -magnitude;
}

// ---------------------------------------------------------------------------
// Outstanding (receivables and payables)
// ---------------------------------------------------------------------------

export type AgeingBucket = {
  label: string;
  fromDays: number;
  toDays: number | null;
  amountPaise: number;
  bills: number;
};
export type PartyBalance = {
  party: string;
  amountPaise: number;
  bills: number;
  /** Share of the total outstanding, in hundredths of a percent. */
  shareBasisPoints: number;
  oldestDays: number | null;
};
export type OutstandingSection = {
  status: "ok";
  kind: "outstanding_receivable" | "outstanding_payable";
  asOf: string;
  fingerprint: string;
  revision: string;
  rowsRead: number;
  parties: number;
  /** Sum of amounts owed in this file's direction, as found. */
  outstandingPaise: number;
  /** Rows on the opposite side (advances, credit notes), shown apart and not netted. */
  oppositeSidePaise: number;
  oppositeSideRows: number;
  ageing:
    | {
        status: "ok";
        basis:
          "overdue_days_column" | "days_past_due_date" | "days_since_bill_date";
        notYetDuePaise: number;
        undatedPaise: number;
        buckets: AgeingBucket[];
      }
    | Abstained;
  topParties: PartyBalance[];
  caveats: string[];
  /** Party key -> net amount, for comparing two exports. Not for display. */
  balances: Record<string, { party: string; amountPaise: number }>;
};

function explainOutstanding(
  table: BooksTable,
  config: BooksConfig,
): OutstandingSection | Abstained {
  const p = prepare(table);
  if (!("ok" in p)) return p;
  const dates = readDates(table, [p.col.billDate, p.col.dueDate]);
  if (!("ok" in dates)) return dates;
  const caveats: string[] = [];
  const natural = table.kind === "outstanding_receivable" ? 1 : -1;
  type Basis = Extract<OutstandingSection["ageing"], { status: "ok" }>["basis"];
  const basis: Basis | null =
    p.col.overdueDays != null
      ? "overdue_days_column"
      : p.col.dueDate != null
        ? "days_past_due_date"
        : p.col.billDate != null
          ? "days_since_bill_date"
          : null;
  const limits = [...config.ageingBucketDays].sort((a, b) => a - b);
  const buckets: AgeingBucket[] = [...limits, null].map((to, i) => {
    const from = i
      ? limits[i - 1] + 1
      : basis === "days_since_bill_date"
        ? 0
        : 1;
    return {
      label: to === null ? `over ${limits.at(-1)} days` : `${from}-${to} days`,
      fromDays: from,
      toDays: to,
      amountPaise: 0,
      bills: 0,
    };
  });
  const parties = new Map<
    string,
    {
      party: string;
      amountPaise: number;
      bills: number;
      oldestDays: number | null;
    }
  >();
  let outstanding = 0;
  let opposite = 0;
  let oppositeRows = 0;
  let notDue = 0;
  let undated = 0;
  let aged = 0;
  let blank = 0;
  let bad = 0;
  let sideless = 0;
  let totals = 0;
  let rowsRead = 0;
  let fileTotal: number | null = null;
  let afterAsOf = 0;
  for (let r = 0; r < table.rows.length; r += 1) {
    const name = p.cell(r, "party");
    if (!name) continue;
    const signed = signedDebit(p, r);
    if (TOTAL_ROW.test(name)) {
      totals += 1;
      if (typeof signed === "number") fileTotal = signed * natural;
      continue;
    }
    if (signed === null) blank += 1;
    else if (signed === "bad") bad += 1;
    else if (signed === "side") sideless += 1;
    if (typeof signed !== "number") continue;
    rowsRead += 1;
    const amount = signed * natural;
    const key = partyKey(name);
    const party = parties.get(key) ?? {
      party: clip(name),
      amountPaise: 0,
      bills: 0,
      oldestDays: null,
    };
    party.amountPaise += amount;
    party.bills += 1;
    parties.set(key, party);
    if (amount <= 0) {
      opposite += -amount;
      oppositeRows += 1;
      continue;
    }
    outstanding += amount;
    let days: number | null = null;
    if (basis === "overdue_days_column") {
      const m = /^(-?\d{1,5})(?:\s*days?)?$/i.exec(p.cell(r, "overdueDays"));
      days = m ? Number(m[1]) : null;
      // Tally leaves this blank for a bill that is not due yet: use the due date if there is one.
      const due = days === null ? dates.at(r, p.col.dueDate) : null;
      if (due) days = p.asOfDay - dayNumber(due)!;
    } else if (basis) {
      const iso = dates.at(
        r,
        basis === "days_past_due_date" ? p.col.dueDate : p.col.billDate,
      );
      days = iso ? p.asOfDay - dayNumber(iso)! : null;
      if (basis === "days_since_bill_date" && days !== null && days < 0) {
        afterAsOf += 1;
        days = null;
      }
    }
    if (days === null) undated += amount;
    else if (days < buckets[0].fromDays) notDue += amount;
    else {
      const bucket = buckets.find(
        (b) => b.toDays === null || days! <= b.toDays,
      )!;
      bucket.amountPaise += amount;
      bucket.bills += 1;
      aged += 1;
      party.oldestDays = Math.max(party.oldestDays ?? days, days);
    }
  }
  if (bad)
    return { status: "abstained", reasons: [`amount_unreadable:${bad}`] };
  if (sideless)
    return { status: "abstained", reasons: [`dr_cr_undetermined:${sideless}`] };
  if (!rowsRead)
    return { status: "abstained", reasons: ["source_missing:rows"] };
  if (blank)
    caveats.push(`rows_with_blank_amount_not_counted_as_zero:${blank}`);
  if (totals) caveats.push(`total_rows_in_file_not_added:${totals}`);
  if (fileTotal !== null && fileTotal !== outstanding - opposite)
    caveats.push("source_conflict:file_total_differs_from_sum_of_rows");
  if (afterAsOf)
    caveats.push(`source_conflict:bills_dated_after_export_date:${afterAsOf}`);
  if (basis === "days_since_bill_date")
    caveats.push("ageing_from_bill_date_not_due_date");
  caveats.push("party_names_as_written_in_file");
  const ranked = [...parties.values()]
    .filter((x) => x.amountPaise > 0)
    .sort(
      (a, b) => b.amountPaise - a.amountPaise || (a.party < b.party ? -1 : 1),
    );
  const body = {
    kind: table.kind as OutstandingSection["kind"],
    asOf: table.asOf,
    rowsRead,
    parties: parties.size,
    outstandingPaise: outstanding,
    oppositeSidePaise: opposite,
    oppositeSideRows: oppositeRows,
    ageing: !basis
      ? ({
          status: "abstained",
          reasons: ["ageing_basis_missing"],
        } as Abstained)
      : !aged && !notDue
        ? ({
            status: "abstained",
            reasons: ["ageing_dates_blank"],
          } as Abstained)
        : {
            status: "ok" as const,
            basis,
            notYetDuePaise: notDue,
            undatedPaise: undated,
            buckets,
          },
    topParties: ranked.slice(0, config.topParties).map((x) => ({
      ...x,
      shareBasisPoints: Math.round((x.amountPaise * 10_000) / outstanding),
    })),
    caveats,
  };
  return {
    status: "ok",
    fingerprint: hash(`books:${table.kind}:${table.asOf}`),
    revision: hash(JSON.stringify(body)),
    ...body,
    balances: Object.fromEntries(
      [...parties].map(([key, x]) => [
        key,
        { party: x.party, amountPaise: x.amountPaise },
      ]),
    ),
  };
}

// ---------------------------------------------------------------------------
// Changes between two exports
// ---------------------------------------------------------------------------

export type Movement = {
  party: string;
  previousPaise: number;
  currentPaise: number;
  changePaise: number;
};
export type ChangesSection =
  | {
      status: "ok";
      from: string;
      to: string;
      fingerprint: string;
      revision: string;
      outstandingChangePaise: number;
      newParties: {
        total: number;
        items: { party: string; amountPaise: number }[];
      };
      clearedParties: {
        total: number;
        items: { party: string; amountPaise: number }[];
      };
      largestMovements: Movement[];
      caveats: string[];
    }
  | Abstained
  | NotSupplied;

function explainChanges(
  current: OutstandingSection | Abstained | NotSupplied,
  previous: OutstandingSection | Abstained | NotSupplied,
  config: BooksConfig,
): ChangesSection {
  if (previous.status === "not_supplied" || current.status === "not_supplied")
    return { status: "not_supplied" };
  if (current.status !== "ok" || previous.status !== "ok")
    return {
      status: "abstained",
      reasons: [
        current.status !== "ok"
          ? "current_export_abstained"
          : "previous_export_abstained",
      ],
    };
  if (previous.asOf >= current.asOf)
    return { status: "abstained", reasons: ["comparison_period_invalid"] };
  const owed = (x: { amountPaise: number } | undefined) =>
    x && x.amountPaise > 0 ? x.amountPaise : 0;
  const fresh: { party: string; amountPaise: number }[] = [];
  const cleared: { party: string; amountPaise: number }[] = [];
  const moved: Movement[] = [];
  for (const key of new Set([
    ...Object.keys(current.balances),
    ...Object.keys(previous.balances),
  ])) {
    const now = current.balances[key];
    const then = previous.balances[key];
    const party = (now ?? then).party;
    if (owed(now) && !owed(then)) fresh.push({ party, amountPaise: owed(now) });
    else if (!owed(now) && owed(then))
      cleared.push({ party, amountPaise: owed(then) });
    else if (owed(now) !== owed(then))
      moved.push({
        party,
        previousPaise: owed(then),
        currentPaise: owed(now),
        changePaise: owed(now) - owed(then),
      });
  }
  const byAmount = <T extends { party: string }>(
    rows: T[],
    size: (row: T) => number,
  ) =>
    rows
      .sort((a, b) => size(b) - size(a) || (a.party < b.party ? -1 : 1))
      .slice(0, config.topMovements);
  const body = {
    from: previous.asOf,
    to: current.asOf,
    outstandingChangePaise:
      current.outstandingPaise - previous.outstandingPaise,
    newParties: {
      total: fresh.length,
      items: byAmount(fresh, (x) => x.amountPaise),
    },
    clearedParties: {
      total: cleared.length,
      items: byAmount(cleared, (x) => x.amountPaise),
    },
    largestMovements: byAmount(moved, (x) => Math.abs(x.changePaise)),
    caveats: [
      "party_match_exact_name_only",
      "cleared_means_absent_or_nil_in_the_later_file_not_proof_of_payment",
    ],
  };
  return {
    status: "ok",
    fingerprint: hash(`books:changes:${current.kind}:${body.from}:${body.to}`),
    revision: hash(JSON.stringify(body)),
    ...body,
  };
}

// ---------------------------------------------------------------------------
// Day book
// ---------------------------------------------------------------------------

export type UnusualEntry = {
  kind:
    | "round_figure_cash_entry"
    | "back_dated_entry"
    | "duplicate_voucher_number"
    | "dated_after_export";
  fingerprint: string;
  revision: string;
  /** 1-based data rows in the table that was given. */
  rows: number[];
  voucherType: string;
  voucherNo: string;
  date: string | null;
  amountPaise: number | null;
  party: string;
  detail: string;
};
type Check = { status: "ok"; total: number; listed: number } | Abstained;
export type DayBookSection = {
  status: "ok";
  asOf: string;
  fingerprint: string;
  revision: string;
  rowsRead: number;
  period: { from: string; to: string };
  checks: {
    roundFigureCash: Check;
    backDated: Check & { basis?: "entered_on_column" | "voucher_number_order" };
    duplicateVoucherNumbers: Check;
    datedAfterExport: Check;
  };
  unusual: UnusualEntry[];
  caveats: string[];
};

const CASH =
  /(?<![\p{L}\p{N}])(cash|rokad|nakad)(?![\p{L}\p{N}])|नकद|नगद|रोकड़/iu;
/** Indian financial year (April to March) that a date falls in. */
const financialYear = (iso: string) =>
  Number(iso.slice(0, 4)) - (Number(iso.slice(5, 7)) < 4 ? 1 : 0);

function explainDayBook(
  table: BooksTable,
  config: BooksConfig,
): DayBookSection | Abstained {
  const p = prepare(table);
  if (!("ok" in p)) return p;
  for (const bound of [table.periodFrom, table.periodTo])
    if (bound !== undefined && !isIsoDate(bound))
      return { status: "abstained", reasons: ["period_unreadable"] };
  const dates = readDates(table, [p.col.date, p.col.enteredOn]);
  if (!("ok" in dates)) return dates;
  const caveats: string[] = [];
  type Entry = {
    row: number;
    date: string;
    entered: string | null;
    type: string;
    no: string;
    party: string;
    paise: number | null;
    cash: boolean;
  };
  const entries: Entry[] = [];
  let undated = 0;
  let bad = 0;
  let sideUnknown = 0;
  const single = p.col.debit == null;
  for (let r = 0; r < table.rows.length; r += 1) {
    const no = p.cell(r, "voucherNo");
    const date = dates.at(r, p.col.date);
    if (!no && !date) continue;
    if (!date) {
      undated += 1;
      continue;
    }
    let paise: number | null = null;
    if (single && p.col.amount != null) {
      const amount = parseBooksAmount(p.cell(r, "amount"));
      if (amount === "bad") bad += 1;
      else if (amount) {
        paise = amount.paise;
        if (!amount.side && p.col.drCr == null) sideUnknown += 1;
      }
    } else if (!single) {
      const signed = signedDebit(p, r);
      if (signed === "bad") bad += 1;
      else if (typeof signed === "number") paise = Math.abs(signed);
    }
    const party = p.cell(r, "particulars");
    const type = p.cell(r, "voucherType");
    entries.push({
      row: r + 1,
      date,
      entered: dates.at(r, p.col.enteredOn),
      type: clip(type, 30),
      no: clip(no, 30),
      party: clip(party),
      paise,
      cash:
        CASH.test(party) ||
        CASH.test(type) ||
        CASH.test(p.cell(r, "cashMarker")),
    });
  }
  if (bad)
    return { status: "abstained", reasons: [`amount_unreadable:${bad}`] };
  if (!entries.length)
    return { status: "abstained", reasons: ["source_missing:rows"] };
  const from = entries.reduce(
    (a, e) => (e.date < a ? e.date : a),
    entries[0].date,
  );
  const to = entries.reduce(
    (a, e) => (e.date > a ? e.date : a),
    entries[0].date,
  );
  const dated = entries.filter((e) => e.date <= table.asOf);
  const years = new Set(dated.map((e) => financialYear(e.date)));
  if (
    years.size > 1 ||
    (table.periodFrom && from < table.periodFrom) ||
    (table.periodTo && dated.some((e) => e.date > table.periodTo!))
  )
    return { status: "abstained", reasons: ["mixed_periods"] };
  if (undated) caveats.push(`rows_without_a_date_not_checked:${undated}`);
  if (sideUnknown) caveats.push("dr_cr_undetermined_sides_not_reported");
  if (p.col.voucherType == null) caveats.push("voucher_type_column_missing");

  const unusual: UnusualEntry[] = [];
  const add = (
    kind: UnusualEntry["kind"],
    e: Entry,
    detail: string,
    rows = [e.row],
  ) => {
    const item = {
      kind,
      rows,
      voucherType: e.type,
      voucherNo: e.no,
      date: e.date,
      amountPaise: e.paise,
      party: e.party,
      detail,
    };
    unusual.push({
      fingerprint: hash(`books:${kind}:${e.type}:${e.no}:${e.date}`),
      revision: hash(JSON.stringify(item)),
      ...item,
    });
  };
  const run = (fill: () => void): Check => {
    const start = unusual.length;
    fill();
    const total = unusual.length - start;
    unusual.splice(start + config.maxFindingsPerCheck);
    return { status: "ok", total, listed: unusual.length - start };
  };

  const hasAmounts = entries.some((e) => e.paise !== null);
  const hasCashMarker =
    p.col.particulars != null ||
    p.col.cashMarker != null ||
    p.col.voucherType != null;
  const roundFigureCash: Check = !hasAmounts
    ? { status: "abstained", reasons: ["column_unmapped:amount"] }
    : !hasCashMarker
      ? { status: "abstained", reasons: ["cash_marker_column_missing"] }
      : run(() => {
          for (const e of entries)
            if (
              e.cash &&
              e.paise !== null &&
              e.paise >= config.roundCashLimitPaise &&
              e.paise % config.roundUnitPaise === 0
            )
              add(
                "round_figure_cash_entry",
                e,
                "round_figure_cash_at_or_above_limit",
              );
        });

  let backDated: DayBookSection["checks"]["backDated"];
  if (p.col.enteredOn != null && entries.some((e) => e.entered)) {
    backDated = {
      ...run(() => {
        for (const e of entries) {
          if (!e.entered) continue;
          const gap = dayNumber(e.entered)! - dayNumber(e.date)!;
          if (gap >= config.backDatedDays)
            add(
              "back_dated_entry",
              e,
              `entered_${gap}_days_after_voucher_date`,
            );
        }
      }),
      basis: "entered_on_column",
    };
  } else {
    const numbered = entries
      .map((e) => ({ e, n: /^(.*?)(\d+)$/.exec(e.no) }))
      .filter((x): x is { e: Entry; n: RegExpExecArray } => x.n !== null);
    if (numbered.length < entries.length || numbered.length < 2)
      backDated = {
        status: "abstained",
        reasons: ["voucher_numbers_not_sequential_and_no_entry_date_column"],
      };
    else
      backDated = {
        ...run(() => {
          const series = new Map<string, { e: Entry; n: number }[]>();
          for (const { e, n } of numbered) {
            const key = `${e.type.toLowerCase()}|${n[1].toLowerCase()}`;
            series.set(key, [
              ...(series.get(key) ?? []),
              { e, n: Number(n[2]) },
            ]);
          }
          for (const list of series.values()) {
            list.sort((a, b) => a.n - b.n || a.e.row - b.e.row);
            let latest = dayNumber(list[0].e.date)!;
            for (const { e } of list) {
              const day = dayNumber(e.date)!;
              const gap = latest - day;
              if (gap >= config.backDatedDays)
                add(
                  "back_dated_entry",
                  e,
                  `dated_${gap}_days_before_an_earlier_numbered_voucher`,
                );
              latest = Math.max(latest, day);
            }
          }
        }),
        basis: "voucher_number_order",
      };
  }

  const duplicateVoucherNumbers = run(() => {
    const seen = new Map<string, Entry[]>();
    for (const e of entries) {
      if (!e.no) continue;
      const key = `${e.type.toLowerCase()}|${e.no.toLowerCase()}`;
      seen.set(key, [...(seen.get(key) ?? []), e]);
    }
    for (const group of seen.values()) {
      // Rows that repeat a number on one date are read as lines of one voucher.
      const distinct = new Set(group.map((e) => e.date));
      if (distinct.size > 1)
        add(
          "duplicate_voucher_number",
          group[0],
          `same_number_on_${distinct.size}_different_dates`,
          group.map((e) => e.row),
        );
    }
  });
  const datedAfterExport = run(() => {
    for (const e of entries)
      if (e.date > table.asOf)
        add("dated_after_export", e, "voucher_date_is_after_export_date");
  });
  if (duplicateVoucherNumbers.status === "ok")
    caveats.push("rows_sharing_a_number_and_date_read_as_one_voucher");

  const body = {
    asOf: table.asOf,
    rowsRead: entries.length,
    period: { from, to },
    checks: {
      roundFigureCash,
      backDated,
      duplicateVoucherNumbers,
      datedAfterExport,
    },
    unusual,
    caveats,
  };
  return {
    status: "ok",
    fingerprint: hash(`books:day_book:${from}:${to}`),
    revision: hash(JSON.stringify(body)),
    ...body,
  };
}

// ---------------------------------------------------------------------------
// Stock summary
// ---------------------------------------------------------------------------

export type StockSection = {
  status: "ok";
  asOf: string;
  fingerprint: string;
  revision: string;
  items: number;
  negative: {
    total: number;
    listed: number;
    items: {
      fingerprint: string;
      revision: string;
      row: number;
      item: string;
      quantity: string;
      unit: string | null;
    }[];
  };
  /** Blank or unreadable quantities. They are unknown, not zero. */
  quantityUnknown: number;
  caveats: string[];
};

function explainStock(
  table: BooksTable,
  config: BooksConfig,
): StockSection | Abstained {
  const p = prepare(table);
  if (!("ok" in p)) return p;
  const negative: StockSection["negative"]["items"] = [];
  let items = 0;
  let unknown = 0;
  let total = 0;
  for (let r = 0; r < table.rows.length; r += 1) {
    const name = p.cell(r, "item");
    if (!name || TOTAL_ROW.test(name)) continue;
    items += 1;
    const m =
      /^(\(-\)|-)?\s*\(?(-)?(\d[\d,]*(?:\.\d+)?)\)?\s*(-)?\s*([\p{L}.]{1,12})?$/u.exec(
        p.cell(r, "quantity"),
      );
    if (!m) {
      unknown += 1;
      continue;
    }
    const isNegative =
      Boolean(m[1] || m[2] || m[4]) || /^\(.*\)/.test(p.cell(r, "quantity"));
    if (!isNegative || !/[1-9]/.test(m[3])) continue;
    total += 1;
    if (negative.length >= config.maxFindingsPerCheck) continue;
    const item = {
      row: r + 1,
      item: clip(name),
      quantity: `-${m[3].replace(/,/g, "")}`,
      unit: m[5] ? clip(m[5], 12) : null,
    };
    negative.push({
      fingerprint: hash(`books:negative_stock:${partyKey(name)}`),
      revision: hash(JSON.stringify(item)),
      ...item,
    });
  }
  if (!items) return { status: "abstained", reasons: ["source_missing:rows"] };
  const caveats = ["quantities_as_written_in_file", "stock_value_not_reported"];
  if (unknown)
    caveats.push(`quantity_blank_or_unreadable_not_counted_as_zero:${unknown}`);
  const body = {
    asOf: table.asOf,
    items,
    negative: { total, listed: negative.length, items: negative },
    quantityUnknown: unknown,
    caveats,
  };
  return {
    status: "ok",
    fingerprint: hash(`books:stock_summary:${table.asOf}`),
    revision: hash(JSON.stringify(body)),
    ...body,
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export type BooksInput = {
  /** The latest exports: at most one table of each kind. */
  current: BooksTable[];
  /** Optional earlier exports of the same kinds, to say what changed. */
  previous?: BooksTable[];
  config?: Partial<BooksConfig>;
};
type Shown<T> = Omit<T, "balances">;
export type BooksExplanation = {
  agent: typeof BOOKS_EXPORT_EXPLAINER.id;
  status: "ok" | "abstained";
  stored: false;
  authorizedActions: [];
  fingerprint: string;
  revision: string;
  reasons: string[];
  caveats: string[];
  receivables: Shown<OutstandingSection> | Abstained | NotSupplied;
  payables: Shown<OutstandingSection> | Abstained | NotSupplied;
  changes: { receivables: ChangesSection; payables: ChangesSection };
  dayBook: DayBookSection | Abstained | NotSupplied;
  stock: StockSection | Abstained | NotSupplied;
};

const KINDS: BooksExportKind[] = [
  "outstanding_receivable",
  "outstanding_payable",
  "day_book",
  "stock_summary",
];

export function explainBooksExports(input: BooksInput): BooksExplanation {
  const none: NotSupplied = { status: "not_supplied" };
  const result: BooksExplanation = {
    agent: BOOKS_EXPORT_EXPLAINER.id,
    status: "abstained",
    stored: false,
    authorizedActions: [],
    fingerprint: hash("books:none"),
    revision: "",
    reasons: [],
    caveats: [
      "figures_as_found_in_file",
      "unverified",
      "profit_and_margin_not_reported:finance.profit_disabled",
    ],
    receivables: none,
    payables: none,
    changes: { receivables: none, payables: none },
    dayBook: none,
    stock: none,
  };
  const finish = () => {
    result.revision = hash(JSON.stringify({ ...result, revision: "" }));
    return result;
  };
  const config: BooksConfig = { ...DEFAULT_BOOKS_CONFIG };
  for (const [key, value] of Object.entries(input?.config ?? {})) {
    const good =
      key === "ageingBucketDays"
        ? Array.isArray(value) &&
          value.length > 0 &&
          value.every((v) => Number.isInteger(v) && v > 0) &&
          new Set(value).size === value.length
        : key in config && Number.isInteger(value) && (value as number) > 0;
    if (!good) {
      result.reasons.push(`config_invalid:${key}`);
      return finish();
    }
    Object.assign(config, { [key]: value });
  }
  const pick = (tables: BooksTable[] | undefined, set: string) => {
    const byKind = new Map<BooksExportKind, BooksTable>();
    for (const table of Array.isArray(tables) ? tables : []) {
      if (!KINDS.includes(table?.kind))
        result.reasons.push(`export_kind_unknown:${set}`);
      else if (byKind.has(table.kind))
        result.reasons.push(`duplicate_export_kind:${set}:${table.kind}`);
      else byKind.set(table.kind, table);
    }
    return byKind;
  };
  const current = pick(input?.current, "current");
  const previous = pick(input?.previous, "previous");
  if (result.reasons.length) return finish();
  if (!current.size) {
    result.reasons.push("source_missing");
    return finish();
  }
  const outstanding = (
    tables: Map<BooksExportKind, BooksTable>,
    kind: BooksExportKind,
  ) =>
    tables.has(kind) ? explainOutstanding(tables.get(kind)!, config) : none;
  const shown = (
    section: OutstandingSection | Abstained | NotSupplied,
  ): Shown<OutstandingSection> | Abstained | NotSupplied => {
    if (section.status !== "ok") return section;
    const rest: Partial<OutstandingSection> = { ...section };
    delete rest.balances;
    return rest as Shown<OutstandingSection>;
  };
  const receivables = outstanding(current, "outstanding_receivable");
  const payables = outstanding(current, "outstanding_payable");
  result.receivables = shown(receivables);
  result.payables = shown(payables);
  result.changes = {
    receivables: explainChanges(
      receivables,
      outstanding(previous, "outstanding_receivable"),
      config,
    ),
    payables: explainChanges(
      payables,
      outstanding(previous, "outstanding_payable"),
      config,
    ),
  };
  if (current.has("day_book"))
    result.dayBook = explainDayBook(current.get("day_book")!, config);
  if (current.has("stock_summary"))
    result.stock = explainStock(current.get("stock_summary")!, config);
  const sections = [
    result.receivables,
    result.payables,
    result.dayBook,
    result.stock,
  ];
  result.status = sections.some((s) => s.status === "ok") ? "ok" : "abstained";
  if (result.status === "abstained")
    result.reasons.push("every_supplied_export_abstained");
  result.fingerprint = hash(
    JSON.stringify(
      ["books", ...[...current.values()].map((t) => [t.kind, t.asOf])].sort(),
    ),
  );
  return finish();
}
