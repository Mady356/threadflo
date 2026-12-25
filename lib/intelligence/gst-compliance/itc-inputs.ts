/**
 * ITC matcher inputs: tolerant readers for the two files a shop already has.
 *
 *   - GSTR-2B: the portal's JSON download, or a simple normalised row shape.
 *   - Purchase register: normalised rows in paise (e.g. a Threadflo purchases
 *     projection), or a CSV / Tally-export table in rupees.
 *
 * Readers only parse. They never fetch, never guess a missing amount, and never
 * read text as instructions. Names and document numbers are untrusted labels:
 * they are cleaned and length-capped, and nothing branches on their wording.
 *
 * Portal JSON fields read (everything else is ignored):
 *   data.gstin, data.rtnprd (MMYYYY), data.gendt
 *   data.docdata.b2b[]  -> ctin, trdnm, supfildt, supprd
 *     .inv[]            -> inum, dt (DD-MM-YYYY), rev, itcavl,
 *                          txval/igst/cgst/sgst/cess, or the sums of items[]
 *   data.docdata.cdnr[] -> ctin, trdnm, supfildt, supprd
 *     .nt[]             -> ntnum, typ (C/D), dt, rev, itcavl, amounts as above
 * A file without the `data` wrapper is accepted. Sections b2ba, cdnra, isd,
 * isda, impg and impgsez are NOT read; their presence is reported as a note.
 */

export type ItcDocKind = "invoice" | "note";

export type ItcRow = {
  /** Position in its own file, or the caller's record id. */
  ref: string;
  /** Upper-cased and trimmed. "" when the file has none. */
  supplierGstin: string;
  /** Cleaned label from the file. Data only. */
  supplierLabel: string;
  /** Cleaned document number as written in the file. */
  docNumber: string;
  docKind: ItcDocKind;
  /** For notes: the direction as the file states it. Never used for sign. */
  noteType?: "credit" | "debit";
  /** ISO date. */
  date: string;
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
  /** GSTR-2B only: portal fields carried as written, never interpreted. */
  portal?: {
    itcAvailableFlag?: string;
    reverseCharge?: boolean;
    supplierFiledOn?: string;
    supplierPeriod?: string;
  };
};

export type UnreadableRow = { ref: string; reason: string };

export type ParsedItcFile =
  | {
      ok: true;
      /** "YYYY-MM", or null when the file does not state one. */
      period: string | null;
      /** GSTR-2B only: the GSTIN the statement belongs to. */
      recipientGstin: string | null;
      rows: ItcRow[];
      unreadable: UnreadableRow[];
      notes: string[];
    }
  | { ok: false; reason: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : "";

/** Collapses control characters and whitespace, then caps the length. */
export function cleanLabel(value: unknown, max = 60): string {
  return str(value)
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Document numbers keep only letters, digits and common separators. */
export function cleanDocNumber(value: unknown): string {
  return cleanLabel(value, 200)
    .replace(/[^A-Za-z0-9/\-_. ]/g, "")
    .trim()
    .slice(0, 24);
}

const cleanGstin = (v: unknown) =>
  str(v).replace(/\s+/g, "").toUpperCase().slice(0, 20);

/**
 * Rupees (number or text such as "1,23,456.50") to integer paise, without
 * float multiplication. Blank, non-numeric, or more than two decimals -> null.
 */
export function rupeesToPaise(value: unknown): number | null {
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    text = String(value);
  } else if (typeof value === "string") {
    text = value.replace(/[,\s₹]/g, "");
  } else return null;
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(text);
  if (!m) return null;
  const frac = (m[3] ?? "").replace(/0+$/, "");
  if (frac.length > 2) return null;
  const paise = Number(m[2]) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise)) return null;
  return m[1] && paise !== 0 ? -paise : paise;
}

const paiseValue = (v: unknown): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) ? v : null;

const MONTHS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

function isoDate(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (
    y < 2000 ||
    y > 2100 ||
    t.getUTCFullYear() !== y ||
    t.getUTCMonth() !== m - 1 ||
    t.getUTCDate() !== d
  )
    return null;
  return t.toISOString().slice(0, 10);
}

/**
 * ISO (YYYY-MM-DD), day-first DD-MM-YYYY / DD/MM/YYYY, or D-Mon-YY(YY).
 * Slash and dash dates are read day-first, the Indian convention.
 */
