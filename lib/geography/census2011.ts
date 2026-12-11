/**
 * Census of India 2011 district statistics.
 *
 * Reads the Primary Census Abstract (PCA) district totals and, optionally,
 * the Houselisting PCA (household amenities and assets, published as
 * percentages of households) and the A-1 area table. Column codes follow the
 * Office of the Registrar General's PCA files (No_HH, TOT_P, P_LIT …).
 *
 * Every figure is an area-level statistic for the 2011 district boundary.
 * Nothing here describes an individual customer.
 */
import { createHash } from "node:crypto";
import { parseCsv } from "../threadflo/csv";
import { normalizePlace } from "./india-pin";

export type DatasetSource = {
  provenance: "official" | "mirror" | "synthetic";
  title: string;
  publisher: string;
  sourceUrl?: string;
  officialUrl?: string;
  licence: string;
  vintage: string;
  retrievedAt: string | null;
  verification?: string;
  notes?: string;
};

export type CensusDistrict = {
  /** Stable key, e.g. "census2011:27-519". */
  key: string;
  stateCode: string;
  districtCode: string;
  name: string;
  state: string;
  households: number;
  population: number;
  /** Literates as a share of population aged 7+ (PCA definition). */
  literacyRate: number | null;
  /** Main + marginal workers as a share of population. */
  workerShare: number | null;
  areaSqKm: number | null;
  urbanPopulationShare: number | null;
  /** Shares of households (0–1) from the Houselisting PCA, when supplied. */
  households2011?: {
    electricityLighting: number | null;
    television: number | null;
    computerWithInternet: number | null;
    mobilePhone: number | null;
    twoWheeler: number | null;
    carJeepVan: number | null;
    noneOfListedAssets: number | null;
  };
};

export type CensusImport = {
  source: DatasetSource;
  report: { pcaSha256: string; hlpcaSha256: string | null; districts: number; withAssets: number; withArea: number; rejected: { row: number; reason: string }[] };
  districts: Record<string, CensusDistrict>;
};

/** Census 2011 state codes → state names as they were in 2011. */
export const STATES_2011: Record<string, string> = {
  "01": "JAMMU AND KASHMIR", "02": "HIMACHAL PRADESH", "03": "PUNJAB", "04": "CHANDIGARH", "05": "UTTARAKHAND",
  "06": "HARYANA", "07": "DELHI", "08": "RAJASTHAN", "09": "UTTAR PRADESH", "10": "BIHAR", "11": "SIKKIM",
  "12": "ARUNACHAL PRADESH", "13": "NAGALAND", "14": "MANIPUR", "15": "MIZORAM", "16": "TRIPURA", "17": "MEGHALAYA",
  "18": "ASSAM", "19": "WEST BENGAL", "20": "JHARKHAND", "21": "ODISHA", "22": "CHHATTISGARH", "23": "MADHYA PRADESH",
  "24": "GUJARAT", "25": "DAMAN AND DIU", "26": "DADRA AND NAGAR HAVELI", "27": "MAHARASHTRA", "28": "ANDHRA PRADESH",
  "29": "KARNATAKA", "30": "GOA", "31": "LAKSHADWEEP", "32": "KERALA", "33": "TAMIL NADU", "34": "PUDUCHERRY",
  "35": "ANDAMAN AND NICOBAR ISLANDS",
};

const num = (v: string | undefined) => {
  const n = Number(String(v ?? "").trim());
  return v !== undefined && String(v).trim() !== "" && Number.isFinite(n) ? n : null;
};
const share = (v: string | undefined) => { const n = num(v); return n === null ? null : Math.round(n * 10) / 1000; };
const ratio = (a: number | null, b: number | null) => (a === null || !b ? null : Math.round((a / b) * 1000) / 1000);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
export const censusKey = (stateCode: string, districtCode: string) => `census2011:${stateCode.padStart(2, "0")}-${districtCode.padStart(3, "0")}`;

