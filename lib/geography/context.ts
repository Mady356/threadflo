/**
 * Geographic context for one area, assembled from separate public sources.
 * Each fact carries its source, vintage and how it was joined, so a reader can
 * see which parts are solid and which are approximate.
 */
import type { PinDirectory } from "./india-pin";
import { density, type CensusDistrict, type CensusImport } from "./census2011";
import type { DistrictJoin } from "./crosswalk";
import { nearestStation, type Station, type StationClimate } from "./weather";

export type AreaFact<T> = { value: T; source: string; vintage: string; join: string; confidence: "high" | "medium" | "low" | "none" };

export type AreaProfile = {
  area: { label: string; level: "district"; postalDistrict: string; state: string; census2011Key: string | null };
  postal: AreaFact<{ pins: number; offices: number; deliveryOffices: number; pinsSharedWithOtherDistricts: number }>;
  demographics: AreaFact<{ households: number; population: number; densityPerSqKm: number | null; urbanShare: number | null; literacyRate: number | null }> | null;
  householdAssets: AreaFact<NonNullable<CensusDistrict["households2011"]>> | null;
  climate: AreaFact<{ station: string; distanceKm: number; hottestMonth: number | null; wetMonths: number[]; annualRainMm: number | null; months: StationClimate["months"] }> | null;
  limitations: string[];
};

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

/** Median location of the district's post offices: a rough centre for picking a weather station. */
export function postalCentre(directory: PinDirectory, district: string, state: string) {
  const pts = Object.values(directory.pins).flat().filter((o) => o.district === district && o.state === state && o.point).map((o) => o.point!);
  return pts.length ? { lat: median(pts.map((p) => p.lat)), lon: median(pts.map((p) => p.lon)), offices: pts.length } : null;
}

export function areaProfile(opts: {
  district: string; state: string;
  directory: PinDirectory; census: CensusImport;
  join: (district: string, state: string) => DistrictJoin;
  stations: Station[]; climates: Map<string, StationClimate>;
}): AreaProfile {
  const { district, state, directory, census, join, stations, climates } = opts;
  const limitations: string[] = [];
  const pinsHere = Object.entries(directory.pins).filter(([, os]) => os.some((o) => o.district === district && o.state === state));
  const offices = pinsHere.flatMap(([, os]) => os.filter((o) => o.district === district && o.state === state));
  const shared = pinsHere.filter(([, os]) => new Set(os.map((o) => o.district).filter(Boolean)).size > 1).length;
  if (shared) limitations.push(`${shared} of ${pinsHere.length} PINs in this district also cover another district; orders there are not grouped here.`);

  const j = join(district, state);
  const d = j.to;
  const joinLabel = `${j.method.replace(/_/g, " ")}${j.notes.length ? ` (${j.notes.join(" ")})` : ""}`;
  if (!d) limitations.push("No Census 2011 district matches; demographic context unavailable.");
  if (j.method === "parent_district") limitations.push("Census figures describe the larger 2011 parent district.");

  const centre = postalCentre(directory, district, state);
  const match = centre ? nearestStation(centre, stations.filter((s) => s.wmoId && climates.has(s.wmoId))) : null;
  const climate = match ? climates.get(match.station.wmoId!)! : null;
  if (!centre) limitations.push("No post-office coordinates for this district; no weather station chosen.");
  else if (!match) limitations.push("No loaded weather station; climate context unavailable.");
  if (climate) limitations.push(...climate.limitations);

  const census2011 = `Census of India 2011 (${census.source.provenance === "mirror" ? "mirror, households and population verified against official A-1" : census.source.provenance})`;
  return {
    area: { label: `${district}, ${state}`, level: "district", postalDistrict: district, state, census2011Key: d?.key ?? null },
    postal: {
      value: { pins: pinsHere.length, offices: offices.length, deliveryOffices: offices.filter((o) => o.delivery).length, pinsSharedWithOtherDistricts: shared },
      source: directory.source.title, vintage: directory.source.version, join: "district label in the directory", confidence: "high",
    },
    demographics: d ? {
      value: { households: d.households, population: d.population, densityPerSqKm: density(d), urbanShare: d.urbanPopulationShare, literacyRate: d.literacyRate },
      source: census2011, vintage: "1 March 2011", join: joinLabel, confidence: j.confidence,
    } : null,
    householdAssets: d?.households2011 ? {
      value: d.households2011, source: "Census 2011 Houselisting PCA (mirror; not yet checked against official tables)", vintage: "2011 houselisting", join: joinLabel,
      confidence: j.confidence === "high" ? "medium" : "low",
    } : null,
    climate: match && climate ? {
      value: { station: climate.station.name, distanceKm: match.distanceKm, hottestMonth: climate.hottestMonth, wetMonths: climate.wetMonths, annualRainMm: climate.annualRainMm, months: climate.months },
      source: "NOAA GSOD (public domain)", vintage: `${climate.window.from}–${climate.window.to}`,
      join: `nearest station to the median post-office location, ${match.distanceKm} km`, confidence: match.confidence,
    } : null,
    limitations,
  };
}
