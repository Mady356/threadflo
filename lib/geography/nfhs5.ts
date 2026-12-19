/**
 * NFHS-5 (2019-21) district factsheet importer.
 *
 * NFHS-5 is the newest free district-level household survey for India. It
 * covers 707 districts as they were in 2019-21, so it reaches many districts
 * that Census 2011 cannot. Its district figures are survey estimates (about
 * 900 households per district) and carry sampling error.
 *
 * Two community conversions of the official PDF factsheets are accepted:
 * - "long" with census codes: State, ST_CEN_CD, District, DT_CEN_CD, Indicator, NFHS 5, NFHS 4
 * - "long" with notes: State, District, Indicator, NFHS-5, NFHS-4, NFHS-5-note
 * Neither is official, so every import is labelled as a mirror.
 */
import { createHash } from "node:crypto";
import { parseCsv } from "../threadflo/csv";
import { normalizePlace, normalizeState } from "./india-pin";
import { censusKey, type DatasetSource } from "./census2011";

/** The indicators kept, chosen for commercial relevance. Shares are 0–1; sexRatio is females per 1,000 males. */
export const NFHS_INDICATORS = {
  electricity: { label: "Population in households with electricity", match: /population living in households with electricity/ },
  improvedSanitation: { label: "Population using improved sanitation", match: /improved sanitation facility/ },
  cleanCookingFuel: { label: "Households using clean cooking fuel", match: /households using clean fuel for cooking/ },
  healthInsurance: { label: "Households with health insurance cover", match: /covered (under|by) a health (insurance|scheme)/ },
  women10YearsSchooling: { label: "Women with 10+ years of schooling", match: /women with 10 or more years of schooling/ },
  womenLiterate: { label: "Women who are literate", match: /^women who are literate/ },
  populationUnder15: { label: "Population under 15", match: /population below age 15/ },
  sexRatio: { label: "Sex ratio (females per 1,000 males)", match: /^sex ratio of the total population/ },
} as const;
export type NfhsIndicator = keyof typeof NFHS_INDICATORS;

export type NfhsValue = { nfhs5: number | null; nfhs4: number | null; smallSample: boolean };

export type NfhsDistrict = {
  /** e.g. "nfhs5:RAJASTHAN|BARMER". */
  key: string;
  name: string;
  state: string;
  /** Census 2011 district this row corresponds to, when the source gives one. */
  census2011Key: string | null;
  indicators: Partial<Record<NfhsIndicator, NfhsValue>>;
  /** Every indicator in the source, by cleaned label (shares as published, in percent; only with { all: true }). */
  allIndicators?: Record<string, NfhsValue>;
};

export type NfhsImport = {
  source: DatasetSource;
  report: { sha256: string; rows: number; districts: number; withCensusCode: number; indicatorsFound: NfhsIndicator[]; smallSampleValues: number; rejected: { row: number; reason: string }[] };
  districts: Record<string, NfhsDistrict>;
};

/**
 * First Census 2011 district code of each 2011 state. District codes are
 * contiguous within a state, so a within-state serial maps to the national code.
 */
export const FIRST_DISTRICT_2011: Record<string, number> = {
  "01": 1, "02": 23, "03": 35, "04": 55, "05": 56, "06": 69, "07": 90, "08": 99, "09": 132, "10": 203, "11": 241,
  "12": 245, "13": 261, "14": 272, "15": 281, "16": 289, "17": 293, "18": 300, "19": 327, "20": 346, "21": 370,
  "22": 400, "23": 418, "24": 468, "25": 494, "26": 496, "27": 497, "28": 532, "29": 555, "30": 585, "31": 587,
  "32": 588, "33": 602, "34": 634, "35": 638,
};
const LAST_DISTRICT_2011 = 640;

/** State code used by the source → 2011 state code (Telangana and Ladakh were part of other states in 2011). */
const STATE_CODE_TO_2011: Record<string, string> = { "36": "28", "37": "01", "38": "26" };

/** Census 2011 key for a national district code (1–640). */
export function censusKeyForNationalCode(code: number): string | null {
  if (!Number.isInteger(code) || code < 1 || code > LAST_DISTRICT_2011) return null;
  let state: string | null = null;
  for (const [s, first] of Object.entries(FIRST_DISTRICT_2011)) if (code >= first && (!state || first > FIRST_DISTRICT_2011[state])) state = s;
  return state ? censusKey(state, String(code)) : null;
}