export function parseDate(value: unknown): string | null {
  const text = str(value).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(text);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (m) return isoDate(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{2}|\d{4})$/.exec(text);
  if (m) {
    const month = MONTHS.indexOf(m[2].toUpperCase()) + 1;
    if (!month) return null;
    return isoDate(m[3].length === 2 ? 2000 + +m[3] : +m[3], month, +m[1]);
  }
  return null;
}

/** "YYYY-MM", or the portal's "MMYYYY". */
export function parsePeriod(value: unknown): string | null {
  const text = str(value).trim();
  const iso = /^(\d{4})-(\d{2})$/.exec(text);
  const portal = /^(\d{2})(\d{4})$/.exec(text);
  const year = iso ? iso[1] : portal ? portal[2] : "";
  const month = iso ? iso[2] : portal ? portal[1] : "";
  if (!year || +month < 1 || +month > 12 || +year < 2000 || +year > 2100)
    return null;
  return `${year}-${month}`;
}

type Amounts = Pick<
  ItcRow,
  "taxablePaise" | "igstPaise" | "cgstPaise" | "sgstPaise" | "cessPaise"
>;

/**
 * Taxable value must be present. A blank tax component counts as 0 only when
 * at least one of IGST/CGST/SGST is present; all three blank is unreadable.
 */
function amounts(
  read: (
    field: "taxable" | "igst" | "cgst" | "sgst" | "cess",
  ) => number | null | undefined,
): Amounts | string {
  const taxable = read("taxable");
  if (taxable == null) return "taxable_value_unreadable";
  const tax = (["igst", "cgst", "sgst"] as const).map((f) => read(f));
  if (tax.some((t) => t === null)) return "tax_amount_unreadable";
  if (tax.every((t) => t === undefined)) return "tax_amounts_missing";
  const cess = read("cess");
  if (cess === null) return "tax_amount_unreadable";
  return {
    taxablePaise: taxable,
    igstPaise: tax[0] ?? 0,
    cgstPaise: tax[1] ?? 0,
    sgstPaise: tax[2] ?? 0,
    cessPaise: cess ?? 0,
  };
}

/** undefined = absent/blank, null = present but unreadable. */
const optional = (
  raw: unknown,
  convert: (v: unknown) => number | null,
): number | null | undefined =>
  raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())
    ? undefined
    : convert(raw);

function noteType(value: unknown): "credit" | "debit" | undefined {
  const t = str(value).trim().toUpperCase();
  if (t === "C" || t.startsWith("CREDIT")) return "credit";
  if (t === "D" || t.startsWith("DEBIT")) return "debit";
  return undefined;
}

// ---------------------------------------------------------------- GSTR-2B

function portalAmounts(doc: Obj): Amounts | string {
  const items = Array.isArray(doc.items) ? doc.items.filter(isObj) : [];
  const own = doc.txval !== undefined;
  if (!own && !items.length) return "taxable_value_unreadable";
  return amounts((field) => {
    const key = field === "taxable" ? "txval" : field;
    if (own) return optional(doc[key], rupeesToPaise);
    let sum: number | undefined;
    for (const item of items) {
      const v = optional(item[key], rupeesToPaise);
      if (v === null) return null;
      if (v !== undefined) sum = (sum ?? 0) + v;
    }
    return sum;
  });
}

function portalSection(
  docdata: Obj,
  section: "b2b" | "cdnr",
  out: { rows: ItcRow[]; unreadable: UnreadableRow[] },
) {
  const suppliers = Array.isArray(docdata[section]) ? docdata[section] : [];
  suppliers.forEach((supplier: unknown, i: number) => {
    if (!isObj(supplier)) {
      out.unreadable.push({ ref: `2b:${section}:${i}`, reason: "not_a_row" });
      return;
    }
    const listKey = section === "b2b" ? "inv" : "nt";
    const docs = Array.isArray(supplier[listKey]) ? supplier[listKey] : [];
    docs.forEach((doc: unknown, j: number) => {
      const ref = `2b:${section}:${i}:${j}`;
      if (!isObj(doc)) return out.unreadable.push({ ref, reason: "not_a_row" });
      const date = parseDate(doc.dt);
      if (!date) return out.unreadable.push({ ref, reason: "date_unreadable" });
      const money = portalAmounts(doc);
      if (typeof money === "string")
        return out.unreadable.push({ ref, reason: money });
      out.rows.push({
        ref,
        supplierGstin: cleanGstin(supplier.ctin),
        supplierLabel: cleanLabel(supplier.trdnm),
        docNumber: cleanDocNumber(section === "b2b" ? doc.inum : doc.ntnum),
        docKind: section === "b2b" ? "invoice" : "note",
        ...(section === "cdnr" ? { noteType: noteType(doc.typ) } : {}),
        date,
        ...money,
        portal: {
          itcAvailableFlag: cleanLabel(doc.itcavl, 4) || undefined,
          reverseCharge:
            str(doc.rev).toUpperCase() === "Y"
              ? true
              : str(doc.rev).toUpperCase() === "N"
                ? false
                : undefined,
          supplierFiledOn: parseDate(supplier.supfildt) ?? undefined,
          supplierPeriod: parsePeriod(supplier.supprd) ?? undefined,
        },
      });
    });
  });
}

