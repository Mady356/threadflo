import { XMLParser } from "fast-xml-parser";
import { ResearchError } from "../contract";
import { DEFAULT_ZIP_LIMITS, readZip, type ZipLimits } from "./zip";

/** One positional cell. `raw` is exactly what the file holds; `parsed` is an annotation, never a replacement. */
export interface Cell { col: number; ref: string; header: string | null; raw: string | null; type: string; parsed?: string | number | boolean | null; formula?: string; warnings?: string[] }
export interface Row { sheet: string; row: number; cells: Cell[] }
export interface Sheet { name: string; headerRow: number | null; headers: Array<{ col: number; ref: string; text: string; duplicateOf?: number }>; rows: Row[]; warnings: string[] }

export const MAX_ROWS = 200_000;
export const MAX_COLS = 512;

export const colRef = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

function annotate(raw: string | null): Pick<Cell, "type" | "parsed" | "warnings"> {
  if (raw === null) return { type: "blank" };
  if (raw === "") return { type: "empty_string" };
  const warnings: string[] = [];
  if (raw !== raw.trim()) warnings.push("leading/trailing whitespace preserved");
  if (/^[=+\-@\t\r]/.test(raw) && !/^-?\d/.test(raw)) warnings.push("starts with a formula trigger character; treated as text");
  if (/^0\d+$/.test(raw)) return { type: "digits_leading_zero", parsed: raw, warnings: [...warnings, "leading zeros preserved; not converted to a number"] };
  if (/^-?\d+$/.test(raw)) return Number.isSafeInteger(Number(raw)) ? { type: "integer", parsed: Number(raw), warnings } : { type: "integer_text", parsed: raw, warnings: [...warnings, "integer exceeds safe range; kept as text"] };
  if (/^-?\d+\.\d+$/.test(raw)) return { type: "decimal", parsed: raw, warnings };
  if (/^(true|false)$/i.test(raw)) return { type: "boolean_text", parsed: raw.toLowerCase() === "true", warnings };
  return { type: "text", warnings };
}

function headerSet(sheet: Sheet, first: Array<string | null>) {
  const seen = new Map<string, number>();
  first.forEach((t, col) => {
    const text = (t ?? "").trim();
    const h = { col, ref: colRef(col), text, ...(text && seen.has(text) ? { duplicateOf: seen.get(text) } : {}) };
    if (h.duplicateOf !== undefined) sheet.warnings.push(`duplicate header "${text}" in ${h.ref}; both columns kept by position`);
    if (text && !seen.has(text)) seen.set(text, col);
    sheet.headers.push(h);
  });
}

function toRows(sheet: Sheet, grid: Array<Array<{ raw: string | null; formula?: string; type?: string }>>, firstRowIsHeader: boolean) {
  const start = firstRowIsHeader ? 1 : 0;
  if (firstRowIsHeader && grid[0]) { sheet.headerRow = 1; headerSet(sheet, grid[0].map((c) => c?.raw ?? null)); }
  for (let r = start; r < grid.length; r++) {
    const line = grid[r];
    if (!line || line.every((c) => !c || c.raw === null)) continue;
    if (sheet.rows.length >= MAX_ROWS) { sheet.warnings.push(`row limit ${MAX_ROWS} reached; remaining rows not ingested`); break; }
    if (firstRowIsHeader && line.length > sheet.headers.length) sheet.warnings.push(`row ${r + 1} has ${line.length} cells, more than ${sheet.headers.length} headers`);
    sheet.rows.push({
      sheet: sheet.name, row: r + 1,
      cells: line.map((c, col) => {
        const a = c?.type && c.type !== "auto" ? { type: c.type, parsed: c.raw } : annotate(c?.raw ?? null);
        return { col, ref: `${colRef(col)}${r + 1}`, header: sheet.headers[col]?.text ?? null, raw: c?.raw ?? null, ...a, ...(c?.formula ? { formula: c.formula, warnings: [...(("warnings" in a && a.warnings) || []), "formula not evaluated; cached value shown"] } : {}) } as Cell;
      }).filter((c) => c.raw !== null || c.formula),
    });
  }
}

