/**
 * What came back from the pieces of one item sold in the last 180 days.
 *
 * One basis for both counts: the pieces on this branch's confirmed sales in the
 * window, and how many of those same pieces were returned. An exchange counts as
 * came back, whatever the customer took instead; the replacement is its own sale.
 * Unposted returns and drafts are never counted. No percentage is ever made.
 * Server only (the counting uses node:crypto): screens import only the types.
 */
import { analyzeReturns, type Case, type Result, type ReturnRecord, type SoldCell } from "@/lib/intelligence/returns-insight/engine";
import type { Cluster } from "@/lib/intelligence/returns-insight/taxonomy";
import { addCalendarDays, businessToday, isCalendarDate } from "@/lib/threadflo/business-calendar";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";

const DAYS = 180, MOST_ROWS = 6, MOST_REASON = 80;

export type SoldLine = {
  id: string; saleDate: string; unit: string | null; quantity: number; returned: number;
  colour: string | null; size: string | null;
  /** Read only to keep the name off the screen. */
  customer: string | null;
};
export type ReturnedLine = { id: string; lineId: string; quantity: number; status: string; reason: string | null; reference: string | null; at: string };
export type ItemReturnsView = {
  detail: string;
  sold: string;
  cameBack: string;
  rows: { reason: string; detail: string; value: string }[];
  /** Said only when there are more reasons than rows. */
  more: string | null;
  suggestion: { title: string; message: string } | null;
};

export const returnsWindowStart = (today = businessToday()) => addCalendarDays(today, -DAYS + 1);

const count = (value: number) => value.toLocaleString("en-IN");
const pcs = (value: number) => `${count(value)} ${value === 1 ? "pc" : "pcs"}`;
const letters = /[\p{L}\p{M}]+/gu;

/** The reason as written, without the customer's name, a phone number or an email address. */
export function plainReason(text: string | null, customer: string | null): string {
  const written = String(text || "").normalize("NFKC").replace(/[\p{C}\p{Z}]+/gu, " ").trim();
  if (!written) return "No reason written";
  const names: string[] = /^walk[- ]?in/i.test(customer || "") ? [] : (String(customer || "").normalize("NFKC").toLowerCase().match(letters) || []);
  const safe = written
    .replace(/\S+@\S+/g, " ")
    .replace(/\+?\p{Nd}(?:[\s().-]*\p{Nd}){6,}/gu, " ")
    .replace(letters, (word) => (names.includes(word.toLowerCase()) ? "" : word))
    .replace(/\(\s*\)/g, " ").replace(/\s+/g, " ").replace(/^[\s,.:;-]+|[\s,:;-]+$/g, "");
  if (!/[\p{L}\p{N}]/u.test(safe)) return "Reason is on the return";
  const short = safe.length > MOST_REASON ? `${safe.slice(0, MOST_REASON).trimEnd()}…` : safe;
  return short[0].toUpperCase() + short.slice(1);
}

const WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (value: number) => WORDS[value] || count(value);
const ADVICE: Partial<Record<Cluster, [title: string, message: string]>> = {
  size_runs_small: ["Check the size chart", "were too small"],
  size_runs_large: ["Check the size chart", "were too big"],
  colour_differs_from_photo: ["Check the photo and colour name", "came back for the colour"],
  fabric_feel: ["Check the fabric", "came back for the fabric"],
  stitching_defect: ["Check the stitching", "came back for the stitching"],
  damaged_in_transit: ["Check the packing", "were damaged on the way"],
};

function suggestion(found: Case | undefined, rates: Result["rates"]): ItemReturnsView["suggestion"] {
  const advice = found && ADVICE[found.cluster];
  if (!advice) return null;
  const { citing, customerReturnUnits: all } = found.counts;
  const row = rates.find((rate) => rate.level === found.level && rate.key === found.subject);
  const where = [row?.colourway, row?.size && `size ${row.size}`].filter(Boolean).join(", ");
  const share = citing === all ? `All ${word(all)}` : `${word(citing)[0].toUpperCase()}${word(citing).slice(1)} of ${word(all)}`;
  return { title: advice[0], message: `${share}${where ? ` in ${where}` : ""} ${advice[1]}.` };
}