/**
 * @param pcaCsv   PCA district totals (State, District, Level, Name, TRU, No_HH, TOT_P, P_06, P_LIT, TOT_WORK_P …)
 * @param hlpcaCsv Houselisting PCA district totals (percentages of households), optional
 * @param areaCsv  state_code,district_code,area_sqkm,urban_population (from table A-1), optional
 */
export function importCensus2011(source: DatasetSource, pcaCsv: string, hlpcaCsv?: string, areaCsv?: string): CensusImport {
  const rejected: { row: number; reason: string }[] = [];
  const districts: Record<string, CensusDistrict> = {};
  const pca = parseCsv(pcaCsv);
  const missing = ["state", "district", "level", "name", "no_hh", "tot_p"].filter((c) => pca.length && !(c in pca[0]));
  if (!pca.length || missing.length) throw new Error(`PCA file is empty or missing columns: ${missing.join(", ") || "all"}`);
  pca.forEach((row, i) => {
    const level = (row.level ?? "").toUpperCase(), tru = (row.tru ?? "").toUpperCase();
    if (level !== "DISTRICT" || (tru && tru !== "TOTAL")) return;
    const stateCode = (row.state ?? "").padStart(2, "0"), districtCode = (row.district ?? "").padStart(3, "0");
    const households = num(row.no_hh), population = num(row.tot_p);
    if (!STATES_2011[stateCode] || !/^\d{3}$/.test(districtCode) || households === null || population === null) {
      rejected.push({ row: i + 2, reason: "missing state, district, households or population" }); return;
    }
    const under7 = num(row.p_06), literate = num(row.p_lit), workers = num(row.tot_work_p);
    const key = censusKey(stateCode, districtCode);
    districts[key] = {
      key, stateCode, districtCode, name: (row.name ?? "").trim(), state: STATES_2011[stateCode],
      households, population,
      literacyRate: under7 === null ? null : ratio(literate, population - under7),
      workerShare: ratio(workers, population),
      areaSqKm: null, urbanPopulationShare: null,
    };
  });

  let withAssets = 0;
  if (hlpcaCsv) {
    for (const row of parseCsv(hlpcaCsv)) {
      if ((row["rural/urban"] ?? "").toUpperCase() !== "TOTAL") continue;
      const key = censusKey(row["state code"] ?? "", row["district code"] ?? "");
      const d = districts[key];
      if (!d) continue;
      const mobileOnly = share(row.assets_tm_mo), both = share(row.assets_tm_both);
      d.households2011 = {
        electricityLighting: share(row.msl_electricty),
        television: share(row.assets_tel),
        computerWithInternet: share(row.assets_cl_wi),
        mobilePhone: mobileOnly === null || both === null ? null : Math.round((mobileOnly + both) * 1000) / 1000,
        twoWheeler: share(row.assets_smm),
        carJeepVan: share(row.assets_cjv),
        noneOfListedAssets: share(row.none_as),
      };
      withAssets++;
    }
  }

  let withArea = 0;
  if (areaCsv) {
    for (const row of parseCsv(areaCsv)) {
      const d = districts[censusKey(row.state_code ?? "", row.district_code ?? "")];
      if (!d) continue;
      d.areaSqKm = num(row.area_sqkm);
      d.urbanPopulationShare = ratio(num(row.urban_population), d.population);
      withArea++;
    }
  }
  return {
    source,
    report: { pcaSha256: sha(pcaCsv), hlpcaSha256: hlpcaCsv ? sha(hlpcaCsv) : null, districts: Object.keys(districts).length, withAssets, withArea, rejected },
    districts,
  };
}

export function density(d: CensusDistrict) {
  return d.areaSqKm ? Math.round(d.population / d.areaSqKm) : null;
}

/** Find 2011 districts by normalised name within a 2011 state. */
export function censusDistrictsByName(census: CensusImport) {
  const index = new Map<string, CensusDistrict[]>();
  for (const d of Object.values(census.districts)) {
    const k = `${d.state}|${normalizePlace(d.name)}`;
    index.set(k, [...(index.get(k) ?? []), d]);
  }
  return index;
}