/** Census 2011 key from a state code and a within-state serial, as some NFHS conversions record it. */
export function censusKeyFromSerial(stateCode: string, serial: string): string | null {
  const s = STATE_CODE_TO_2011[stateCode.trim()] ?? stateCode.trim().padStart(2, "0");
  const n = Number(serial);
  if (!FIRST_DISTRICT_2011[s] || !Number.isInteger(n) || n < 1) return null;
  const code = FIRST_DISTRICT_2011[s] + n - 1;
  const next = Object.values(FIRST_DISTRICT_2011).filter((f) => f > FIRST_DISTRICT_2011[s]).sort((a, b) => a - b)[0] ?? LAST_DISTRICT_2011 + 1;
  return code < next ? censusKey(s, String(code)) : null;
}

const cleanIndicator = (s: string) => s.toLowerCase().replace(/^\s*\d+\.\s*/, "").replace(/\s+/g, " ").replace(/(\D)\d+(\s*\()/, "$1$2").trim();

function parseValue(v: string | undefined) {
  const t = String(v ?? "").trim();
  if (!t || t === "*" || t.toLowerCase() === "na") return { value: null, smallSample: false };
  const small = /^\(.*\)$/.test(t);
  const n = Number(t.replace(/[(),]/g, ""));
  return { value: Number.isFinite(n) ? n : null, smallSample: small };
}

export function importNfhs5(source: DatasetSource, csv: string, opts: { all?: boolean } = {}): NfhsImport {
  // One conversion has both "District" and "DISTRICT" (a name_serial label); headers are case-insensitive here, so rename repeats.
  const text = csv.replace(/^\uFEFF/, "");
  const nl = text.indexOf("\n");
  const seen = new Map<string, number>();
  const header = (nl < 0 ? text : text.slice(0, nl)).split(",").map((h) => {
    const k = h.trim().toLowerCase(), n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n > 1 ? `${h.trim()}_${n}` : h;
  }).join(",");
  const rows = parseCsv(nl < 0 ? header : header + text.slice(nl));
  const first = rows[0] ?? {};
  const col = (...names: string[]) => names.find((n) => n in first);
  const cState = col("state"), cDistrict = col("district"), cIndicator = col("indicator");
  const c5 = col("nfhs 5", "nfhs-5"), c4 = col("nfhs 4", "nfhs-4");
  const cStateCode = col("st_cen_cd"), cDistCode = col("dt_cen_cd"), cNote5 = col("nfhs-5-note");
  if (!cState || !cDistrict || !cIndicator || !c5) throw new Error("NFHS file is empty or missing columns: need State, District, Indicator and an NFHS-5 value column.");

  const districts: Record<string, NfhsDistrict> = {};
  const rejected: { row: number; reason: string }[] = [];
  const found = new Set<NfhsIndicator>();
  let smallSampleValues = 0;
  rows.forEach((r, i) => {
    const state = normalizeState(r[cState]), name = normalizePlace(r[cDistrict]);
    if (!state || !name) { rejected.push({ row: i + 2, reason: "missing state or district" }); return; }
    const ind = cleanIndicator(r[cIndicator] ?? "");
    const id = (Object.keys(NFHS_INDICATORS) as NfhsIndicator[]).find((k) => NFHS_INDICATORS[k].match.test(ind));
    const key = `nfhs5:${state}|${name}`;
    const d = districts[key] ?? (districts[key] = { key, name, state, census2011Key: null, indicators: {} });
    if (!d.census2011Key && cStateCode && cDistCode && r[cDistCode]?.trim()) d.census2011Key = censusKeyFromSerial(r[cStateCode] ?? "", r[cDistCode]);
    const v5 = parseValue(r[c5]), v4 = parseValue(c4 ? r[c4] : undefined);
    if (opts.all && ind) (d.allIndicators ??= {})[ind] = { nfhs5: v5.value, nfhs4: v4.value, smallSample: v5.smallSample };
    if (!id) return;
    const smallSample = v5.smallSample || /25-49 unweighted/i.test(cNote5 ? r[cNote5] ?? "" : "");
    if (smallSample) smallSampleValues++;
    const scale = id === "sexRatio" ? 1 : 0.01;
    const sc = (x: number | null) => (x === null ? null : Math.round(x * scale * 10000) / 10000);
    d.indicators[id] = { nfhs5: sc(v5.value), nfhs4: sc(v4.value), smallSample };
    found.add(id);
  });
  const list = Object.values(districts);
  return {
    source,
    report: {
      sha256: createHash("sha256").update(csv).digest("hex"), rows: rows.length, districts: list.length,
      withCensusCode: list.filter((d) => d.census2011Key).length, indicatorsFound: [...found], smallSampleValues, rejected,
    },
    districts,
  };
}

export type NfhsJoinMethod = "exact_name" | "compact_name" | "via_census_2011" | "unmatched";
export type NfhsJoin = { to: NfhsDistrict | null; method: NfhsJoinMethod; confidence: "high" | "medium" | "low" | "none"; notes: string[] };

const compact = (s: string) => normalizePlace(s).replace(/ /g, "").replace(/DISTRICT$/, "");

/**
 * Join a current district label (from the PIN directory) to an NFHS-5 district.
 * Name matches inside the same state come first. Otherwise, if the caller can
 * map the label to a Census 2011 district, use the NFHS district recorded
 * against that code; that route is weaker, and weaker still when the 2011
 * match was itself only a parent district.
 */
export function makeNfhsJoin(nfhs: NfhsImport, censusJoin?: (district: string, state: string) => { to: { key: string } | null; confidence: string }) {
  const byName = new Map<string, NfhsDistrict[]>(), byCompact = new Map<string, NfhsDistrict[]>(), byCensus = new Map<string, NfhsDistrict[]>();
  const add = (m: Map<string, NfhsDistrict[]>, k: string, d: NfhsDistrict) => m.set(k, [...(m.get(k) ?? []), d]);
  for (const d of Object.values(nfhs.districts)) {
    add(byName, `${d.state}|${d.name}`, d);
    add(byCompact, `${d.state}|${compact(d.name)}`, d);
    if (d.census2011Key) add(byCensus, d.census2011Key, d);
  }
  return function join(district: string, state: string): NfhsJoin {
    const D = normalizePlace(district), S = normalizeState(state);
    const exact = byName.get(`${S}|${D}`) ?? [];
    if (exact.length === 1) return { to: exact[0], method: "exact_name", confidence: "high", notes: [] };
    const loose = byCompact.get(`${S}|${compact(D)}`) ?? [];
    if (loose.length === 1) return { to: loose[0], method: "compact_name", confidence: "medium", notes: [`Matched NFHS-5 "${loose[0].name}" ignoring spaces and punctuation.`] };
    const c = censusJoin?.(district, state);
    const viaCensus = c?.to ? byCensus.get(c.to.key) ?? [] : [];
    if (viaCensus.length === 1) {
      const conf = c!.confidence === "high" ? "medium" : "low";
      return { to: viaCensus[0], method: "via_census_2011", confidence: conf, notes: [`No NFHS-5 district named ${D}; used ${viaCensus[0].name}, which NFHS-5 records against the same 2011 district.`] };
    }
    if (viaCensus.length > 1) return { to: null, method: "unmatched", confidence: "none", notes: [`The 2011 district was split into ${viaCensus.length} NFHS-5 districts (${viaCensus.map((d) => d.name).join(", ")}); none can stand for ${D}.`] };
    return { to: null, method: "unmatched", confidence: "none", notes: ["No NFHS-5 district with this name; likely created after 2021."] };
  };
}

/**
 * The census codes in community conversions are not always right (the codes
 * for the 13 residual Andhra Pradesh districts point at Telangana districts in
 * one mirror). Keep a code only if the Census 2011 name agrees with the NFHS
 * name, or if that 2011 name is not itself another NFHS district (a rename such
 * as Allahabad → Prayagraj). Returns a copy; the input is not changed.
 */
export function checkCensusCodes(nfhs: NfhsImport, censusNames: Record<string, { name: string }>) {
  const nfhsNames = new Set(Object.values(nfhs.districts).map((d) => compact(d.name)));
  const nameAgrees = (d: NfhsDistrict) => {
    const c = d.census2011Key ? censusNames[d.census2011Key] : undefined;
    if (!c) return false;
    const a = compact(d.name), b = compact(c.name);
    return a === b || a.slice(0, 4) === b.slice(0, 4) || a.includes(b) || b.includes(a);
  };
  // A state where most codes disagree by name has a shifted code list: trust only name agreements there.
  const byState = new Map<string, { coded: number; agree: number }>();
  for (const d of Object.values(nfhs.districts)) if (d.census2011Key) {
    const t = byState.get(d.state) ?? { coded: 0, agree: 0 };
    t.coded++; if (nameAgrees(d)) t.agree++;
    byState.set(d.state, t);
  }
  const kept: string[] = [], dropped: { district: string; claimed: string; census: string | null }[] = [];
  const districts: Record<string, NfhsDistrict> = {};
  for (const d of Object.values(nfhs.districts)) {
    if (!d.census2011Key) { districts[d.key] = d; continue; }
    const c = censusNames[d.census2011Key];
    const t = byState.get(d.state)!;
    const shifted = t.agree * 2 < t.coded;
    const ok = !!c && (nameAgrees(d) || (!shifted && !nfhsNames.has(compact(c.name))));
    if (ok) { kept.push(d.key); districts[d.key] = d; }
    else { dropped.push({ district: d.key, claimed: d.census2011Key, census: c?.name ?? null }); districts[d.key] = { ...d, census2011Key: null }; }
  }
  return { nfhs: { ...nfhs, districts, report: { ...nfhs.report, withCensusCode: kept.length } }, kept: kept.length, dropped };
}