const variant = (value: string | null) => String(value || "").trim().slice(0, 40) || null;

export function itemReturns(input: { business: string; item: string; lines: SoldLine[]; returns: ReturnedLine[]; now?: Date }): ItemReturnsView | null {
  const now = input.now ?? new Date(), today = businessToday(null, now), from = returnsWindowStart(today);
  if (input.lines.some((line) => !isCalendarDate(line.saleDate))) return null; // A sale without a date cannot be placed in the window.
  // Metres are never added to pieces.
  const lines = input.lines.filter((line) => quantityUnit(line.unit) === "pcs" && line.saleDate >= from && line.saleDate <= today)
    .map((line) => ({ ...line, colour: variant(line.colour), size: variant(line.size) }));
  const byLine = new Map(lines.map((line) => [line.id, line]));
  const returns = input.returns.filter((row) => row.status === "posted" && byLine.has(row.lineId));
  // The invoice line and its returns must tell the same story, or nothing is said.
  if (lines.some((line) => returns.reduce((sum, row) => sum + (row.lineId === line.id ? row.quantity : 0), 0) !== line.returned)) return null;

  const cells = new Map<string, SoldCell>();
  for (const line of lines) {
    const key = JSON.stringify([line.colour, line.size]), cell = cells.get(key);
    if (cell) cell.sold = (cell.sold ?? 0) + line.quantity;
    else cells.set(key, { design: input.item, colourway: line.colour, size: line.size, channel: "store", sold: line.quantity, ref: { source: "sales", record: key } });
  }
  const result = analyzeReturns({
    business: input.business, asOf: now.toISOString(), window: { from, to: today },
    salesCoverage: "complete", returnsCoverage: "complete", sold: [...cells.values()],
    returns: returns.map((row): ReturnRecord => {
      const line = byLine.get(row.lineId)!;
      return {
        id: row.id, design: input.item, colourway: line.colour, size: line.size, channel: "store", quantity: row.quantity,
        kind: "customer_return", source: "staff_entry", text: row.reason, receipt: "received", inspection: "not_inspected",
        ref: { source: "sales_returns", record: row.id },
      };
    }),
  });
  const total = result.rates.find((row) => row.level === "design");
  if (result.status !== "ok" || result.excluded.length || result.unmatchedReturns.length || !total?.soldUnits || !total.customerReturnUnits) return null;

  const groups = new Map<string, { reason: string; variant: string; quantity: number; references: string[] }>();
  for (const row of [...returns].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))) {
    const line = byLine.get(row.lineId)!, reason = plainReason(row.reason, line.customer);
    const name = [line.colour, line.size].filter(Boolean).join(" / "), key = JSON.stringify([reason.toLowerCase(), name]);
    const group = groups.get(key) || { reason, variant: name, quantity: 0, references: [] };
    group.quantity += row.quantity;
    if (row.reference && !group.references.includes(row.reference)) group.references.push(row.reference);
    groups.set(key, group);
  }
  const reasons = [...groups.values()].sort((a, b) => b.quantity - a.quantity);
  return {
    detail: `${count(total.customerReturnUnits)} of ${count(total.soldUnits)} sold came back`,
    sold: pcs(total.soldUnits), cameBack: pcs(total.customerReturnUnits),
    rows: reasons.slice(0, MOST_ROWS).map((group) => ({
      reason: group.reason, value: pcs(group.quantity),
      detail: [group.variant, group.references.slice(0, 3).join(", "), group.references.length > 3 ? `${group.references.length - 3} more` : ""].filter(Boolean).join(" · "),
    })),
    more: reasons.length > MOST_ROWS ? `Showing ${MOST_ROWS} of ${count(reasons.length)} reasons.` : null,
    suggestion: suggestion(result.cases.find((row) => row.proposal && ADVICE[row.cluster]), result.rates),
  };
}
