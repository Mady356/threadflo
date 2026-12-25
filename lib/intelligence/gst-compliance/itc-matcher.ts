/**
 * GST input-credit (ITC) matcher. Read/propose only.
 *
 * Works from two files a shop already has: the GSTR-2B and the purchase
 * register. It reports what matches and what does not. It never says a credit
 * is allowed or blocked in law (blocked credits and section 17(5) are for the
 * accountant), never sends a message, and never calls the GST portal.
 *
 * Matching:
 *   1. supplier GSTIN + normalised document number (case, separators and
 *      leading zeros ignored);
 *   2. the same with the financial-year part of the number removed, only when
 *      one document remains on each side and both dates fall in one FY;
 *   3. supplier GSTIN + amount + date window gives CANDIDATES only. A candidate
 *      is never counted as matched.
 *
 * All money is integer paise. Dates are ISO strings.
 */
import { gstinIssue, stableHash } from "./gstin";
import {
  parseGstr2b,
  parsePurchaseRegister,
  parsePeriod,
  type ItcDocKind,
  type ItcRow,
  type ParsedItcFile,
  type UnreadableRow,
} from "./itc-inputs";

export const ITC_REVIEW_LABEL =
  "FOR ACCOUNTANT REVIEW - MATCHING ONLY, NOT A VIEW ON WHETHER CREDIT CAN BE CLAIMED";

export type ItcMatcherConfig = {
  /** A value or tax difference above this, per field, is a mismatch. */
  amountTolerancePaise: number;
  /** Candidate search: document totals within this of each other. */
  candidateAmountTolerancePaise: number;
  /** Candidate search: dates within this many days of each other. */
  candidateDateWindowDays: number;
};

/** This agent's choices, not calibrated on real data. */
export const ITC_MATCHER_DEFAULTS: ItcMatcherConfig = {
  amountTolerancePaise: 100,
  candidateAmountTolerancePaise: 100,
  candidateDateWindowDays: 7,
};

export type ItcMatcherInput = {
  /** Portal JSON (text or parsed), `{recipientGstin, period, rows}`, or a parsed file. */
  gstr2b: unknown;
  /** CSV text, rows, `{period, rows}`, or a parsed file. */
  purchases: unknown;
  /** "YYYY-MM" the purchase register covers, when the file does not say. */
  purchasesPeriod?: string;
  /** The shop's own GSTIN, if known. Optional: the GSTR-2B carries it. */
  recipientGstin?: string;
  config?: Partial<ItcMatcherConfig>;
};

export type ItcCaveatCode =
  | "file_unreadable"
  | "period_mismatch"
  | "period_unclear"
  | "gstin_missing"
  | "source_conflict"
  | "source_missing"
  | "rows_unreadable"
  | "sections_not_read"
  | "notes_not_valued"
  | "reverse_charge_rows"
  | "portal_flag_itc_not_available"
  | "dates_outside_period"
  | "unverified";

export type ItcCaveat = { code: ItcCaveatCode; detail: string };

export type ItcDocRef = {
  ref: string;
  supplierGstin: string;
  docNumber: string;
  docKind: ItcDocKind;
  noteType?: "credit" | "debit";
  date: string;
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
  /** IGST + CGST + SGST + cess. */
  taxPaise: number;
};

export type ItcCandidate = {
  ref: string;
  reason: "same_gstin_amount_and_date_window" | "same_number_other_gstin";
};

export type ItcUnmatched = ItcDocRef & {
  /** Tax on a books invoice missing from the GSTR-2B. null for notes. */
  itcAtRiskPaise: number | null;
  /** Possible counterparts for a person to check. Never a match. */
  candidates: ItcCandidate[];
  fingerprint: string;
};

export type ItcAmountField =
  "taxablePaise" | "igstPaise" | "cgstPaise" | "sgstPaise" | "cessPaise";

export type ItcPair = {
  books: ItcDocRef;
  gstr2b: ItcDocRef;
  matchedBy: "document_number" | "document_number_without_financial_year";
  dateDiffers: boolean;
  fingerprint: string;
};

export type ItcMismatch = ItcPair & {
  differences: {
    field: ItcAmountField;
    booksPaise: number;
    gstr2bPaise: number;
    differencePaise: number;
  }[];
};