/** RFC 4180 CSV. Quotes, embedded newlines and escaped quotes are handled; malformed quoting is reported, not repaired silently. */
export function parseCsv(text: string, name = "csv"): Sheet {
  const sheet: Sheet = { name, headerRow: null, headers: [], rows: [], warnings: [] };
  if (text.charCodeAt(0) === 0xfeff) { text = text.slice(1); sheet.warnings.push("UTF-8 byte order mark removed"); }
  const grid: Array<Array<{ raw: string | null }>> = [];
  let row: Array<{ raw: string | null }> = [], field = "", quoted = false, wasQuoted = false, line = 1;
  const push = () => { row.push({ raw: field === "" && !wasQuoted ? null : field }); field = ""; wasQuoted = false; if (row.length > MAX_COLS) throw new ResearchError(`more than ${MAX_COLS} columns`, "unsafe_file", 422); };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else { if (ch === "\n") line++; field += ch; }
    } else if (ch === '"') {
      if (field !== "") sheet.warnings.push(`line ${line}: quote inside unquoted field kept literally`);
      if (field === "") { quoted = true; wasQuoted = true; } else field += ch;
    } else if (ch === ",") push();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      push(); grid.push(row); row = []; line++;
      if (grid.length > MAX_ROWS + 1) { sheet.warnings.push(`row limit ${MAX_ROWS} reached`); break; }
    } else field += ch;
  }
  if (quoted) sheet.warnings.push("file ended inside a quoted field; last field kept as read");
  if (field !== "" || wasQuoted || row.length) { push(); grid.push(row); }
  const widths = new Set(grid.map((r) => r.length));
  if (widths.size > 1) sheet.warnings.push(`rows have differing column counts: ${[...widths].sort((a, b) => a - b).join(", ")}`);
  toRows(sheet, grid, true);
  return sheet;
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", parseTagValue: false, parseAttributeValue: false, trimValues: false, processEntities: true, htmlEntities: false, isArray: (n) => ["sheet", "row", "c", "si", "r", "Relationship"].includes(n) });

const textOf = (n: any): string => (n === undefined || n === null ? "" : typeof n === "string" ? n : typeof n === "object" && "#text" in n ? String(n["#text"]) : "");
function decodeRef(ref: string) { const m = /^([A-Z]+)(\d+)$/.exec(ref); if (!m) return null; let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { col: c - 1, row: Number(m[2]) - 1 }; }

/** XLSX via its XML parts. Formulas are never evaluated, macros and external links are never loaded. */
export function parseXlsx(buf: Buffer, limits: ZipLimits = DEFAULT_ZIP_LIMITS): { sheets: Sheet[]; warnings: string[] } {
  const zip = readZip(buf, limits);
  const warnings: string[] = [];
  if (zip.names.some((n) => /vbaProject\.bin$/i.test(n))) warnings.push("workbook contains a macro project; it was not executed or stored separately");
  if (zip.names.some((n) => n.startsWith("xl/externalLinks/"))) warnings.push("workbook has external links; they were not followed");
  const wb = zip.read("xl/workbook.xml");
  if (!wb) throw new ResearchError("not an XLSX workbook", "unsafe_file", 422);
  const rels = xml.parse(zip.read("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "<Relationships/>");
  const relMap = new Map<string, string>((rels.Relationships?.Relationship ?? []).map((r: any) => [r["@Id"], String(r["@Target"]).replace(/^\/?(xl\/)?/, "xl/")]));
  const shared: string[] = (xml.parse(zip.read("xl/sharedStrings.xml")?.toString("utf8") ?? "<sst/>").sst?.si ?? []).map((si: any) => si.t !== undefined ? textOf(si.t) : (si.r ?? []).map((r: any) => textOf(r.t)).join(""));
  const sheetsMeta = xml.parse(wb.toString("utf8")).workbook?.sheets?.sheet ?? [];
  const sheets: Sheet[] = [];
  for (const meta of sheetsMeta) {
    const name = String(meta["@name"]);
    const path = relMap.get(meta["@r:id"]);
    const data = path && zip.read(path);
    const sheet: Sheet = { name, headerRow: null, headers: [], rows: [], warnings: [] };
    if (!data) { sheet.warnings.push("sheet part missing"); sheets.push(sheet); continue; }
    const doc = xml.parse(data.toString("utf8"));
    const grid: Array<Array<{ raw: string | null; formula?: string; type?: string }>> = [];
    for (const r of doc.worksheet?.sheetData?.row ?? []) {
      for (const c of r.c ?? []) {
        const pos = decodeRef(String(c["@r"] ?? ""));
        if (!pos || pos.col >= MAX_COLS || pos.row > MAX_ROWS) { sheet.warnings.push(`cell ${c["@r"]} outside supported bounds skipped`); continue; }
        const t = c["@t"] ?? "n";
        const v = c.v === undefined ? null : textOf(c.v);
        let raw: string | null = v, type = "auto";
        if (t === "s") raw = v === null ? null : shared[Number(v)] ?? null, type = "auto";
        else if (t === "inlineStr") raw = textOf(c.is?.t);
        else if (t === "b") type = "boolean", raw = v;
        else if (t === "e") type = "error", raw = v;
        else if (t === "n" && v !== null) type = /^-?\d+$/.test(v) && !Number.isSafeInteger(Number(v)) ? "integer_text" : "number_cell";
        (grid[pos.row] ??= [])[pos.col] = { raw, type, ...(c.f !== undefined ? { formula: textOf(c.f) || "(shared formula)" } : {}) };
      }
    }
    for (let i = 0; i < grid.length; i++) grid[i] ??= [];
    if (grid.some((r) => r.some((c) => c?.type === "number_cell" && /^\d{5}(\.\d+)?$/.test(c.raw ?? "")))) sheet.warnings.push("numeric cells in the Excel date-serial range are kept as serial numbers; date formats are not applied");
    toRows(sheet, grid.map((r) => Array.from(r, (c) => c ?? { raw: null })), true);
    sheets.push(sheet);
  }
  return { sheets, warnings };
}

/** CSV/export output: neutralise spreadsheet formula injection. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
