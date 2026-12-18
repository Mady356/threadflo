/**
 * Build the combined internal + external decision pack shown on the founder
 * review screen. Deterministic: the same inputs always give the same file.
 *
 *   npm run decisions:build            # writes fixtures/intelligence-decisions/pack.json
 *   npm run decisions:build -- --check # fails if the committed pack is out of date
 *
 * Inputs (all committed, no network):
 * - SYNTHETIC merchant records: lib/intelligence/decisions/merchant.ts
 * - OBSERVED public competitor listings: competitor studies from PR #109
 *   (fixtures/competitor-intelligence) and a 12 Dec re-read
 * - OFFICIAL public statistics: India geography V3 fixtures from PR #97
 *   (Census 2011, NFHS-5, HCES 2023-24, VIIRS night lights)
 * - Optional: competitor V4 listings, if a file is passed with --competitor-v4
 *   (same ListingObservation shape); consumed read-only.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { loadStudy } from "../lib/intelligence/competitor/files";
import { importPinDirectory, type PinSource } from "../lib/geography/india-pin";
import { importCensus2011, type DatasetSource } from "../lib/geography/census2011";
import { makeCrosswalk } from "../lib/geography/crosswalk";
import { checkCensusCodes, importNfhs5, makeNfhsJoin } from "../lib/geography/nfhs5";
import { importNightlights } from "../lib/geography/nightlights";
import { importHces } from "../lib/geography/public-context";
import { importCourierOutcomes } from "../lib/geography/courier";
import { advertisingPlan, buildDistrictEvidence, shippingRisk, type EvidenceInputs } from "../lib/geography/opportunity";
import { PACK_SCHEMA, type DecisionPack } from "../lib/intelligence/decisions/contracts";
import { checkCase } from "../lib/intelligence/decisions/guard";
import { listingsFromStudy, type CompetitorListing, type ReObservation } from "../lib/intelligence/decisions/external";
import { kumaonKnits, saffronLane, type MerchantData } from "../lib/intelligence/decisions/merchant";
import * as Q from "../lib/intelligence/decisions/questions";

const OUT = "fixtures/intelligence-decisions/pack.json";
const F = "fixtures/geography";
const read = (p: string) => readFileSync(p, "utf8");

// ---- Competitor listings (observed public pages) by merchant design.
const anchorAsDirect = (ls: CompetitorListing[]) => ls.map((l) => (l.role === "anchor" ? { ...l, role: "direct" as const } : l));
const competitors: Record<string, CompetitorListing[]> = {
  // The caps study anchor (Bonkers Corner Webcode Cap) is a real competitor of the synthetic merchant's Webcode design.
  webcode: anchorAsDirect(listingsFromStudy("caps", loadStudy("fixtures/competitor-intelligence/studies/caps.json"))),
  trucker: anchorAsDirect(listingsFromStudy("caps-round-2", loadStudy("fixtures/competitor-intelligence/eval/round-2/cap-study.json", "fixtures/competitor-intelligence/eval/round-2/captures"))),
};
const v4 = process.argv.indexOf("--competitor-v4");
if (v4 > 0) console.log(`Competitor V4 file given (${process.argv[v4 + 1]}); not yet mapped: format pending from that thread.`);
const reobservations = (JSON.parse(read("fixtures/intelligence-decisions/reobservations-2026-12-12.json")).observations as ReObservation[]);

// ---- Geography (official public statistics) joined to the merchant's own order PINs.
const src = (title: string, extra: Partial<DatasetSource> = {}): DatasetSource => ({ provenance: "mirror", title, publisher: "", licence: "see fixtures/geography/sources/manifest.json", vintage: "", retrievedAt: null, ...extra });
const directory = importPinDirectory(read(`${F}/india-pin-directory.synthetic.csv`), JSON.parse(read(`${F}/india-pin-directory.synthetic.source.json`)) as PinSource);
const census = importCensus2011(JSON.parse(read(`${F}/census2011/source.json`)) as DatasetSource, read(`${F}/census2011/pca-total.slice.csv`), read(`${F}/census2011/hlpca-total.slice.csv`), read(`${F}/census2011/a1-area.slice.csv`));
const censusJoin = makeCrosswalk(census);
const nfhs = checkCensusCodes(importNfhs5(src("NFHS-5 district factsheets (2019-21)", { vintage: "2019-21" }), gunzipSync(readFileSync(`${F}/public/nfhs5-districts.full.csv.gz`)).toString("utf8")), census.districts).nfhs;
const lights = importNightlights(src("VIIRS district night lights 2012-2024"), read(`${F}/public/nightlights-viirs.slice.csv`));
const hces = importHces(src("HCES 2023-24 state MPCE", { provenance: "official" }), read(`${F}/public/hces-2023-24-state-mpce.csv`));
const inputs: EvidenceInputs = { directory, censusJoin, census, nfhs, nfhsJoin: makeNfhsJoin(nfhs, censusJoin), lights, spending: hces.states };
const geoSources = [
  { label: "Census 2011 district totals (Primary Census Abstract, Houselisting)", ref: `${F}/census2011/source.json`, vintage: "2011", observed_at: "2026-12-11T00:00:00Z" },
  { label: "NFHS-5 district factsheets", ref: `${F}/public/nfhs5-districts.full.csv.gz`, vintage: "2019-21", observed_at: "2026-12-12T00:00:00Z" },
  { label: "HCES 2023-24 state monthly per-capita spending", ref: `${F}/public/hces-2023-24-state-mpce.csv`, vintage: "2023-24", observed_at: "2026-12-11T00:00:00Z" },
];

function geography(m: MerchantData): Q.GeographyInput | null {
  const online = m.orders.filter((o) => o.channel === "online" && o.pin);
  if (!online.length || !m.integrations.includes("courier")) return null;
  const byPin = new Map<string, { orders: number; variants: Record<string, number> }>();
  for (const o of online) {
    const row = byPin.get(o.pin!) ?? { orders: 0, variants: {} };
    row.orders++;
    const colour = m.colourways.find((c) => c.sku === o.sku)!.colour.split(" ")[0];
    row.variants[colour] = (row.variants[colour] ?? 0) + 1;
    byPin.set(o.pin!, row);
  }
  const activity = [...byPin].map(([pin, r]) => ({ pin, ...r }));
  // The merchant's courier export in a common aggregator layout (SYNTHETIC, no personal fields).
  const csv = ["AWB Code,Order ID,Courier Company,Payment Method,Status,Status Date,Customer Pincode,Pickedup Date,Delivered Date,Delivery Attempts"]
    .concat(online.map((o, i) => {
      const status = o.outcome === "rto" ? "RTO Delivered" : o.outcome === "delivered" ? "Delivered" : "In Transit";
      const delivered = o.delivered_days ? `${addD(o.date, o.delivered_days)} 12:00` : "";
      return `SYN${100000 + i},${o.id},${o.courier},${o.payment === "cod" ? "COD" : "Prepaid"},${status},${o.date} 18:00,${o.pin},${o.date} 18:00,${delivered},1`;
    })).join("\n");
  const courier = importCourierOutcomes(csv);
  const { rows, unplaced } = buildDistrictEvidence(activity, courier, inputs);
  return { rows, plan: advertisingPlan(rows), risk: shippingRisk(rows), sources: geoSources, unplaced: unplaced.map((u) => ({ pin: u.pin, orders: u.orders, reason: u.reason })) };
}
const addD = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

// ---- Cases
const a = saffronLane(), k = kumaonKnits();
const extA: Q.ExternalInput = { competitors, reobservations, geography: geography(a) };
const extK: Q.ExternalInput = { competitors: {}, reobservations: [], geography: geography(k) };
const cases = [
  Q.reorder(a, "SLC-CLS-OLV", extA),
  Q.missingInventory(a, "SLC-TRK-BLK-L", extA),
  Q.pricing(a, "webcode", extA),
  Q.assortment(a, extA),
  Q.advertising(a, extA),
  Q.presentation(a, extA),
  Q.decline(a, "trucker", "classic", extA),
  Q.cashTiedUp(a, extA),
  // Same questions for a Threadflo-only knitwear shop: answers degrade honestly.
  Q.reorder(k, "KK-MUF-NVY", extK),
  Q.missingInventory(k, "KK-SHL-GRY", extK),
  Q.advertising(k, extK),
  Q.presentation(k, extK),
];
const pack: DecisionPack = {
  schema: PACK_SCHEMA,
  generated_from: ["lib/intelligence/decisions/merchant.ts (SYNTHETIC)", "fixtures/competitor-intelligence (OBSERVED public listings, #109)", "fixtures/intelligence-decisions/reobservations-2026-12-12.json (OBSERVED re-read)", "fixtures/geography (OFFICIAL public statistics, #97)"],
  as_of: a.as_of,
  evidence_note: "Internal records are SYNTHETIC. External competitor listings are real public pages observed on the dates shown. Area statistics are official public datasets with their vintages. Competitor observations are never used as customer demand.",
  businesses: [a, k].map((m) => ({ id: m.id, label: m.label, synthetic: true, category: m.category, integrations: m.integrations, description: m.description })),
  cases,
  guard: cases.map((c) => ({ case: c.slug, problems: checkCase(c) })).filter((g) => g.problems.length),
};
const text = JSON.stringify(pack, null, 1) + "\n";
if (process.argv.includes("--check")) {
  if (!existsSync(OUT) || read(OUT) !== text) { console.error(`${OUT} is out of date; run npm run decisions:build`); process.exit(1); }
  console.log(`${OUT} is up to date (${cases.length} cases).`);
} else {
  writeFileSync(OUT, text);
  console.log(`Wrote ${OUT}: ${cases.length} cases.`);
}
for (const c of cases) console.log(`  [${c.answer.status}/${c.confidence.level}] ${c.business.label} Q${c.number}: ${c.answer.headline}`);
if (pack.guard.length) { console.error("Guard problems:", JSON.stringify(pack.guard, null, 2)); process.exit(1); }