const UNREAD_SECTIONS = ["b2ba", "cdnra", "isd", "isda", "impg", "impgsez"];

/** Normalised rows: amounts already in paise. Shared by both sides. */
function normalisedRows(
  list: unknown[],
  prefix: string,
  out: { rows: ItcRow[]; unreadable: UnreadableRow[] },
) {
  list.forEach((raw, i) => {
    const fallback = `${prefix}:${i + 1}`;
    if (!isObj(raw))
      return out.unreadable.push({ ref: fallback, reason: "not_a_row" });
    const ref = cleanLabel(raw.recordId ?? raw.ref, 64) || fallback;
    const date = parseDate(raw.date ?? raw.invoiceDate);
    if (!date) return out.unreadable.push({ ref, reason: "date_unreadable" });
    const inPaise = raw.taxablePaise !== undefined;
    const money = amounts((field) =>
      inPaise
        ? optional(raw[`${field}Paise`], paiseValue)
        : optional(raw[field === "taxable" ? "taxableValue" : field], (v) =>
            rupeesToPaise(v),
          ),
    );
    if (typeof money === "string")
      return out.unreadable.push({ ref, reason: money });
    const kind = str(raw.docKind ?? raw.type).toLowerCase();
    const isNote = /note|^c$|^d$/.test(kind);
    out.rows.push({
      ref,
      supplierGstin: cleanGstin(raw.supplierGstin ?? raw.gstin),
      supplierLabel: cleanLabel(raw.supplierName ?? raw.supplier),
      docNumber: cleanDocNumber(raw.invoiceNumber ?? raw.docNumber),
      docKind: isNote ? "note" : "invoice",
      ...(isNote ? { noteType: noteType(raw.noteType ?? kind) } : {}),
      date,
      ...money,
    });
  });
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value.replace(/^\uFEFF/, ""));
  } catch {
    return undefined;
  }
}

/** GSTR-2B from the portal JSON (text or parsed) or `{recipientGstin, period, rows}`. */
export function parseGstr2b(input: unknown): ParsedItcFile {
  const value = parseJson(input);
  if (!isObj(value)) return { ok: false, reason: "not_json_object" };
  const out = { rows: [] as ItcRow[], unreadable: [] as UnreadableRow[] };
  const notes: string[] = [];

  if (Array.isArray(value.rows)) {
    normalisedRows(value.rows, "2b", out);
    return {
      ok: true,
      period: parsePeriod(value.period),
      recipientGstin: cleanGstin(value.recipientGstin) || null,
      ...out,
      notes,
    };
  }

  const root = isObj(value.data) ? value.data : value;
  if (root.rtnprd === undefined && !isObj(root.docdata))
    return { ok: false, reason: "not_gstr2b_shape" };
  if (isObj(root.docdata)) {
    portalSection(root.docdata, "b2b", out);
    portalSection(root.docdata, "cdnr", out);
    const skipped = UNREAD_SECTIONS.filter((s) => {
      const section = (root.docdata as Obj)[s];
      return Array.isArray(section) && section.length > 0;
    });
    if (skipped.length) notes.push(`sections_not_read:${skipped.join(",")}`);
  } else notes.push("no_document_section");
  return {
    ok: true,
    period: parsePeriod(root.rtnprd),
    recipientGstin: cleanGstin(root.gstin) || null,
    ...out,
    notes,
  };
}

// ------------------------------------------------------- purchase register

