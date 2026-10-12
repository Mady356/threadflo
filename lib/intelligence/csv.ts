import type { ReportResult } from "./reports";

/** Neutralise spreadsheet formulas (CSV injection) and quote every cell. */
export function csvCell(value: unknown) {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^\s*[=+\-@\t\r|]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(",");

/**
 * Export the exact saved snapshot: metadata, the aggregate groups and every
 * contributing record retained with it. Nothing is recalculated here.
 */
export function reportCsv(r: ReportResult, branch: string) {
  const lines: string[] = [];
  const meta: [string, unknown][] = [
    ["Report", r.title],
    ["Branch", branch],
    ["Measure", r.measure],
    ["Period", ["stock", "jobs", "payments"].includes(r.definition.kind) ? "Current snapshot" : `${r.from} to ${r.to}`],
    ["Comparison", r.previous === null ? "None" : `${r.previousFrom} to ${r.previousTo}`],
    ["Reporting timezone", r.timezone],
    ["As of", r.asOf],
    ["Definition version", r.definition.version],
    ["Calculation rules", r.rules || "recorded-v2"],
    ["Snapshot ID", r.id],
    ["Total", r.total === null ? "Not available" : r.total],
    ["Previous total", r.previous ?? ""],
    ["Change %", r.change ?? ""],
    ["Distinct records", r.count],
    ["Contributing rows", r.sourceCount],
    ["Filters", (r.filters || []).join("; ")],
    ["How counted", r.how],
    ["Coverage warnings", r.warnings.join(" | ")],
  ];
  lines.push(csvRow(["Field", "Value"]));
  for (const row of meta) lines.push(csvRow(row));
  if (r.groups.length) {
    lines.push("");
    lines.push(csvRow(["Group", "Current", "Previous"]));
    for (const g of r.groups) lines.push(csvRow([g.label, g.total, g.previous ?? ""]));
  }
  lines.push("");
  lines.push(csvRow(["Record", "Record ID", "Date", "Group", "Amount", "Quantity", "Unit", "Detail", "Since", "Due", "Link"]));
  for (const s of r.sources)
    lines.push(csvRow([s.label, s.id, s.date ?? "", s.group, s.amount ?? "", s.quantity ?? "", s.unit ?? "", s.detail ?? "", s.since ?? "", s.due ?? "", s.href]));
  return "﻿" + lines.join("\r\n") + "\r\n";
}
