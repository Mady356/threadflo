/**
 * Start from your own files: turn a shop's own Excel sheet or CSV into Threadflo's import CSV.
 *
 * This file reads bytes and returns a description. It saves nothing, logs nothing and never reaches the database.
 * Records are created only by the existing review-and-confirm import (lib/server/master-csv.ts), which gets the
 * CSV built here exactly as if the person had uploaded it.
 *
 * The merchant-onboarding engine supplies the column guesses and the review cases. Every value in the CSV is taken
 * from the person's own rows, never from the engine's cleaned copies (which redact phone-shaped text).
 * Quantities are never written: stock is counted separately.
 */
import { headerTokens, mapColumns } from "@/lib/intelligence/merchant-onboarding/columns";
import { buildImportProposal } from "@/lib/intelligence/merchant-onboarding/engine";
import type { Confidence, SourceFile, SourceKind } from "@/lib/intelligence/merchant-onboarding/types";
import { colRef, parseCsv, parseXlsx, type Sheet } from "@/lib/research/files/tabular";
import { gstStates } from "@/lib/tax/states";
import { writeCsv } from "@/lib/threadflo/csv";
import { correctionColumns, masterLists, maxCsvBytes, maxCsvRows, type MasterKind } from "@/lib/threadflo/master-csv";
import { prepareMasterCsv } from "./master-csv-validation";

/** A refusal the person can act on. The message is shown as written. */
export class StartFileError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export const maxSourceRows = 5000;
export const headerSearchRows = 15;
const previewRows = 10;

export type StartChoices = {
  /** Sheet position in the workbook, from 0. */
  sheet?: number;
  /** 1-based row that holds the column names. */
  headerRow?: number;
  /** Template column name → source column position, or null to leave it empty. Overrides the guess. */
  columns?: Record<string, number | null>;
  /** Source row numbers the person ticked in although they need a look. */
  include?: number[];
};

export type FieldChoice = {
  /** The template column, as in `masterLists[kind].headers`. */
  field: string;
  required: boolean;
  /** The source column in use, or null when left empty. */
  column: number | null;
  /** What Threadflo found by itself. */
  guess: number | null;
  /** How sure the guess is. Null when nothing was found. */
  confidence: Confidence | null;
  /** True when the person's choice is in use instead of the guess. */
  chosen: boolean;
  /** Words to show beside the field when it needs a look. */
  note: string | null;
  /** Other columns that could be this field. */
  alternatives: number[];
};

export type StartFromFileResult = {
  kind: MasterKind;
  fileType: "xlsx" | "csv";
  /** How the engine read the file: a plain item list, a Tally stock export, or a ledger list. */
  readAs: SourceKind;
  sheets: { index: number; name: string; rows: number }[];
  sheet: number;
  headerRow: number;
  headerRows: { row: number; text: string }[];
  columns: { index: number; letter: string; header: string; label: string }[];
  fields: FieldChoice[];
  /** Why no CSV was made, in plain words. Null when one was. */
  blocked: string | null;
  counts: { read: number; ready: number; leftOut: { reason: string; rows: number }[] };
  preview: { headers: string[]; rows: { row: number; values: string[] }[] };
  review: { id: string; text: string; rows: number[]; included: boolean }[];
  notImported: string[];
  notes: string[];
  parts: { name: string; rows: number; csv: string }[];
};

type Table = { name: string; rows: Map<number, string[]>; width: number };

// ---------- Reading the file ----------

function cellText(raw: string | null, type: string) {
  if (raw === null) return "";
  // Excel keeps numbers as floats: 9.87654321E9 is a phone or a code, 1299.9900000000001 is a price.
  if (type === "number_cell" && (/[eE]/.test(raw) || /\.\d{7,}$/.test(raw))) {
    const value = Number(raw);
    if (Number.isFinite(value)) return String(Number(value.toPrecision(12)));
  }
  return raw.trim();
}

