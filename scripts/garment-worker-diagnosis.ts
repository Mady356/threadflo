/** Checked-in kurta fixture only. No model run, server, database or accepted attribute writes. */
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { decomposeImage } from "../lib/visual-decomposition/engine";
import { surfacePalettes } from "../lib/visual-decomposition/specialists";
import { visualOnlyRequest } from "../lib/visual-decomposition/visual-only";
import { garmentMapping } from "../lib/smart-capture/garment-mapping";
import { validateProfile, registry } from "../lib/smart-capture/validation";

async function main() {
  const photograph = "fixtures/visual-decomposition/kurta_front.png";
  const bytes = await readFile(photograph), started = performance.now();
  const classical = await decomposeImage(bytes, { name: "Checked-in kurta diagnostic fixture", mime: "image/png", runId: "garment-diagnosis", sourceAssetId: "diagnostic-fixture" });
  const classicalMs = performance.now() - started;
  const profile = JSON.parse(await readFile("lib/smart-capture/contracts/examples/basic.no-photos.json", "utf8"));
  profile.profile_id = "garment-diagnosis";
  profile.catalogue_kind = "kurta";
  profile.components[0].category = "kurta";
  profile.subject.organisation_id = "engineering-fixture";
  profile.assets = [{ asset_id: "diagnostic-fixture", kind: "image", origin: "store_upload", roles: ["front"], component_ids: ["main"], asset_version: "1" }];
  profile.components[0].region_slots = registry.category_regions.kurta.map(kind => ({ region_id: kind, kind, label: kind }));
  const mapping = garmentMapping(classical, validateProfile(profile), "diagnostic-fixture");
  const request = visualOnlyRequest(classical);
  await writeFile("/private/tmp/threadflo-garment-semantic-request.json", JSON.stringify(request));
  const evidence = {
    measuredAt: new Date().toISOString(), commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), evidenceClass: "engineering-fixture",
    photograph, photographSha256: createHash("sha256").update(bytes).digest("hex"), classicalMs,
    surfaceVersion: classical.surfaceAnalysis?.version, paletteFamilies: [...new Set(surfacePalettes(classical).map(row => row.value.primaryFamily))],
    palettes: surfacePalettes(classical).map(row => ({ regionId: row.regionId, family: row.value.primaryFamily, representativeHex: row.value.representativeHex, candidateCoverage: row.value.candidateCoverage })),
    mappedAttributesWithoutSemantic: mapping.proposal.observations.map(row => ({ field: row.attribute_key, value: row.value })),
    originalGreenAssertionSatisfiedWithoutSemantic: mapping.proposal.observations.some(row => row.attribute_key === "colour.primary" && row.value === "green"),
    semanticVocabulary: Object.keys(request.vocabulary), semanticTargetCount: request.targets.length,
    semanticRequestPath: "/private/tmp/threadflo-garment-semantic-request.json",
    note: "Actual classical decomposition and unchanged canonical mapping of the checked-in image. No model predictions, human labels, accepted values or merchant data are fabricated. The semantic request contains no colour attribute.",
  };
  await writeFile("docs/integration/garment-worker-classical-diagnosis.json", JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence, null, 2));
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
