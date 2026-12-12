/**
 * Cuts the small committed fixture slices out of the full public files in
 * .cache/geography (fetched by scripts/geography-fetch-public.sh). The full
 * files stay outside git; only these few districts are committed.
 *
 *   node --import tsx scripts/geography-slice-public.ts
 */
import { readFileSync, writeFileSync } from "node:fs";

const CACHE = ".cache/geography";
const OUT = "fixtures/geography";
/** Census 2011 national district codes in the demo: the two V2 markets, their neighbours and comparison districts. */
export const DEMO_CENSUS_CODES = [
  "517", "518", "519", "521", "516", "505", // Thane, Mumbai Suburban, Mumbai, Pune, Nashik, Nagpur
  "114", "115", "113", "110", "101", "130", // Jaisalmer, Barmer, Jodhpur, Jaipur, Bikaner, Udaipur
  "536", "537", // Hyderabad, Rangareddy
  "572", "583", "577", // Bangalore, Bangalore Rural, Mysore
];

const lines = (f: string) => readFileSync(f, "utf8").replace(/^﻿/, "").split(/\r?\n/).filter(Boolean);
const codes = new Set(DEMO_CENSUS_CODES);

// Census PCA and Houselisting PCA: district total rows only.
{
  const [h, ...rows] = lines(`${CACHE}/pca-total.csv`);
  const kept = rows.filter((r) => { const c = r.split(","); return c[2] === "DISTRICT" && c[4] === "Total" && codes.has(c[1]); });
  writeFileSync(`${OUT}/census2011/pca-total.slice.csv`, [h, ...kept].join("\n") + "\n");
  console.log("pca", kept.length, kept.map((r) => r.split(",")[3]).join(", "));
}
{
  const [h, ...rows] = lines(`${CACHE}/hlpca-total.csv`);
  const kept = rows.filter((r) => { const c = r.split(","); return c[4] === "00000" && c[9] === "Total" && codes.has(c[2]); });
  writeFileSync(`${OUT}/census2011/hlpca-total.slice.csv`, [h, ...kept].join("\n") + "\n");
  console.log("hlpca", kept.length);
}
// VIIRS night lights panel.
{
  const [h, ...rows] = lines(`${CACHE}/v3/nl-panel.csv`);
  const kept = rows.filter((r) => codes.has(r.split(",")[0]));
  writeFileSync(`${OUT}/public/nightlights-viirs.slice.csv`, [h, ...kept].join("\n") + "\n");
  console.log("lights", kept.length);
}
// NFHS-5 district factsheets: the same districts by name, plus districts created from them (Palghar).
{
  const [h, ...rows] = lines(`${CACHE}/v3/nfhs5-india.csv`);
  const names = new Set(["MUMBAI", "MUMBAI SUBURBAN", "THANE", "PALGHAR", "PUNE", "NASHIK", "NAGPUR", "JAISALMER", "BARMER", "JODHPUR", "JAIPUR", "BIKANER", "UDAIPUR", "HYDERABAD", "RANGAREDDY", "MEDCHAL MALKAJGIRI", "BANGALORE", "BANGALORE RURAL", "MYSORE"]);
  const want = /electricity|improved sanitation|clean fuel for cooking|health insurance|10 or more years of schooling|^"?women who are literate|population below age 15|sex ratio of the total population/i;
  const kept = rows.filter((r) => {
    const m = r.match(/^([^,]*),([^,]*),([^,]*),/);
    if (!m || !names.has(m[3].trim().toUpperCase())) return false;
    const ind = r.split(",").slice(6).join(",");
    return want.test(ind);
  });
  writeFileSync(`${OUT}/public/nfhs5-districts.slice.csv`, [h, ...kept].join("\n") + "\n");
  console.log("nfhs", kept.length);
}
