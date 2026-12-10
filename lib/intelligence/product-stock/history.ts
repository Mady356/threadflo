import { dateAdd } from "../reports";
import type { Day } from "./forecast";

const DAY = 86400000;
export type StockSample = { id: string; available: number | null; observed_at: string; known_at: string; coverage: "reconciled" | "point" | "unknown" };
export type Transition = { id: string | number; tx: string | number; stock_id: string; delta: number; recorded_at: string };
export type RecordedDay = { id: string; day: string; known_at: string; evidence: DayEvidence };
export type DayEvidence = Omit<Day, "knownAt"> & {
  closingAvailable: number | null; sourceIds: string[]; reconciliation: "reconciled" | "point_only" | "unknown"; version: "stock-observation-v2" | "stock-observation-v3";
};

function sumAt(opening: number, events: Transition[]) {
  const grouped = new Map<string, number>();
  for (const event of events) grouped.set(String(event.tx), (grouped.get(String(event.tx)) ?? 0) + Number(event.delta));
  let balance = opening;
  const balances = [opening];
  for (const delta of grouped.values()) { balance += delta; balances.push(balance); }
  return balances;
}

/** Archived V2 calculation, retained for regression comparison only. */
export function deriveAvailability(input: { from: string; to: string; samples: StockSample[]; changes: Transition[]; coherent: boolean;
  sales: Map<string, { sold: number; ids: string[] }>; missingSaleDays: Set<string> }): DayEvidence[] {
  const anchors = [...input.samples].sort((a, b) => a.observed_at.localeCompare(b.observed_at));
  const distinct = [...new Map(input.changes.map(event => [String(event.id), event])).values()]
    .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at) || Number(a.id) - Number(b.id));
  const output: DayEvidence[] = [];
  for (let date = input.from; date < input.to; date = dateAdd(date, 1)) {
    const begin = Date.parse(date), end = begin + DAY;
    const known = input.sales.get(date);
    const sold = input.missingSaleDays.has(date) ? null : known?.sold ?? 0;
    const first = anchors.findLast(sample => Date.parse(sample.observed_at) <= begin);
    const last = anchors.find(sample => Date.parse(sample.observed_at) >= end);
    const points = anchors.filter(sample => {
      const time = Date.parse(sample.observed_at);
      return time >= begin && time < end && sample.available !== null && sample.coverage !== "unknown";
    });
    if (!first && !last && !points.length) continue;
    const windowStart = first ? Date.parse(first.observed_at) : begin;
    const windowEnd = last ? Date.parse(last.observed_at) : end;
    const events = distinct.filter(event => Date.parse(event.recorded_at) > windowStart && Date.parse(event.recorded_at) <= windowEnd);
    const unclassified = (): DayEvidence => ({ date, sold, availability: points.some(p => Number(p.available) === 0) ? "partial" : "unknown",
      closingAvailable: null, sourceIds: [...points.map(p => p.id), ...(known?.ids ?? [])].slice(0, 50),
      reconciliation: points.length ? "point_only" : "unknown", version: "stock-observation-v2" });
    if (!input.coherent || !first || !last || first.available === null || last.available === null ||
      first.coverage !== "reconciled" || last.coverage !== "reconciled" || windowEnd - windowStart > 3 * DAY ||
      anchors.some(sample => sample.coverage === "unknown" && Date.parse(sample.observed_at) > windowStart && Date.parse(sample.observed_at) < windowEnd)) {
      output.push(unclassified()); continue;
    }
    const opening = sumAt(Number(first.available), events.filter(event => Date.parse(event.recorded_at) < begin)).at(-1)!;
    const during = sumAt(opening, events.filter(event => Date.parse(event.recorded_at) >= begin && Date.parse(event.recorded_at) < end));
    const audited = sumAt(Number(first.available), events);
    if (audited.some(n => n < -1e-8) || Math.abs(audited.at(-1)! - Number(last.available)) > 1e-8) {
      output.push(unclassified()); continue;
    }
    const positive = during.some(n => n > 1e-8);
    const zero = during.some(n => n <= 1e-8);
    output.push({ date, sold, openingAvailable: opening, closingAvailable: during.at(-1)!,
      availability: positive && zero ? "partial" : positive ? "available" : "unavailable",
      sourceIds: [first.id, last.id, ...events.map(event => String(event.id)), ...(known?.ids ?? [])].slice(0, 50),
      reconciliation: "reconciled", version: "stock-observation-v2" });
  }
  return output;
}

/**
 * Production V3 source. A committed point can establish that an item was out at
 * an instant. It cannot establish opening, closing, or continuous availability.
 * V2 write-stamped deltas and anchors are retained for review only.
 */
export function summarizeCommittedPoints(input: { from: string; to: string; samples: StockSample[];
  sales: Map<string, { sold: number; ids: string[] }>; missingSaleDays: Set<string> }): DayEvidence[] {
  const byDay = new Map<string, StockSample[]>();
  for (const sample of input.samples) {
    if (sample.coverage !== "point" || sample.available === null) continue;
    const time = Date.parse(sample.observed_at);
    if (!Number.isFinite(time)) continue;
    const date = new Date(time).toISOString().slice(0, 10);
    if (date < input.from || date >= input.to) continue;
    const sameDay = byDay.get(date) ?? [];
    sameDay.push(sample);
    byDay.set(date, sameDay);
  }
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, points]) => {
    const sale = input.sales.get(date);
    const ordered = [...points].sort((a, b) => a.observed_at.localeCompare(b.observed_at) || a.id.localeCompare(b.id));
    return { date, sold: input.missingSaleDays.has(date) ? null : sale?.sold ?? 0,
      availability: ordered.some(sample => Number(sample.available) === 0) ? "partial" : "unknown", closingAvailable: null,
      sourceIds: [...ordered.map(point => point.id), ...(sale?.ids ?? [])].slice(0, 50),
      reconciliation: "point_only", version: "stock-observation-v3" };
  });
}