function tableOf(sheet: Sheet): Table {
  const rows = new Map<number, string[]>();
  let width = 0;
  const put = (row: number, sparse: string[]) => {
    const line = Array.from(sparse, value => value ?? "");
    if (!line.some(Boolean)) return;
    rows.set(row, line);
    width = Math.max(width, line.length);
  };
  // The parser treats row 1 as the header; here it is one more row until the header row is known.
  const first: string[] = [];
  for (const header of sheet.headers) first[header.col] = header.text;
  put(1, first);
  for (const row of sheet.rows) {
    const line: string[] = [];
    for (const cell of row.cells) line[cell.col] = cellText(cell.raw, cell.type);
    put(row.row, line);
  }
  return { name: sheet.name, rows, width };
}

function decodeText(bytes: Uint8Array) {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  // Excel on Windows saves "CSV" in the Windows code page unless told otherwise.
  catch { text = new TextDecoder("windows-1252").decode(bytes); }
  if (/[\u0000-\u0008\u000e-\u001f]/.test(text)) throw new StartFileError("Choose an Excel (.xlsx) or CSV file.", 415);
  return text;
}

/** A 2 MB workbook of 5,000 rows unpacks to a few megabytes. Anything that claims far more is refused unopened. */
const workbookLimits = { maxEntries: 2000, maxEntryBytes: 24 * 1024 * 1024, maxTotalBytes: 48 * 1024 * 1024, maxRatio: 200 };

const startsWith = (bytes: Uint8Array, ...magic: number[]) => magic.every((value, index) => bytes[index] === value);

/** Parse the upload in memory. Anything that is not an .xlsx workbook or CSV text is refused. */
export function readWorkbook(bytes: Uint8Array): { fileType: "xlsx" | "csv"; sheets: Table[] } {
  if (bytes.byteLength > maxCsvBytes) throw new StartFileError("Choose a file up to 2 MB.", 413);
  if (!bytes.byteLength) throw new StartFileError("This file is empty.");
  if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    throw new StartFileError("This is an old Excel file (.xls). Save it as .xlsx or CSV and choose it again.", 415);
  }
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) throw new StartFileError("Choose an Excel (.xlsx) or CSV file.", 415);
  if (startsWith(bytes, 0x50, 0x4b)) {
    let sheets: Sheet[];
    try { sheets = parseXlsx(Buffer.from(bytes), workbookLimits).sheets; }
    catch { throw new StartFileError("This Excel file could not be opened. Save it again as .xlsx or CSV and choose it again.", 422); }
    return { fileType: "xlsx", sheets: sheets.map(tableOf) };
  }
  let sheet: Sheet;
  try { sheet = parseCsv(decodeText(bytes), "CSV"); }
  catch (error) {
    if (error instanceof StartFileError) throw error;
    throw new StartFileError("This CSV could not be read. Save it again as CSV and choose it again.", 422);
  }
  return { fileType: "csv", sheets: [tableOf(sheet)] };
}

// ---------- What the file is ----------

const words = (header: string) => headerTokens(header).join(" ");
const tallyStockWords = ["particulars", "closing balance", "closing stock", "closing qty", "stock item", "stock group", "name of item"];

/** Items go to the engine as an item list, or as a Tally stock export when the column names are Tally's. */
export function sourceKindFor(kind: MasterKind, headers: readonly string[]): SourceKind {
  if (kind !== "items") return "ledger_list";
  const seen = headers.map(words);
  return seen.some(value => tallyStockWords.includes(value)) ? "tally_stock_items" : "item_list";
}

