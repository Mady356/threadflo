/**
 * Station weather → monthly seasonality profiles.
 *
 * Daily values come from NOAA's Global Surface Summary of the Day (GSOD),
 * public domain (CC0) on the AWS Open Data bucket `noaa-gsod-pds`
 * (<year>/<USAF><WBAN>.csv). Station locations and WMO numbers come from the
 * GHCN-Daily station list (`noaa-ghcn-pds/ghcnd-stations.txt`); an Indian
 * WMO station 43003 is GSOD file 43003099999.
 *
 * GHCN-Daily itself was tried first: for Indian stations it mostly omits
 * zero-rain days, so monthly rainfall cannot be told apart from missing data.
 * GSOD reports nearly every day, with 99.99 marking missing rainfall.
 */
import { createHash } from "node:crypto";

export type Station = { id: string; lat: number; lon: number; elevationM: number | null; name: string; wmoId: string | null };

export type MonthProfile = {
  month: number; // 1–12
  /** Mean daily maximum / minimum, °C. */
  tmaxC: number | null;
  tminC: number | null;
  /** Mean monthly rainfall, mm, from station-months with ≥ 80% of days reported. */
  rainMm: number | null;
  /** Mean number of days with ≥ 2.5 mm rain (IMD "rainy day"), same months. */
  rainyDays: number | null;
  /** Share of calendar days in the window with a usable value. */
  coverage: { temperature: number; rain: number };
  /** Years that contributed a complete-enough rainfall month. */
  rainYears: number;
};

export type StationClimate = {
  station: Station;
  gsodId: string;
  window: { from: number; to: number };
  inputSha256: string;
  daysRead: number;
  /** Days whose rain was counted as 0 because no precipitation was reported at all (GSOD attribute "I"). */
  daysRainInferredZero: number;
  months: MonthProfile[];
  annualRainMm: number | null;
  /** Months with at least 10% of annual rainfall. */
  wetMonths: number[];
  hottestMonth: number | null;
  limitations: string[];
};

/** Parse ghcnd-stations.txt (fixed width). Used for station locations and WMO numbers. */
export function parseStations(text: string, idPrefix = ""): Station[] {
  return text.split(/\r?\n/).filter((l) => l.length >= 71 && l.startsWith(idPrefix)).map((l) => {
    const elevation = Number(l.slice(31, 37));
    return {
      id: l.slice(0, 11).trim(), lat: Number(l.slice(12, 20)), lon: Number(l.slice(21, 30)),
      elevationM: Number.isFinite(elevation) && elevation > -999 ? elevation : null,
      name: l.slice(41, 71).trim(), wmoId: l.slice(80, 85).trim() || null,
    };
  });
}

export const gsodIdForWmo = (wmo: string) => `${wmo.padStart(5, "0")}099999`;

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const fToC = (f: number) => ((f - 32) * 5) / 9;

/** Split a GSOD CSV line (all fields quoted). */
function cells(line: string) {
  return line.split('","').map((c) => c.replace(/^"|"$/g, "").trim());
}

/**
 * @param yearlyCsv GSOD CSV text, one string per station-year
 */