export type ItcDuplicate = {
  supplierGstin: string;
  docKind: ItcDocKind;
  normalisedNumber: string;
  books: ItcDocRef[];
  gstr2b: ItcDocRef[];
  fingerprint: string;
};

export type ItcFollowUp = {
  rank: number;
  supplierGstin: string;
  /** Cleaned label from the file. Data only. */
  supplierLabel: string;
  itcAtRiskPaise: number;
  missingFrom2b: string[];
  mismatched: string[];
  /** Staff-facing draft. Staff edit and send it themselves. Null when the GSTIN must be fixed first. */
  draftMessage: string | null;
  note: string | null;
  fingerprint: string;
};

export type ItcMatchResult = {
  agent: "gst-compliance.itc-matcher";
  version: 1;
  label: typeof ITC_REVIEW_LABEL;
  status: "ready_for_accountant_review" | "abstained";
  abstained: ItcCaveat[];
  period: string | null;
  recipientGstin: string | null;
  config: ItcMatcherConfig;
  totals: {
    booksDocuments: number;
    gstr2bDocuments: number;
    matched: number;
    mismatched: number;
    inBooksNotIn2b: number;
    in2bNotInBooks: number;
    duplicateGroups: number;
    booksInvoiceTaxPaise: number;
    gstr2bInvoiceTaxPaise: number;
    matchedInvoiceTaxPaise: number;
    itcAtRiskPaise: number;
  };
  matched: ItcPair[];
  mismatches: ItcMismatch[];
  inBooksNotIn2b: ItcUnmatched[];
  in2bNotInBooks: ItcUnmatched[];
  duplicates: ItcDuplicate[];
  invalidGstins: {
    side: "books" | "gstr2b";
    supplierGstin: string;
    issue: string;
    refs: string[];
  }[];
  /** Books rows that cannot be matched at all (no GSTIN or no number). */
  unmatchable: { ref: string; reason: string }[];
  unreadableRows: (UnreadableRow & { side: "books" | "gstr2b" })[];
  followUps: ItcFollowUp[];
  caveats: ItcCaveat[];
  /** Same input gives the same revision. */
  revision: string;
  authorizedActions: [];
};

// ------------------------------------------------------------ normalising

const stripZeros = (s: string) =>
  s.replace(/\d+/g, (d) => d.replace(/^0+(?=\d)/, ""));

/** Upper case, no separators, no leading zeros in any digit run. */
export function normaliseDocNumber(value: string): string {
  return stripZeros(value.toUpperCase()).replace(/[^A-Z0-9]/g, "");
}

const FY_PAIR = /(?<![0-9])(?:20)?(\d{2})\s*[-/]\s*(?:20)?(\d{2})(?![0-9])/g;
const FY_JOINED = /FY\s*(\d{2})(\d{2})(?![0-9])/g;

/**
 * Removes a financial-year part such as 26-27, 2026-27, 2026/2027, FY26-27 or
 * FY2627. Only consecutive years count. Returns the remaining number and the
 * year found ("26-27"), or null when there is none.
 */
export function splitFinancialYear(value: string): {
  number: string;
  financialYear: string | null;
} {
  const found: string[] = [];
  // Scanned by hand so a rejected pair (19/26) does not hide the next (26-27).
  const strip = (text: string, pattern: RegExp) => {
    const re = new RegExp(pattern.source, "g");
    let out = "";
    let from = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if ((+m[1] + 1) % 100 !== +m[2]) {
        re.lastIndex = m.index + 1;
        continue;
      }
      found.push(`${m[1]}-${m[2]}`);
      out += `${text.slice(from, m.index)} `;
      from = m.index + m[0].length;
    }
    return out + text.slice(from);
  };
  const rest = strip(strip(value.toUpperCase(), FY_JOINED), FY_PAIR).replace(
    /\bFY\b/g,
    " ",
  );
  return found.length
    ? { number: normaliseDocNumber(rest), financialYear: found[0] }
    : { number: normaliseDocNumber(value), financialYear: null };
}

/** April–March financial year start for an ISO date. */
const fyStart = (date: string) =>
  +date.slice(0, 4) - (+date.slice(5, 7) < 4 ? 1 : 0);

const days = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

const taxOf = (r: ItcRow) =>
  r.igstPaise + r.cgstPaise + r.sgstPaise + r.cessPaise;