/** Template column → the engine field that feeds it, and the column names Threadflo also accepts for it. */
type Spec = { engine?: string; also?: string[]; anyWord?: string[] };
const itemSpecs: Record<string, Spec> = {
  Name: { engine: "name" }, Code: { engine: "code" }, Category: { engine: "category" }, Fabric: { engine: "fabric" },
  Colour: { engine: "colour" }, Size: { engine: "size" }, HSN: { engine: "hsn" }, Unit: { engine: "unit" }, Price: { engine: "price" },
  // A variant is linked to its design only when the file says so in a column of its own.
  "Parent code": { also: ["parent item code", "parent sku", "parent design code"] },
  "Supplier name": { engine: "supplier" },
  "Supplier GSTIN": { also: ["supplier gst", "supplier gst no", "supplier gst number", "vendor gstin", "vendor gst no"] },
  "Supplier article code": { also: ["supplier article", "supplier article no", "supplier item code", "supplier design no", "vendor article", "vendor article no", "vendor item code"] },
};
const partySpecs: Record<string, Spec> = {
  Name: { engine: "name" },
  Phone: {
    also: ["mobile", "mobile no", "mobile number", "phone no", "phone number", "mob", "mob no", "contact no", "contact number", "whatsapp", "whatsapp no", "cell"],
    anyWord: ["phone", "mobile", "mob", "whatsapp", "cell"],
  },
  City: { engine: "city" }, GSTIN: { engine: "gstin" }, State: { engine: "state" },
  Type: { also: ["customer type"] },
  Notes: { also: ["note", "remarks", "remark", "comments", "narration"] },
};
const specsFor = (kind: MasterKind) => kind === "items" ? itemSpecs : partySpecs;
/** Engine fields with no template column. They are read only to tell the person what was left out. */
const helperFields = (kind: MasterKind) => kind === "items" ? ["quantity", "design"] : ["group"];

function ownScore(header: string, field: string, spec: Spec) {
  const value = words(header);
  if (!value) return 0;
  if (value === words(field)) return 1;
  if (spec.also?.includes(value)) return 0.9;
  return spec.anyWord && headerTokens(header).some(token => spec.anyWord!.includes(token)) ? 0.6 : 0;
}
const band = (score: number): Confidence => score >= 1 ? "high" : score >= 0.9 ? "medium" : "low";

function guessFields(kind: MasterKind, readAs: SourceKind, headers: string[]) {
  const engine = new Map(mapColumns(readAs, headers).fields.map(field => [field.field, field]));
  const specs = specsFor(kind);
  const taken = new Set<number>();
  const fields: FieldChoice[] = masterLists[kind].headers.map(field => ({
    field, required: field === "Name", column: null, guess: null, confidence: null, chosen: false, note: null, alternatives: [],
  }));
  for (const choice of fields) {
    const found = specs[choice.field].engine ? engine.get(specs[choice.field].engine!) : undefined;
    if (!found) continue;
    choice.alternatives = found.candidates.map(candidate => candidate.index);
    if (found.status === "mapped" && found.column) {
      choice.guess = found.column.index;
      choice.confidence = found.confidence;
      taken.add(found.column.index);
      if (found.confidence === "low") choice.note = "Check this";
      // Tally's Rate is often what the shop paid, not what it sells for.
      if (choice.field === "Price" && found.via === "rate") {
        choice.confidence = "low";
        choice.note = "Rate may be the cost, not the selling price. Check this.";
      }
    } else if (found.status === "ambiguous") choice.note = "Two columns fit. Choose one.";
  }
  // Template columns the engine has no word for (phone, notes, supplier article) and exact template names it missed.
  for (const choice of fields) {
    if (choice.guess !== null || choice.note) continue;
    const scored = headers.map((header, index) => ({ index, score: taken.has(index) ? 0 : ownScore(header, choice.field, specs[choice.field]) }))
      .filter(candidate => candidate.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
    if (!scored.length) continue;
    choice.alternatives = [...new Set([...choice.alternatives, ...scored.map(candidate => candidate.index)])];
    if (scored.length > 1 && scored[1].score === scored[0].score) { choice.note = "Two columns fit. Choose one."; continue; }
    choice.guess = scored[0].index;
    choice.confidence = band(scored[0].score);
    if (choice.confidence === "low") choice.note = "Check this";
    taken.add(scored[0].index);
  }
  const helpers = new Map(helperFields(kind).flatMap(field => {
    const found = engine.get(field);
    return found?.status === "mapped" && found.column ? [[field, found.column.index] as const] : [];
  }));
  return { fields, helpers };
}

/** How many column names in this row Threadflo knows. Title rows above the real header score 0. */
function headerScore(kind: MasterKind, cells: string[]) {
  const { fields, helpers } = guessFields(kind, sourceKindFor(kind, cells), cells);
  const known = fields.filter(field => field.guess !== null || field.alternatives.length).length + helpers.size;
  return known + (fields[0].guess !== null ? 1 : 0);
}

/** The most likely header row among the first rows of the sheet. */
export function findHeaderRow(kind: MasterKind, rows: ReadonlyMap<number, string[]>) {
  let best = 0, bestScore = 0, fallback = 0;
  for (const [row, cells] of [...rows].sort((a, b) => a[0] - b[0])) {
    if (row > headerSearchRows) break;
    const filled = cells.filter(Boolean).length;
    if (!fallback || (filled >= 2 && (rows.get(fallback)!.filter(Boolean).length < 2))) fallback = row;
    const score = headerScore(kind, cells);
    if (score > bestScore) { best = row; bestScore = score; }
  }
  return best || fallback;
}

// ---------- Values ----------

const single = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
const multiline = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ").trim();
const multilineFields = new Set(["Name", "City", "Notes", "Supplier name"]);

const stateKey = (value: string) => value.toLowerCase().replace(/&/g, " and ").replace(/[^a-z]+/g, " ").trim();
const stateCodes = new Map<string, string>([
  ...Object.entries(gstStates).map(([code, name]) => [stateKey(name), code] as const),
  ["orissa", "21"], ["pondicherry", "34"], ["uttaranchal", "05"], ["new delhi", "07"], ["nct of delhi", "07"],
  ["tamilnadu", "33"], ["chattisgarh", "22"], ["dadra and nagar haveli", "26"], ["daman and diu", "26"],
  ["andaman and nicobar", "35"], ["jammu kashmir", "01"],
]);

/** The importer takes a two-digit GST state code. A state's name, or "27-Maharashtra", is turned into its code. */
export function stateCode(value: string) {
  const text = single(value);
  if (!text) return "";
  const digits = /^(\d{1,2})(?!\d)/.exec(text) || /(?<!\d)(\d{2})\)?$/.exec(text);
  if (digits && gstStates[digits[1].padStart(2, "0")]) return digits[1].padStart(2, "0");
  return stateCodes.get(stateKey(text)) || "";
}