export function stationClimate(station: Station, yearlyCsv: string[], window: { from: number; to: number }): StationClimate {
  const gsodId = station.wmoId ? gsodIdForWmo(station.wmoId) : station.id;
  type Cell = { tmax: number[]; tmin: number[]; prcp: number[]; days: Set<string>; inferredDry: number };
  const byMonth = new Map<string, Cell>();
  let daysRead = 0, inferredDry = 0;
  for (const text of yearlyCsv) {
    const lines = text.split(/\r?\n/).filter(Boolean);
    const head = cells(lines.shift() ?? "");
    const at = (name: string) => head.indexOf(name);
    const [iStation, iDate, iMax, iMin, iPrcp, iPrcpAttr] = ["STATION", "DATE", "MAX", "MIN", "PRCP", "PRCP_ATTRIBUTES"].map(at);
    if ([iStation, iDate, iMax, iMin, iPrcp].some((i) => i < 0)) throw new Error("Not a GSOD CSV: missing STATION, DATE, MAX, MIN or PRCP.");
    for (const line of lines) {
      const c = cells(line);
      if (c[iStation] !== gsodId) continue;
      const [y, m] = c[iDate].split("-").map(Number);
      if (y < window.from || y > window.to) continue;
      daysRead++;
      const key = `${y}-${m}`;
      const cell = byMonth.get(key) ?? { tmax: [], tmin: [], prcp: [], days: new Set(), inferredDry: 0 };
      cell.days.add(c[iDate]);
      const max = Number(c[iMax]), min = Number(c[iMin]), prcp = Number(c[iPrcp]);
      if (Number.isFinite(max) && max < 9999) cell.tmax.push(fToC(max));
      if (Number.isFinite(min) && min < 9999) cell.tmin.push(fToC(min));
      // 99.99 = missing. Attribute "I": no precipitation reported in any observation that day; counted as 0 but tracked.
      if (Number.isFinite(prcp) && prcp < 99) {
        cell.prcp.push(prcp * 25.4);
        if (iPrcpAttr >= 0 && c[iPrcpAttr] === "I") { cell.inferredDry++; inferredDry++; }
      }
      byMonth.set(key, cell);
    }
  }
  const years = window.to - window.from + 1;
  const months: MonthProfile[] = [];
  for (let m = 1; m <= 12; m++) {
    let possible = 0, nt = 0, np = 0; const tmax: number[] = [], tmin: number[] = [], rain: number[] = [], rainy: number[] = [];
    for (let y = window.from; y <= window.to; y++) {
      const days = daysIn(y, m); possible += days;
      const c = byMonth.get(`${y}-${m}`);
      if (!c) continue;
      nt += Math.min(c.tmax.length, c.tmin.length); np += c.prcp.length;
      tmax.push(...c.tmax); tmin.push(...c.tmin);
      if (c.prcp.length >= 0.8 * days) {
        const scale = days / c.prcp.length;
        rain.push(c.prcp.reduce((a, b) => a + b, 0) * scale);
        rainy.push(c.prcp.filter((p) => p >= 2.5).length * scale);
      }
    }
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    months.push({
      month: m,
      tmaxC: tmax.length ? round(mean(tmax)) : null,
      tminC: tmin.length ? round(mean(tmin)) : null,
      rainMm: rain.length ? round(mean(rain), 0) : null,
      rainyDays: rainy.length ? round(mean(rainy)) : null,
      coverage: { temperature: round(nt / possible, 2), rain: round(np / possible, 2) },
      rainYears: rain.length,
    });
  }
  const complete = months.every((m) => m.rainMm !== null);
  const annualRainMm = complete ? months.reduce((s, m) => s + m.rainMm!, 0) : null;
  const wetMonths = annualRainMm ? months.filter((m) => m.rainMm! >= 0.1 * annualRainMm).map((m) => m.month) : [];
  const withT = months.filter((m) => m.tmaxC !== null);
  const hottestMonth = withT.length ? withT.reduce((a, b) => (b.tmaxC! > a.tmaxC! ? b : a)).month : null;
  const limitations = [
    `One station (${station.name}) stands for the whole area; conditions vary within a district.`,
    `Averages over ${years} years (${window.from}–${window.to}); not a forecast.`,
    "GSOD rainfall can under-count when a station misses synoptic reports; treat totals as approximate.",
  ];
  if (daysRead && inferredDry / daysRead > 0.2) limitations.push(`${Math.round((inferredDry / daysRead) * 100)}% of days had no precipitation report at all and were counted as dry.`);
  const thin = months.filter((m) => m.rainYears < Math.ceil(years / 2)).map((m) => m.month);
  if (thin.length) limitations.push(`Rainfall for month(s) ${thin.join(", ")} rests on fewer than half the years in the window.`);
  const inputSha256 = createHash("sha256").update(yearlyCsv.join("\n")).digest("hex");
  return { station, gsodId, window, inputSha256, daysRead, daysRainInferredZero: inferredDry, months, annualRainMm, wetMonths, hottestMonth, limitations };
}

/** Great-circle distance in km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)));
}

export type StationMatch = { station: Station; distanceKm: number; confidence: "high" | "medium" | "low" };

/** Nearest station to a point. ≤ 25 km high, ≤ 75 km medium, otherwise low. */
export function nearestStation(point: { lat: number; lon: number }, stations: Station[]): StationMatch | null {
  let best: StationMatch | null = null;
  for (const s of stations) {
    const d = distanceKm(point, s);
    if (!best || d < best.distanceKm) best = { station: s, distanceKm: d, confidence: d <= 25 ? "high" : d <= 75 ? "medium" : "low" };
  }
  return best;
}
