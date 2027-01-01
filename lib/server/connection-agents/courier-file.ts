/**
 * Reads a file a shop downloaded from Delhivery One. Pure. NO REAL FILE HAS EVER BEEN SEEN, and Delhivery's help pages do
 * not list the column names, so names are matched loosely and a needed column that is missing is named on the page, never
 * guessed. Only the cells of a column that was asked for are ever looked at: a name or an address in the file is never read.
 *
 * The strict readers this repository has (lib/research/adapters/logistics-reports.ts, lib/intelligence/cash-reconciliation)
 * need the exact headings chosen beforehand, or refuse any other, so only the CSV reader itself is shared with them.
 */
import { parseCsv } from "@/lib/research/files/tabular";

export type Unit = "kg" | "g" | "cm" | "other" | null;
/** `names`: headings that fit exactly, best first. `has`: words that must all be in the heading. `not`: words that rule it out. */
export type ColumnRule = { label: string; names: string[]; has?: string[][]; not?: string[] };
export type Found<K extends string> = { at: Partial<Record<K, { column: number; unit: Unit }>>; twice: K[] };
export const WAYBILL: ColumnRule = { label: "waybill number (AWB)", names: ["awbnumber", "awbno", "awb", "waybillnumber", "waybillno", "waybill", "wbn", "trackingnumber", "trackingid"], has: [["awb"], ["waybill"]], not: ["master", "parent", "status", "date"] };

const UNITS: Record<string, Unit> = { kg: "kg", kgs: "kg", kilogram: "kg", kilograms: "kg", g: "g", gm: "g", gms: "g", gram: "g", grams: "g", cm: "cm", cms: "cm", mm: "other", inch: "other", inches: "other", lb: "other", lbs: "other" };
const SAME: Record<string, string> = { wt: "weight", wgt: "weight", amt: "amount", diff: "difference", remitted: "remittance", txn: "transaction", ref: "reference" };
function heading(raw: string) {
  const all = raw.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), words = all.length > 1 ? all.filter(word => !(word in UNITS) && !["inr", "rs", "in"].includes(word)) : all;
  return { words: words.map(word => SAME[word] ?? word), unit: all.length > 1 ? all.map(word => UNITS[word]).find(Boolean) ?? null : null };
}
function columns<K extends string>(row: string[], rules: Record<K, ColumnRule>): Found<K> {
  const read = row.map(heading), at: Found<K>["at"] = {}, twice: K[] = [], used = new Set<number>();
  for (const key of Object.keys(rules) as K[]) {
    const rule = rules[key], free = (test: (one: (typeof read)[number]) => boolean) => read.flatMap((one, i) => (!used.has(i) && one.words.length && test(one) ? [i] : []));
    let hits: number[] = [];
    for (const name of rule.names) { hits = free(one => one.words.join("") === name); if (hits.length) break; }
    if (!hits.length) for (const words of rule.has ?? []) { hits = free(one => words.every(word => one.words.includes(word)) && !(rule.not ?? []).some(word => one.words.includes(word))); if (hits.length) break; }
    if (hits.length > 1) twice.push(key);
    if (hits.length === 1) { at[key] = { column: hits[0], unit: read[hits[0]].unit }; used.add(hits[0]); }
  }
  return { at, twice };
}

export const MOST_ROWS = 5000;
export type CourierFile<K extends string> = Found<K> & { rows: string[][]; /** Lines above the headings: "Processed date, 28 Dec 2026". */ above: string[][] };
/** Null: not a CSV file Threadflo can read, or no heading in its first 20 lines names a waybill. */
export function readCourierFile<K extends string>(text: string, rules: Record<K | "waybill", ColumnRule>): CourierFile<K | "waybill"> | { problem: "excel" | "unreadable" | "no_waybill" | "too_long" } {
  if (/^PK\u0003\u0004/.test(text) || /^\u00d0\u00cf/.test(text)) return { problem: "excel" };
  let grid: string[][];
  try {
    const sheet = parseCsv(text), width = sheet.headers.length;
    grid = [sheet.headers.map(one => one.text), ...sheet.rows.map(row => { const line = Array<string>(Math.max(width, (row.cells.at(-1)?.col ?? -1) + 1)).fill(""); for (const cell of row.cells) line[cell.col] = (cell.raw ?? "").trim(); return line; })];
  } catch { return { problem: "unreadable" }; }
  const top = grid.slice(0, 20).findIndex(row => row.filter(Boolean).length > 1 && "waybill" in columns(row, { waybill: rules.waybill }).at);
  if (top < 0) return { problem: "no_waybill" };
  if (grid.length - top - 1 > MOST_ROWS) return { problem: "too_long" };
  return { ...columns(grid[top], rules), rows: grid.slice(top + 1), above: grid.slice(0, top) };
}

/** What a spreadsheet program does to a long number: 1.23457E+13. The real number is gone from the file. */
export const cutShort = (cell: string) => /^\d+(?:\.\d+)?e\+?\d+$/i.test(cell);
/** A waybill number, or null. Also as ="1234…" or '1234…, two ways an export keeps a spreadsheet from changing it. */
export function waybillCell(cell: string) {
  const value = cell.replace(/^=?"?'?|"$/g, "").replace(/\s+/g, "");
  return /^\d{8,30}$/.test(value) ? value : null;
}
/** Rupees, or null. "₹1,498.00", "+₹175.22", "-20", also with something after the amount when it is marked as rupees. */
export function moneyCell(cell: string) {
  const text = cell.replace(/,/g, "").replace(/[−–]/g, "-").trim(), plain = /^([+-]?)\s*(\d{1,10}(?:\.\d+)?)$/.exec(text) ?? /([+-]?)\s*(?:₹|rs\.?|inr)\s*(\d{1,10}(?:\.\d+)?)/i.exec(text);
  return plain ? Math.round(Number(plain[2]) * 100) / 100 * (plain[1] === "-" ? -1 : 1) : null;
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** A day, as the middle of that day in India, or null. Written year first, or day first as India writes it (05/12 is 5 December), or with the month's name. */
export function dayCell(cell: string): string | null {
  const text = cell.trim(), iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/.exec(text), own = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/.exec(text), named = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3})[a-z]*[\s,-]+(\d{4}|\d{2})(?!\d)/i.exec(text);
  const [y, m, d] = iso ? [iso[1], Number(iso[2]), iso[3]] : own ? [own[3], Number(own[2]), own[1]] : named ? [named[3], MONTHS.indexOf(named[2].toLowerCase()) + 1, named[1]] : ["", 0, ""];
  if (!y) return null;
  const year = y.length === 2 ? 2000 + Number(y) : Number(y), at = new Date(Date.UTC(year, m - 1, Number(d), 6, 30));
  return at.getUTCFullYear() === year && at.getUTCMonth() === m - 1 && at.getUTCDate() === Number(d) ? at.toISOString() : null;
}
/** The number in a weight cell and the unit beside it: "500 g", "1.5kg", "500 g dead wt". */
export function weightCell(cell: string): { value: number; unit: "kg" | "g" | null } | null {
  const found = /^(\d+(?:\.\d+)?)\s*(kgs?|gms?|grams?|g)?(?![\w.])/i.exec(cell.replace(/,/g, "").trim());
  return found ? { value: Number(found[1]), unit: found[2] ? (/^k/i.test(found[2]) ? "kg" : "g") : null } : null;
}
export const lastFour = (value: string) => value.slice(-4);