const inr = /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/;
/** "Rs. 1,450/-" and "1299.990001" become what the importer accepts. Anything else is passed on for it to question. */
export function priceText(value: string) {
  const text = single(value);
  let amount = text.replace(/^(?:₹|INR|Rs\.?)\s*/i, "").replace(/\s*\/-$/, "").replace(/\s+/g, "");
  if (/^\d+\.\d{3,}$/.test(amount)) amount = (Math.round(Number(amount) * 100) / 100).toFixed(2);
  return inr.test(amount) ? amount : text;
}

function converted(field: string, value: string) {
  if (field === "Price") return priceText(value);
  if (field === "HSN") return /^[\d .]+$/.test(value) ? value.replace(/[ .]/g, "") : single(value);
  if (field === "GSTIN" || field === "Supplier GSTIN") return single(value).replace(/\s+/g, "").toUpperCase();
  return multilineFields.has(field) ? multiline(value) : single(value);
}

// ---------- Words ----------

function rowsText(rows: readonly number[]) {
  const sorted = [...new Set(rows)].sort((a, b) => a - b);
  if (sorted.length === 1) return "row " + sorted[0];
  const shown = sorted.slice(0, 6), more = sorted.length - shown.length;
  return more > 0 ? "rows " + shown.join(", ") + " and " + more + " more"
    : "rows " + shown.slice(0, -1).join(", ") + " and " + shown.at(-1);
}
const count = (amount: number, noun: string) => amount + " " + noun + (amount === 1 ? "" : "s");
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function parseChoices(text: string | null): StartChoices {
  if (!text) return {};
  const refuse = () => new StartFileError("Choose the columns again.");
  if (text.length > 4000) throw refuse();
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw refuse(); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw refuse();
  const { sheet, headerRow, columns, include } = value as Record<string, unknown>;
  const position = (candidate: unknown) => Number.isInteger(candidate) && (candidate as number) >= 0;
  if (sheet !== undefined && !position(sheet)) throw refuse();
  if (headerRow !== undefined && !(position(headerRow) && (headerRow as number) >= 1)) throw refuse();
  if (columns !== undefined && (!columns || typeof columns !== "object" || Array.isArray(columns)
    || Object.values(columns).some(candidate => candidate !== null && !position(candidate)))) throw refuse();
  if (include !== undefined && (!Array.isArray(include) || include.length > maxSourceRows || include.some(candidate => !position(candidate)))) throw refuse();
  return { sheet, headerRow, columns, include } as StartChoices;
}