/** Minimal RFC 4180 reader: quoted fields, doubled quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((f) => f.trim()));
}

/** Header aliases, compared after lower-casing and dropping non-alphanumerics. */
export const PURCHASE_CSV_COLUMNS = {
  gstin: [
    "suppliergstin",
    "gstin",
    "gstinuin",
    "partygstin",
    "gstinofsupplier",
    "gstinuinofsupplier",
  ],
  name: ["supplier", "suppliername", "particulars", "partyname", "tradename"],
  number: [
    "invoicenumber",
    "invoiceno",
    "supplierinvoiceno",
    "supplierinvoicenumber",
    "billno",
    "billnumber",
    "documentnumber",
    "docno",
  ],
  date: ["invoicedate", "supplierinvoicedate", "billdate", "date", "docdate"],
  taxable: ["taxablevalue", "taxableamount", "taxable"],
  igst: ["igst", "integratedtax", "igstamount"],
  cgst: ["cgst", "centraltax", "cgstamount"],
  sgst: ["sgst", "statetax", "sgstamount", "sgstutgst", "stateuttax", "utgst"],
  cess: ["cess", "cessamount"],
  type: ["type", "doctype", "documenttype", "vouchertype"],
} as const;

type Column = keyof typeof PURCHASE_CSV_COLUMNS;

function purchaseCsv(text: string): ParsedItcFile {
  const table = parseCsv(text);
  if (table.length < 1) return { ok: false, reason: "empty_file" };
  const header = table[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const at = {} as Record<Column, number>;
  for (const column of Object.keys(PURCHASE_CSV_COLUMNS) as Column[])
    at[column] = header.findIndex((h) =>
      (PURCHASE_CSV_COLUMNS[column] as readonly string[]).includes(h),
    );
  const missing: string[] = (
    ["gstin", "number", "date", "taxable"] as const
  ).filter((c) => at[c] < 0);
  if (at.igst < 0 && at.cgst < 0 && at.sgst < 0) missing.push("tax");
  if (missing.length)
    return { ok: false, reason: `columns_missing:${missing.join(",")}` };
  const out = { rows: [] as ItcRow[], unreadable: [] as UnreadableRow[] };
  table.slice(1).forEach((cells, i) => {
    const ref = `books:${i + 2}`;
    const cell = (c: Column) => (at[c] < 0 ? undefined : cells[at[c]]);
    const date = parseDate(cell("date"));
    if (!date) return out.unreadable.push({ ref, reason: "date_unreadable" });
    const money = amounts((field) => optional(cell(field), rupeesToPaise));
    if (typeof money === "string")
      return out.unreadable.push({ ref, reason: money });
    const isNote = /note/i.test(cell("type") ?? "");
    out.rows.push({
      ref,
      supplierGstin: cleanGstin(cell("gstin")),
      supplierLabel: cleanLabel(cell("name")),
      docNumber: cleanDocNumber(cell("number")),
      docKind: isNote ? "note" : "invoice",
      ...(isNote ? { noteType: noteType(cell("type")) } : {}),
      date,
      ...money,
    });
  });
  return {
    ok: true,
    period: null,
    recipientGstin: null,
    ...out,
    notes: [],
  };
}

/**
 * Purchase register: CSV text, a JSON array of rows, or `{period, rows}`.
 * Rows are in paise when they carry `taxablePaise`, else in rupees
 * (`taxableValue`, `igst`, `cgst`, `sgst`).
 */
export function parsePurchaseRegister(input: unknown): ParsedItcFile {
  let value = input;
  if (typeof input === "string") {
    const text = input.replace(/^\uFEFF/, "").trimStart();
    if (!text) return { ok: false, reason: "empty_file" };
    if (text[0] !== "{" && text[0] !== "[") return purchaseCsv(input);
    value = parseJson(input);
  }
  const list = Array.isArray(value)
    ? value
    : isObj(value) && Array.isArray(value.rows)
      ? value.rows
      : null;
  if (!list) return { ok: false, reason: "not_a_purchase_register" };
  const out = { rows: [] as ItcRow[], unreadable: [] as UnreadableRow[] };
  normalisedRows(list, "books", out);
  return {
    ok: true,
    period: isObj(value) ? parsePeriod(value.period) : null,
    recipientGstin: null,
    ...out,
    notes: [],
  };
}