const docRef = (r: ItcRow): ItcDocRef => ({
  ref: r.ref,
  supplierGstin: r.supplierGstin,
  docNumber: r.docNumber,
  docKind: r.docKind,
  ...(r.noteType ? { noteType: r.noteType } : {}),
  date: r.date,
  taxablePaise: r.taxablePaise,
  igstPaise: r.igstPaise,
  cgstPaise: r.cgstPaise,
  sgstPaise: r.sgstPaise,
  cessPaise: r.cessPaise,
  taxPaise: taxOf(r),
});

const rupees = (paise: number) => {
  const abs = Math.abs(paise);
  return `${paise < 0 ? "-" : ""}₹${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

const isParsed = (v: unknown): v is ParsedItcFile =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as { ok?: unknown }).ok === "boolean";

// ------------------------------------------------------------------ engine

const FIELDS: ItcAmountField[] = [
  "taxablePaise",
  "igstPaise",
  "cgstPaise",
  "sgstPaise",
  "cessPaise",
];

function emptyResult(
  config: ItcMatcherConfig,
  abstained: ItcCaveat[],
  period: string | null,
  recipientGstin: string | null,
): ItcMatchResult {
  return {
    agent: "gst-compliance.itc-matcher",
    version: 1,
    label: ITC_REVIEW_LABEL,
    status: "abstained",
    abstained,
    period,
    recipientGstin,
    config,
    totals: {
      booksDocuments: 0,
      gstr2bDocuments: 0,
      matched: 0,
      mismatched: 0,
      inBooksNotIn2b: 0,
      in2bNotInBooks: 0,
      duplicateGroups: 0,
      booksInvoiceTaxPaise: 0,
      gstr2bInvoiceTaxPaise: 0,
      matchedInvoiceTaxPaise: 0,
      itcAtRiskPaise: 0,
    },
    matched: [],
    mismatches: [],
    inBooksNotIn2b: [],
    in2bNotInBooks: [],
    duplicates: [],
    invalidGstins: [],
    unmatchable: [],
    unreadableRows: [],
    followUps: [],
    caveats: [],
    revision: stableHash({ abstained, period, recipientGstin }),
    authorizedActions: [],
  };
}

/** The single month all rows fall in, or null. */
function monthOf(rows: ItcRow[]): string | null {
  const months = new Set(rows.map((r) => r.date.slice(0, 7)));
  return months.size === 1 ? [...months][0] : null;
}

function draftMessage(
  gstin: string,
  period: string,
  recipient: string,
  missing: ItcUnmatched[],
  mismatched: ItcMismatch[],
): string {
  const line = (d: ItcDocRef) =>
    `- ${d.docKind === "note" ? "Note" : "Invoice"} ${d.docNumber} dated ${d.date}: taxable ${rupees(d.taxablePaise)}, GST ${rupees(d.taxPaise)}`;
  const parts = [
    "Namaste [Staff to confirm: supplier contact name],",
    "",
    `We are checking our purchase records for ${period} against our GSTR-2B. This is about your GSTIN ${gstin}.`,
  ];
  if (missing.length)
    parts.push(
      "",
      "These bills are in our books but do not show in our GSTR-2B:",
      ...missing.map(line),
      "",
      `Could you check whether they were reported in your GSTR-1 against our GSTIN ${recipient}, and tell us the return period? [Staff to confirm: our GSTIN is correct]`,
    );
  if (mismatched.length)
    parts.push(
      "",
      "For these bills the figures in our GSTR-2B differ from the bill we hold (our figures shown):",
      ...mismatched.map((m) => line(m.books)),
      "",
      "Could you check the figures you reported?",
    );
  parts.push(
    "",
    "[Staff to confirm: check each bill above against the original before sending]",
    "",
    "Thank you,",
    "[Staff to confirm: your name and shop name]",
  );
  return parts.join("\n");
}

export function matchItc(input: ItcMatcherInput): ItcMatchResult {
  const config: ItcMatcherConfig = { ...ITC_MATCHER_DEFAULTS };
  for (const key of Object.keys(config) as (keyof ItcMatcherConfig)[]) {
    const v = input.config?.[key];
    if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0)
      config[key] = v;
  }

  const twoB = isParsed(input.gstr2b)
    ? input.gstr2b
    : parseGstr2b(input.gstr2b);
  const books = isParsed(input.purchases)
    ? input.purchases
    : parsePurchaseRegister(input.purchases);

  // ---- abstentions: an unreadable file, a missing GSTIN, a period mismatch.
  const abstained: ItcCaveat[] = [];
  if (!twoB.ok)
    abstained.push({
      code: "file_unreadable",
      detail: `GSTR-2B could not be read (${twoB.reason}).`,
    });
  if (!books.ok)
    abstained.push({
      code: "file_unreadable",
      detail: `Purchase register could not be read (${books.reason}).`,
    });
  if (!twoB.ok || !books.ok) return emptyResult(config, abstained, null, null);

  const stated = (input.recipientGstin ?? "").replace(/\s+/g, "").toUpperCase();
  const recipient = twoB.recipientGstin || stated || null;
  if (!recipient)
    abstained.push({
      code: "gstin_missing",
      detail:
        "The GSTR-2B does not say whose statement it is and no GSTIN was given.",
    });
  else if (gstinIssue(recipient))
    abstained.push({
      code: "gstin_missing",
      detail: `The statement's own GSTIN is not valid (${gstinIssue(recipient)}).`,
    });
  else if (stated && twoB.recipientGstin && stated !== twoB.recipientGstin)
    abstained.push({
      code: "source_conflict",
      detail: "The GSTR-2B belongs to a different GSTIN from the one given.",
    });

  const period2b = twoB.period;
  const givenBooksPeriod =
    input.purchasesPeriod === undefined
      ? books.period
      : parsePeriod(input.purchasesPeriod);
  const periodBooks = givenBooksPeriod ?? monthOf(books.rows);
  if (!period2b)
    abstained.push({
      code: "period_unclear",
      detail: "The GSTR-2B does not state its return period.",
    });
  else if (!periodBooks)
    abstained.push({
      code: "period_unclear",
      detail:
        "The purchase register's period was not given and its rows span more than one month, or it has no readable rows.",
    });
  else if (period2b !== periodBooks)
    abstained.push({
      code: "period_mismatch",
      detail: `GSTR-2B is for ${period2b}; the purchase register is for ${periodBooks}.`,
    });
  if (abstained.length || !recipient || !period2b)
    return emptyResult(config, abstained, period2b, recipient);

  // ---- pools
  const caveats: ItcCaveat[] = [];
  const unmatchable: ItcMatchResult["unmatchable"] = [];
  const strictKey = (r: ItcRow) =>
    `${r.supplierGstin}|${r.docKind}|${normaliseDocNumber(r.docNumber)}`;
  const usable = (rows: ItcRow[], side: "books" | "gstr2b") =>
    rows.filter((r) => {
      const reason = !r.supplierGstin
        ? "gstin_missing"
        : !normaliseDocNumber(r.docNumber)
          ? "document_number_missing"
          : null;
      if (reason) unmatchable.push({ ref: `${side}/${r.ref}`, reason });
      return !reason;
    });
  const group = (rows: ItcRow[]) => {
    const map = new Map<string, ItcRow[]>();
    for (const r of rows)
      map.set(strictKey(r), [...(map.get(strictKey(r)) ?? []), r]);
    return map;
  };
  const booksByKey = group(usable(books.rows, "books"));
  const twoBByKey = group(usable(twoB.rows, "gstr2b"));

  // ---- duplicates: reported, never matched.
  const duplicates: ItcDuplicate[] = [];
  for (const key of [
    ...new Set([...booksByKey.keys(), ...twoBByKey.keys()]),
  ].sort()) {
    const b = booksByKey.get(key) ?? [];
    const t = twoBByKey.get(key) ?? [];
    if (b.length < 2 && t.length < 2) continue;
    const [supplierGstin, docKind, normalisedNumber] = key.split("|");
    duplicates.push({
      supplierGstin,
      docKind: docKind as ItcDocKind,
      normalisedNumber,
      books: b.map(docRef),
      gstr2b: t.map(docRef),
      fingerprint: stableHash({
        code: "duplicate",
        key,
        books: b.map(docRef),
        gstr2b: t.map(docRef),
      }),
    });
    booksByKey.delete(key);
    twoBByKey.delete(key);
  }

  // ---- 1. GSTIN + normalised number
  const pairs: Omit<ItcPair, "fingerprint" | "dateDiffers">[] = [];
  for (const [key, [b]] of [...booksByKey]) {
    const t = twoBByKey.get(key)?.[0];
    if (!t) continue;
    pairs.push({
      books: docRef(b),
      gstr2b: docRef(t),
      matchedBy: "document_number",
    });
    booksByKey.delete(key);
    twoBByKey.delete(key);
  }

  // ---- 2. the same without the financial-year part; one-to-one, same FY only.
  const looseKey = (r: ItcRow) => {
    const split = splitFinancialYear(r.docNumber);
    // The year in the number must be the document date's own financial year;
    // otherwise it is treated as part of the number.
    const own = `${String(fyStart(r.date) % 100).padStart(2, "0")}-${String((fyStart(r.date) + 1) % 100).padStart(2, "0")}`;
    const { number, financialYear } =
      split.financialYear === own
        ? split
        : { number: normaliseDocNumber(r.docNumber), financialYear: null };
    return number
      ? { key: `${r.supplierGstin}|${r.docKind}|${number}`, financialYear }
      : null;
  };
  const loose = (pool: Map<string, ItcRow[]>) => {
    const map = new Map<string, ItcRow[]>();
    for (const [r] of pool.values()) {
      const k = looseKey(r);
      if (k) map.set(k.key, [...(map.get(k.key) ?? []), r]);
    }
    return map;
  };
  const looseTwoB = loose(twoBByKey);
  for (const [key, list] of loose(booksByKey)) {
    const others = looseTwoB.get(key) ?? [];
    if (list.length !== 1 || others.length !== 1) continue;
    const [b] = list;
    const [t] = others;
    const fyB = looseKey(b)?.financialYear;
    const fyT = looseKey(t)?.financialYear;
    // A year on neither side means the plain numbers already differed.
    if (!fyB && !fyT) continue;
    if (fyB && fyT && fyB !== fyT) continue;
    if (fyStart(b.date) !== fyStart(t.date)) continue;
    pairs.push({
      books: docRef(b),
      gstr2b: docRef(t),
      matchedBy: "document_number_without_financial_year",
    });
    booksByKey.delete(strictKey(b));
    twoBByKey.delete(strictKey(t));
  }

  // ---- value and tax comparison on the pairs
  const matched: ItcPair[] = [];
  const mismatches: ItcMismatch[] = [];
  for (const pair of pairs) {
    const note = pair.books.docKind === "note";
    const differences = FIELDS.flatMap((field) => {
      // Notes are compared by size: the two sides may sign them differently.
      const booksPaise = note ? Math.abs(pair.books[field]) : pair.books[field];
      const gstr2bPaise = note
        ? Math.abs(pair.gstr2b[field])
        : pair.gstr2b[field];
      const differencePaise = booksPaise - gstr2bPaise;
      return Math.abs(differencePaise) > config.amountTolerancePaise
        ? [{ field, booksPaise, gstr2bPaise, differencePaise }]
        : [];
    });
    const base = {
      ...pair,
      dateDiffers: pair.books.date !== pair.gstr2b.date,
    };
    if (differences.length)
      mismatches.push({
        ...base,
        differences,
        fingerprint: stableHash({ code: "mismatch", pair, differences }),
      });
    else
      matched.push({
        ...base,
        fingerprint: stableHash({ code: "matched", pair }),
      });
  }

  // ---- 3. candidates only
  const leftBooks = [...booksByKey.values()].map(([r]) => r);
  const leftTwoB = [...twoBByKey.values()].map(([r]) => r);
  const total = (r: ItcRow) => Math.abs(r.taxablePaise + taxOf(r));
  const candidatesFor = (
    row: ItcRow,
    others: ItcRow[],
    side: "books" | "gstr2b",
  ): ItcCandidate[] =>
    others.flatMap((o): ItcCandidate[] => {
      if (o.docKind !== row.docKind) return [];
      const closeAmount =
        Math.abs(total(o) - total(row)) <= config.candidateAmountTolerancePaise;
      if (
        o.supplierGstin === row.supplierGstin &&
        closeAmount &&
        Math.abs(days(o.date) - days(row.date)) <=
          config.candidateDateWindowDays
      )
        return [
          {
            ref: `${side}/${o.ref}`,
            reason: "same_gstin_amount_and_date_window",
          },
        ];
      if (
        o.supplierGstin !== row.supplierGstin &&
        closeAmount &&
        normaliseDocNumber(o.docNumber) === normaliseDocNumber(row.docNumber)
      )
        return [{ ref: `${side}/${o.ref}`, reason: "same_number_other_gstin" }];
      return [];
    });
  const unmatched = (
    rows: ItcRow[],
    others: ItcRow[],
    code: "in_books_not_in_2b" | "in_2b_not_in_books",
  ): ItcUnmatched[] =>
    rows
      .map((r) => {
        const d = docRef(r);
        const itcAtRiskPaise =
          code === "in_books_not_in_2b" && r.docKind === "invoice"
            ? d.taxPaise
            : null;
        return {
          ...d,
          itcAtRiskPaise,
          candidates: candidatesFor(
            r,
            others,
            code === "in_books_not_in_2b" ? "gstr2b" : "books",
          ),
          fingerprint: stableHash({ code, d }),
        };
      })
      .sort(
        (a, b) =>
          a.supplierGstin.localeCompare(b.supplierGstin) ||
          a.date.localeCompare(b.date) ||
          a.ref.localeCompare(b.ref),
      );
  const inBooksNotIn2b = unmatched(leftBooks, leftTwoB, "in_books_not_in_2b");
  const in2bNotInBooks = unmatched(leftTwoB, leftBooks, "in_2b_not_in_books");

  // ---- invalid GSTINs (existing check: format, state, checksum)
  const invalid = new Map<string, ItcMatchResult["invalidGstins"][number]>();
  const checkGstins = (rows: ItcRow[], side: "books" | "gstr2b") => {
    for (const r of rows) {
      const issue = r.supplierGstin ? gstinIssue(r.supplierGstin) : null;
      if (!issue) continue;
      const key = `${side}|${r.supplierGstin}`;
      const entry = invalid.get(key) ?? {
        side,
        supplierGstin: r.supplierGstin,
        issue,
        refs: [],
      };
      entry.refs.push(r.ref);
      invalid.set(key, entry);
    }
  };
  checkGstins(books.rows, "books");
  checkGstins(twoB.rows, "gstr2b");
  const invalidGstins = [...invalid.values()].sort((a, b) =>
    `${a.side}${a.supplierGstin}`.localeCompare(`${b.side}${b.supplierGstin}`),
  );
  const invalidInBooks = new Set(
    invalidGstins.filter((g) => g.side === "books").map((g) => g.supplierGstin),
  );

  // ---- per-supplier follow-up, ranked by ITC at risk
  const labels = new Map<string, string>();
  for (const r of [...twoB.rows, ...books.rows])
    if (r.supplierLabel && !labels.has(r.supplierGstin))
      labels.set(r.supplierGstin, r.supplierLabel);
  const suppliers = new Set([
    ...inBooksNotIn2b.map((d) => d.supplierGstin),
    ...mismatches.map((m) => m.books.supplierGstin),
  ]);
  const followUps: ItcFollowUp[] = [...suppliers]
    .map((supplierGstin) => {
      const missing = inBooksNotIn2b.filter(
        (d) => d.supplierGstin === supplierGstin,
      );
      const wrong = mismatches.filter(
        (m) => m.books.supplierGstin === supplierGstin,
      );
      const itcAtRiskPaise = missing.reduce(
        (sum, d) => sum + (d.itcAtRiskPaise ?? 0),
        0,
      );
      const bad = invalidInBooks.has(supplierGstin);
      return {
        rank: 0,
        supplierGstin,
        supplierLabel: labels.get(supplierGstin) ?? "",
        itcAtRiskPaise,
        missingFrom2b: missing.map((d) => d.ref),
        mismatched: wrong.map((m) => m.books.ref),
        draftMessage: bad
          ? null
          : draftMessage(supplierGstin, period2b, recipient, missing, wrong),
        note: bad
          ? "The supplier GSTIN in the books is not valid. Correct it from the original bill and run the match again before contacting the supplier."
          : null,
        fingerprint: stableHash({
          code: "follow_up",
          supplierGstin,
          missing: missing.map((d) => d.fingerprint),
          wrong: wrong.map((m) => m.fingerprint),
        }),
      };
    })
    .sort(
      (a, b) =>
        b.itcAtRiskPaise - a.itcAtRiskPaise ||
        a.supplierGstin.localeCompare(b.supplierGstin),
    )
    .map((f, i) => ({ ...f, rank: i + 1 }));

  // ---- caveats
  const unreadableRows = [
    ...books.unreadable.map((u) => ({ ...u, side: "books" as const })),
    ...twoB.unreadable.map((u) => ({ ...u, side: "gstr2b" as const })),
  ];
  if (unreadableRows.length)
    caveats.push({
      code: "rows_unreadable",
      detail: `${unreadableRows.length} row(s) could not be read and were left out. They are not treated as zero.`,
    });
  for (const note of twoB.notes) {
    if (note.startsWith("sections_not_read:"))
      caveats.push({
        code: "sections_not_read",
        detail: `GSTR-2B sections not read by this agent: ${note.slice(18)}.`,
      });
    if (note === "no_document_section")
      caveats.push({
        code: "source_missing",
        detail: "The GSTR-2B has no document section.",
      });
  }
  const all = [...books.rows, ...twoB.rows];
  if (all.some((r) => r.docKind === "note"))
    caveats.push({
      code: "notes_not_valued",
      detail:
        "Credit and debit notes are matched by number and size only. They are not added to or taken off the ITC-at-risk figure.",
    });
  const count = (test: (r: ItcRow) => boolean) => twoB.rows.filter(test).length;
  const reverse = count((r) => r.portal?.reverseCharge === true);
  if (reverse)
    caveats.push({
      code: "reverse_charge_rows",
      detail: `${reverse} GSTR-2B document(s) are marked reverse charge. For the accountant.`,
    });
  const flagged = count(
    (r) => (r.portal?.itcAvailableFlag ?? "").toUpperCase() === "N",
  );
  if (flagged)
    caveats.push({
      code: "portal_flag_itc_not_available",
      detail: `The portal's own flag is "N" on ${flagged} document(s). Shown as the portal states it; this agent gives no view. For the accountant.`,
    });
  const outside = books.rows.filter(
    (r) => r.date.slice(0, 7) !== period2b,
  ).length;
  if (outside)
    caveats.push({
      code: "dates_outside_period",
      detail: `${outside} purchase row(s) are dated outside ${period2b}. A bill can appear in a later GSTR-2B than its date.`,
    });
  caveats.push({
    code: "unverified",
    detail:
      "A bill missing from this GSTR-2B may appear in a later one. This agent does not look at other periods, the supplier's filing status, or any rule on whether credit can be claimed.",
  });

  /** Invoices only: notes are not valued (see `notes_not_valued`). */
  const sum = (rows: ItcDocRef[]) =>
    rows.reduce((s, r) => s + (r.docKind === "invoice" ? r.taxPaise : 0), 0);
  const body = {
    period: period2b,
    recipientGstin: recipient,
    config,
    totals: {
      booksDocuments: books.rows.length,
      gstr2bDocuments: twoB.rows.length,
      matched: matched.length,
      mismatched: mismatches.length,
      inBooksNotIn2b: inBooksNotIn2b.length,
      in2bNotInBooks: in2bNotInBooks.length,
      duplicateGroups: duplicates.length,
      booksInvoiceTaxPaise: sum(books.rows.map(docRef)),
      gstr2bInvoiceTaxPaise: sum(twoB.rows.map(docRef)),
      matchedInvoiceTaxPaise: sum(matched.map((m) => m.books)),
      itcAtRiskPaise: inBooksNotIn2b.reduce(
        (s, d) => s + (d.itcAtRiskPaise ?? 0),
        0,
      ),
    },
    matched,
    mismatches,
    inBooksNotIn2b,
    in2bNotInBooks,
    duplicates,
    invalidGstins,
    unmatchable,
    unreadableRows,
    followUps,
    caveats,
  };
  return {
    agent: "gst-compliance.itc-matcher",
    version: 1,
    label: ITC_REVIEW_LABEL,
    status: "ready_for_accountant_review",
    abstained: [],
    ...body,
    revision: stableHash(body),
    authorizedActions: [],
  };
}