// ---------- The whole step ----------

const fixedTime = "2000-01-01T00:00:00Z";

export function startFromFile(bytes: Uint8Array, kind: MasterKind, choices: StartChoices = {}): StartFromFileResult {
  const { fileType, sheets } = readWorkbook(bytes);
  const firstFilled = sheets.findIndex(sheet => sheet.rows.size > 0);
  if (firstFilled < 0) throw new StartFileError("This file has no rows.");
  const sheetIndex = choices.sheet !== undefined && sheets[choices.sheet]?.rows.size ? choices.sheet : firstFilled;
  const table = sheets[sheetIndex];

  const headerRow = choices.headerRow !== undefined && table.rows.has(choices.headerRow) ? choices.headerRow : findHeaderRow(kind, table.rows);
  const headers = Array.from({ length: table.width }, (_, index) => table.rows.get(headerRow)?.[index] ?? "");
  const data = [...table.rows].filter(([row]) => row > headerRow).sort((a, b) => a[0] - b[0])
    .map(([row, cells]) => ({ row, cells: Array.from({ length: table.width }, (_, index) => cells[index] ?? "") }));
  if (data.length > maxSourceRows) throw new StartFileError("This file has more than 5,000 rows. Split it into smaller files and try again.", 413);

  const readAs = sourceKindFor(kind, headers);
  const { fields, helpers } = guessFields(kind, readAs, headers);
  for (const field of fields) {
    const choice = choices.columns && Object.hasOwn(choices.columns, field.field) ? choices.columns[field.field] : undefined;
    if (choice === undefined) { field.column = field.guess; continue; }
    if (choice !== null && choice >= table.width) throw new StartFileError("Choose the columns again.");
    field.column = choice;
    field.chosen = choice !== field.guess;
    if (field.chosen || choice !== null) field.note = null;
  }
  const columnOf = new Map(fields.map(field => [field.field, field.column]));
  const used = new Set(fields.flatMap(field => field.column === null ? [] : [field.column]));
  const columns = headers.map((header, index) => ({
    index, letter: colRef(index), header, label: header ? colRef(index) + ": " + header : "Column " + colRef(index),
  }));
  const naming = (index: number) => headers[index] ? "“" + headers[index] + "”" : "Column " + colRef(index);

  const result: StartFromFileResult = {
    kind, fileType, readAs,
    sheets: sheets.map((sheet, index) => ({ index, name: sheet.name, rows: sheet.rows.size })),
    sheet: sheetIndex, headerRow,
    headerRows: [...table.rows].filter(([row]) => row <= headerSearchRows).sort((a, b) => a[0] - b[0])
      .map(([row, cells]) => ({ row, text: cells.filter(Boolean).slice(0, 4).join(", ").slice(0, 60) })),
    columns, fields, blocked: null,
    counts: { read: data.length, ready: 0, leftOut: [] },
    preview: { headers: [], rows: [] }, review: [], notImported: [], notes: [], parts: [],
  };

  // What is never imported is said whether or not a CSV can be made.
  const quantity = helpers.get("quantity");
  if (quantity !== undefined && !used.has(quantity)) {
    result.notImported.push(naming(quantity) + ": quantities are not imported. Stock is counted separately.");
  }
  for (const { index } of columns) {
    if (used.has(index) || index === quantity || !data.some(row => row.cells[index])) continue;
    result.notImported.push(index === helpers.get("group")
      ? naming(index) + " is not imported. It is read only to tell customers from suppliers."
      : naming(index) + " is not imported.");
  }

  const nameColumn = columnOf.get("Name") ?? null;
  if (nameColumn === null) { result.blocked = "Choose the column that holds the name."; return result; }
  if (!data.length) { result.blocked = "There are no rows under the column names."; return result; }

  // The engine reads the same rows under the final column choices, so its review cases follow the person's choices.
  const engineHeaders: string[] = Array(table.width).fill("");
  const specs = specsFor(kind);
  for (const field of fields) {
    const engineField = specs[field.field].engine;
    if (engineField && field.column !== null && !engineHeaders[field.column]) engineHeaders[field.column] = engineField;
  }
  for (const [field, index] of helpers) if (!used.has(index) && !engineHeaders[index]) engineHeaders[index] = field;
  const file: SourceFile = {
    fileId: "file", fileName: "your file", kind: readAs, exportedAt: fixedTime, access: "complete",
    // The engine keeps 200 characters of a cell and its redaction patterns are slow on very long text.
    headerRow, headers: engineHeaders, rows: data.map(row => ({ row: row.row, cells: row.cells.map(cell => cell.slice(0, 300)) })),
  };
  // No codes already in Threadflo are passed: the review step checks each row against the saved lists itself.
  const proposal = buildImportProposal({ snapshotId: "start-from-files", asOf: fixedTime, files: [file], photos: null, namingRule: null, existingProductCodes: [], setup: null });

  const value = (row: { cells: string[] }, field: string) => {
    const index = columnOf.get(field);
    return index === null || index === undefined ? "" : converted(field, row.cells[index]);
  };
  const byRow = new Map(data.map(row => [row.row, row]));
  const included = new Set(choices.include || []);
  const cases = proposal.reviewCases.map(item => {
    const rows = [...new Set(item.evidence.map(evidence => evidence.row))].sort((a, b) => a - b);
    const where = rowsText(rows);
    const text = item.kind === "duplicate_code_in_file" ? "Same code “" + value(byRow.get(rows[0])!, "Code") + "” in " + where + "."
      : item.kind === "similar_name_not_identity" ? "Names read alike in " + where + "."
      : item.kind === "duplicate_party_gstin" ? "Same GSTIN in " + where + "."
      : item.kind === "same_pan_other_registration" ? "Same PAN with different GSTINs in " + where + ". They may be branches of one business."
      : item.kind === "same_party_name_no_gstin" ? "Same name and no GSTIN in " + where + "."
      : sentence(where) + " need a look.";
    return { id: item.id, text, rows };
  });
  // A ledger list holds customers, suppliers and other accounts together. Only the list asked for goes in.
  const wanted = kind === "supplier" ? "supplier" : "customer";
  const others = kind === "items" ? [] : (proposal.parties || [])
    .filter(party => party.role !== "unknown" && party.role !== wanted).map(party => party.source.row);
  if (others.length) {
    cases.push({ id: "other-list", rows: others, text: sentence(rowsText(others)) + (others.length === 1 ? " is not a " + wanted : " are not " + wanted + "s") + " in this file." });
  }
  result.review = cases.map(item => ({ ...item, included: item.rows.every(row => included.has(row)) }));
  const held = new Set(cases.flatMap(item => item.rows).filter(row => !included.has(row)));

  const left = { name: 0, total: 0, look: 0, long: 0 };
  const kept = data.filter(row => {
    const name = value(row, "Name");
    if (!name) { left.name++; return false; }
    if (/^(?:grand\s+)?total$/i.test(name)) { left.total++; return false; }
    if (held.has(row.row)) { left.look++; return false; }
    return true;
  });

  const template = masterLists[kind].headers as readonly string[];
  let stateBlank = 0, typeBlank = 0, supplierOff = 0, needsSuppliers = 0;
  const lines = kept.map(row => {
    const cells = Object.fromEntries(template.map(field => [field, value(row, field)]));
    if (kind === "items") {
      const linked = cells["Supplier name"] || cells["Supplier GSTIN"] || cells["Supplier article code"];
      // The importer links a supplier only on a design, with both the supplier and its article code.
      if (linked && (cells["Parent code"] || !cells["Supplier article code"] || !(cells["Supplier name"] || cells["Supplier GSTIN"]))) {
        cells["Supplier name"] = cells["Supplier GSTIN"] = cells["Supplier article code"] = "";
        supplierOff++;
      } else if (linked) needsSuppliers++;
    } else {
      const code = stateCode(cells.State);
      if (cells.State && !code) stateBlank++;
      cells.State = code;
      if (kind === "customer" && cells.Type && !["retail", "wholesale"].includes(cells.Type.toLowerCase())) { cells.Type = ""; typeBlank++; }
    }
    return { row: row.row, cells: template.map(field => cells[field]), child: Boolean(cells["Parent code"]) };
  });
  // Designs go in before the colours and sizes that point at them.
  const variants = lines.filter(line => line.child).length;
  if (variants) lines.sort((a, b) => Number(a.child) - Number(b.child) || a.row - b.row);

  // The three report columns make the importer undo writeCsv's guard on cells that start with = + - or @,
  // so "+91 …" reaches the review as written. "Original row" is the row in the person's own file.
  const csvHeaders = [...template, ...correctionColumns];
  const csvRow = (line: typeof lines[number]) => [...line.cells, line.row, "", ""];
  const size = (rows: readonly (readonly unknown[])[]) => Buffer.byteLength(writeCsv(rows));
  const headerBytes = size([csvHeaders]);
  const parts: (typeof lines)[] = [];
  let part: typeof lines = [], partBytes = headerBytes;
  for (const line of lines) {
    const lineBytes = size([csvRow(line)]);
    if (headerBytes + lineBytes > maxCsvBytes) { left.long++; continue; }
    if (part.length >= maxCsvRows || partBytes + lineBytes > maxCsvBytes) { parts.push(part); part = []; partBytes = headerBytes; }
    part.push(line);
    partBytes += lineBytes;
  }
  if (part.length) parts.push(part);

  const corrections = new Map<string, number[]>();
  result.parts = parts.map((rows, index) => {
    const csv = writeCsv([csvHeaders, ...rows.map(csvRow)]);
    // The importer's own check, run here so the person sees before the review which rows it will question.
    prepareMasterCsv(kind, csv).rows.forEach((checked, position) => {
      if (checked.issue) corrections.set(checked.issue, [...(corrections.get(checked.issue) || []), rows[position].row]);
    });
    const name = "threadflo-" + kind + "-from-your-file" + (parts.length > 1 ? "-part-" + (index + 1) + "-of-" + parts.length : "") + ".csv";
    return { name, rows: rows.length, csv };
  });

  const ready = parts.reduce((sum, rows) => sum + rows.length, 0);
  result.counts.ready = ready;
  result.counts.leftOut = [
    { reason: "No name", rows: left.name }, { reason: "Total line", rows: left.total },
    { reason: "Needs a look", rows: left.look }, { reason: "Too long to import", rows: left.long },
  ].filter(entry => entry.rows);
  const shown = fields.filter(field => field.column !== null).map(field => field.field);
  result.preview = {
    headers: shown,
    rows: (parts[0] || []).slice(0, previewRows).map(line => ({ row: line.row, values: shown.map(field => line.cells[template.indexOf(field)]) })),
  };
  if (!ready) result.blocked = "No rows are ready to import from this file.";

  if (supplierOff) result.notImported.push("Supplier left off " + count(supplierOff, "item") + ": a supplier link needs the supplier and its article code.");
  if (parts.length > 1) result.notes.push("This file goes in as " + parts.length + " parts of up to " + maxCsvRows + " rows. Import them in order.");
  if (needsSuppliers) result.notes.push("Import suppliers first: " + count(needsSuppliers, "item") + " name" + (needsSuppliers === 1 ? "s" : "") + " a supplier.");
  if (variants) result.notes.push("Designs are placed before their colours and sizes. A design must be saved before the rows that point at it.");
  if (stateBlank) result.notes.push("State not recognised in " + count(stateBlank, "row") + ". Left empty.");
  if (typeBlank) result.notes.push("Type was not Retail or Wholesale in " + count(typeBlank, "row") + ". Left empty.");
  const keptRows = new Set(parts.flat().map(line => line.row));
  const doubtful = (proposal.parties || []).filter(party => keptRows.has(party.source.row)
    && (party.gstinCheck === "invalid_format" || party.gstinCheck === "checksum_mismatch")).map(party => party.source.row);
  if (doubtful.length) result.notes.push("GSTIN may be wrong in " + rowsText(doubtful) + ". Check before you import.");
  for (const [reason, rows] of corrections) result.notes.push(sentence(rowsText(rows)) + " will need correcting: " + reason);
  return result;
}
