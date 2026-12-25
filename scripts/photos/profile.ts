import { readFileSync } from "node:fs";
import { registry, validateProfile, type ClothingProfile } from "../../lib/smart-capture/validation";

/** An item with nothing recorded yet, for testing photo reading without a database. */
export function blankProfile(category: string, assetIds: string[]): ClothingProfile {
  const p = JSON.parse(readFileSync(new URL("../../lib/smart-capture/contracts/examples/basic.no-photos.json", import.meta.url), "utf8"));
  p.catalogue_kind = category; p.components[0].category = category; p.components[0].label = category;
  p.components[0].region_slots = (registry.category_regions as Record<string, string[]>)[category].map((kind) => ({ region_id: kind, kind, label: kind.replaceAll("_", " ") }));
  p.assets = assetIds.map((asset_id, i) => ({ asset_id, kind: "image", origin: "store_upload", roles: [["front", "back", "overview"][i] ?? "overview"], component_ids: [p.components[0].component_id], asset_version: "1" }));
  return validateProfile(p);
}
