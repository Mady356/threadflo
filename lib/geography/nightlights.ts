/**
 * District night-time lights (VIIRS) importer.
 *
 * Night-time radiance is a widely used proxy for local economic activity and
 * its growth, available every year for every 2011 district. It is not income,
 * spending or demand: industrial sites, ports and gas flares are bright, and
 * rural electrification raises radiance without raising spending power.
 *
 * Accepted input: one row per district and year with a Census 2011 national
 * district code (1–640), e.g. the district panel built from the VIIRS annual
 * composites (columns district_id, district_name, state_name, year, sum, mean, valid_pixel_count).
 */
import { createHash } from "node:crypto";
import { parseCsv } from "../threadflo/csv";
import type { DatasetSource } from "./census2011";
import { censusKeyForNationalCode } from "./nfhs5";

export type LightsDistrict = {
  key: string;
  name: string;
  /** Sum of radiance over the district by year (nW/cm²/sr summed over pixels). */
  sumByYear: Record<number, number>;
  meanByYear: Record<number, number>;
  pixels: number | null;
};

export type LightsImport = {
  source: DatasetSource;
  report: { sha256: string; rows: number; districts: number; years: number[]; rejected: { row: number; reason: string }[] };
  districts: Record<string, LightsDistrict>;
};

export function importNightlights(source: DatasetSource, csv: string): LightsImport {
  const rows = parseCsv(csv);
  const need = ["district_id", "year", "sum", "mean"];
  if (!rows.length || need.some((c) => !(c in rows[0]))) throw new Error(`Night-lights file is empty or missing columns: ${need.join(", ")}.`);
  const districts: Record<string, LightsDistrict> = {};
  const rejected: { row: number; reason: string }[] = [];
  const years = new Set<number>();
  rows.forEach((r, i) => {
    const key = censusKeyForNationalCode(Number(r.district_id));
    const year = Number(r.year), sum = Number(r.sum), mean = Number(r.mean);
    if (!key) { rejected.push({ row: i + 2, reason: `no 2011 district code (${r.district_id || "blank"}${r.district_name ? `, ${r.district_name}` : ""})` }); return; }
    if (!Number.isInteger(year) || !Number.isFinite(sum) || !Number.isFinite(mean)) { rejected.push({ row: i + 2, reason: "bad year or radiance" }); return; }
    const d = districts[key] ?? (districts[key] = { key, name: r.district_name ?? "", sumByYear: {}, meanByYear: {}, pixels: null });
    d.sumByYear[year] = sum; d.meanByYear[year] = mean;
    const px = Number(r.valid_pixel_count);
    if (Number.isFinite(px) && px > 0) d.pixels = px;
    years.add(year);
  });
  return {
    source,
    report: { sha256: createHash("sha256").update(csv).digest("hex"), rows: rows.length, districts: Object.keys(districts).length, years: [...years].sort(), rejected },
    districts,
  };
}

const avg = (xs: (number | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === "number");
  return v.length === xs.length && v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/**
 * Three-year averages smooth year-to-year noise (cloud cover, fires, sensor
 * changes). Growth compares the latest three years with three years a decade
 * earlier; VIIRS 2012–13 data are noisier, so the base starts at 2014 by default.
 */
export function lightsSummary(d: LightsDistrict, latest = 2024, base = 2014) {
  const recent = avg([latest - 2, latest - 1, latest].map((y) => d.sumByYear[y]));
  const early = avg([base, base + 1, base + 2].map((y) => d.sumByYear[y]));
  const meanRecent = avg([latest - 2, latest - 1, latest].map((y) => d.meanByYear[y]));
  return {
    window: `${latest - 2}–${latest}`,
    baseWindow: `${base}–${base + 2}`,
    radianceSum: recent === null ? null : Math.round(recent),
    meanRadiance: meanRecent === null ? null : Math.round(meanRecent * 100) / 100,
    growth: recent !== null && early ? Math.round((recent / early - 1) * 1000) / 1000 : null,
  };
}
