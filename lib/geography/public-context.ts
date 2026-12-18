/**
 * Small official tables that give state-level context:
 * - HCES 2023-24 average monthly per-capita consumption expenditure (MPCE) by state, rural and urban.
 * - Holiday and festival calendars (national lists, with room for state lists).
 *
 * Both describe states or the country, never districts or people. A district
 * reading built from them is labelled as a state figure carried down.
 */
import { parseCsv } from "../threadflo/csv";
import { normalizePlace, normalizeState } from "./india-pin";
import type { DatasetSource } from "./census2011";

export type StateSpending = { state: string; rural: number; urban: number; ruralImputed: number | null; urbanImputed: number | null };

export function importHces(source: DatasetSource, csv: string) {
  const rows = parseCsv(csv);
  if (!rows.length || !["state", "rural_mpce", "urban_mpce"].every((c) => c in rows[0])) throw new Error("HCES table needs state, rural_mpce and urban_mpce columns.");
  const states: Record<string, StateSpending> = {};
  const rejected: { row: number; reason: string }[] = [];
  rows.forEach((r, i) => {
    const rural = Number(r.rural_mpce), urban = Number(r.urban_mpce);
    const state = normalizeState(r.state);
    if (!state || !(rural > 0) || !(urban > 0)) { rejected.push({ row: i + 2, reason: "missing state or MPCE" }); return; }
    const opt = (v?: string) => (v && Number(v) > 0 ? Number(v) : null);
    states[state] = { state, rural, urban, ruralImputed: opt(r.rural_mpce_imputed), urbanImputed: opt(r.urban_mpce_imputed) };
  });
  return { source, report: { rows: rows.length, states: Object.keys(states).length, rejected }, states };
}

/**
 * State MPCE weighted by a district's urban share. This is a state figure
 * carried down to a district, not a district measurement, and the urban share
 * itself is from 2011.
 */
export function spendingContext(states: Record<string, StateSpending>, state: string, urbanShare: number | null) {
  const s = states[normalizeState(state)];
  if (!s) return null;
  if (urbanShare === null) return { state: s.state, rural: s.rural, urban: s.urban, weighted: null, note: "State averages only; no urban share to weight them." };
  const weighted = Math.round(s.rural * (1 - urbanShare) + s.urban * urbanShare);
  return { state: s.state, rural: s.rural, urban: s.urban, weighted, note: "State rural and urban averages weighted by the district's 2011 urban share. Not measured for the district." };
}

export type CalendarEvent = { date: string; name: string; scope: "national" | "state"; states: string[]; kind: string };

export function importCalendar(csv: string) {
  const rows = parseCsv(csv);
  if (!rows.length || !["date", "name", "scope"].every((c) => c in rows[0])) throw new Error("Calendar needs date, name and scope columns.");
  const events: CalendarEvent[] = [];
  const rejected: { row: number; reason: string }[] = [];
  rows.forEach((r, i) => {
    const t = Date.parse(`${r.date}T00:00:00Z`);
    // Round-trip so that impossible dates such as 30 February are rejected.
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(r.date) && !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === r.date;
    const scope = r.scope === "state" ? "state" : r.scope === "national" ? "national" : null;
    const states = (r.states ?? "").split(/[;|]/).map(normalizeState).filter(Boolean);
    if (!ok || !r.name || !scope || (scope === "state" && !states.length)) { rejected.push({ row: i + 2, reason: "bad date, name, scope or missing states for a state holiday" }); return; }
    events.push({ date: r.date, name: r.name, scope, states, kind: r.kind || "holiday" });
  });
  events.sort((a, b) => a.date.localeCompare(b.date));
  return { events, rejected };
}

/** Events that apply to a state between two ISO dates (inclusive). */
export function eventsFor(events: CalendarEvent[], state: string, from: string, to: string) {
  const S = normalizeState(state);
  return events.filter((e) => e.date >= from && e.date <= to && (e.scope === "national" || e.states.includes(S)));
}

/**
 * District counts of mapped places (e.g. from Overture Maps, counted by
 * scripts/geography-overture-places.py). Keys match the PIN directory's
 * current district labels: "district:STATE|DISTRICT".
 */
export function importPlaceCounts(csv: string) {
  const rows = parseCsv(csv);
  if (!rows.length || !["district", "state", "places", "apparel"].every((c) => c in rows[0])) throw new Error("Place counts need district, state, places and apparel columns.");
  const out: Record<string, { places: number; apparel: number; malls: number; assignedWithinKm: number }> = {};
  for (const r of rows) {
    const d = normalizePlace(r.district), s = normalizeState(r.state);
    if (!d || !s) continue;
    const k = `district:${s}|${d}`;
    const prev = out[k] ?? { places: 0, apparel: 0, malls: 0, assignedWithinKm: Number(r.assigned_within_km) || 0 };
    out[k] = { ...prev, places: prev.places + (Number(r.places) || 0), apparel: prev.apparel + (Number(r.apparel) || 0), malls: prev.malls + (Number(r.malls) || 0) };
  }
  return out;
}
