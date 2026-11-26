import assert from "node:assert/strict";
import sharp from "sharp";
import { DINO_MODEL, DINO_PREPROCESS, DINO_VERSION } from "../lib/visual-decomposition/pretrained";
import {
  analyseRegion, compatibleEmbedding, evidenceHash, keylessGallery, regionSpecialistsEnabled, resetFeatureCache, unitVector,
  type RegionEmbedding, type RegionSource,
} from "../lib/vision/region-specialists";

const business = "business-a";
const other = "business-b";
const vector = unitVector(2);
const rectangle = { kind: "rectangle" as const, x: 0.1, y: 0.1, width: 0.8, height: 0.8 };

function region(patch: Partial<RegionSource> = {}): RegionSource {
  return {
    businessId: business, observationId: "observation-1", revision: 1, regionType: "body", reviewStatus: "saved", geometry: rectangle,
    assetId: "asset-1", generation: 1, version: 1, originalSha256: "sha-body", orientation: 1, width: 48, height: 72,
    active: true, stored: true, mode: "product", removalPending: false, ...patch,
  };
}

function embedding(patch: Partial<RegionEmbedding> = {}): RegionEmbedding {
  return { vector, modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, source: "keyless-fixture", ...patch };
}

async function image() {
  return sharp({ create: { width: 48, height: 72, channels: 3, background: { r: 176, g: 32, b: 48 } } }).png().toBuffer();
}

async function main() {
  const prior = process.env.THREADFLO_REGION_SPECIALISTS;
  delete process.env.THREADFLO_REGION_SPECIALISTS;
  assert.equal(regionSpecialistsEnabled(), false);
  if (prior === undefined) delete process.env.THREADFLO_REGION_SPECIALISTS; else process.env.THREADFLO_REGION_SPECIALISTS = prior;

  const bytes = await image();
  resetFeatureCache();
  let calls = 0;
  const body = await analyseRegion({ businessId: business, region: region(), image: bytes, gallery: keylessGallery(business, vector), embed: () => { calls += 1; return embedding(); } });
  assert.equal(body.refused, null);
  assert.equal(body.attributesAccepted, false);
  assert.equal(body.motifIdentityAccepted, false);
  assert.equal(body.modifiesOperations, false);
  assert.equal(body.colour.status, "observed");
  assert.equal(body.colour.physicalFabricColour, "unknown");
  assert.equal(body.colour.calibration, null);
  assert.ok(body.colour.lab && body.colour.lab.a > 20);
  assert.equal(body.feature.status, "extracted");
  assert.equal(body.feature.modelId, DINO_MODEL);
  assert.equal(body.feature.modelVersion, DINO_VERSION);
  assert.equal(body.motif.status, "not_run");
  assert.equal(body.pattern.status, "unsupported");
  assert.equal(body.border.status, "unsupported");
  const again = await analyseRegion({ businessId: business, region: region(), image: bytes, gallery: keylessGallery(business, vector), embed: () => { calls += 1; return embedding(); } });
  assert.equal(again.feature.status, "cached");
  assert.notEqual(body.feature.status, again.feature.status);
  assert.equal(evidenceHash(body), evidenceHash(again));
  assert.equal(calls, 1);
  console.log("PASS colour proposal, duplicate cache, and unsupported pattern and border tasks");

  resetFeatureCache();
  const motif = await analyseRegion({
    businessId: business, region: region({ regionType: "motif", observationId: "observation-motif" }), image: bytes,
    gallery: { ...keylessGallery(business, vector), entries: [{ ...keylessGallery(other, vector).entries[0], id: "other-business-entry" }, ...keylessGallery(business, vector).entries] },
    embed: () => embedding(),
  });
  assert.equal(motif.colour.status, "not_run");
  assert.equal(motif.motif.status, "no_reliable_match");
  assert.equal(motif.motif.identityAccepted, false);
  assert.equal(motif.motif.validatedGallery, false);
  assert.ok(motif.motif.candidates.length >= 1);
  assert.ok(motif.motif.candidates.every(candidate => candidate.provisional));
  assert.ok(!motif.motif.candidates.some(candidate => candidate.id === "other-business-entry"));
  assert.equal(motif.motif.candidates[0].id, "fixture-near");
  assert.ok(motif.motif.candidates[0].cosine >= motif.motif.candidates.at(-1)!.cosine);
  console.log("PASS motif ranking abstains and hides another business");
  console.log(`EXAMPLE ${JSON.stringify({ colour: { status: body.colour.status, lab: body.colour.lab, hex: body.colour.displayHex, physicalFabricColour: body.colour.physicalFabricColour }, motif: { status: motif.motif.status, top: motif.motif.candidates[0], identityAccepted: motif.motif.identityAccepted, gallery: `${motif.motif.galleryId}@${motif.motif.galleryVersion}` }, feature: { model: `${body.feature.modelId}@${body.feature.modelVersion}`, source: motif.feature.source, preprocess: body.feature.preprocessing } })}`);

  const stale = await analyseRegion({ businessId: business, region: region({ reviewStatus: "superseded" }), image: bytes, gallery: keylessGallery(business, vector), embed: () => { throw Error("stale evidence was embedded"); } });
  assert.equal(stale.refused, "stale");
  const removed = await analyseRegion({ businessId: business, region: region({ removalPending: true }), gallery: keylessGallery(business, vector) });
  assert.equal(removed.refused, "removed");
  const tenant = await analyseRegion({ businessId: other, region: region(), gallery: keylessGallery(other, vector) });
  assert.equal(tenant.refused, "tenant");
  const scope = await analyseRegion({ businessId: business, region: region({ geometry: { kind: "rectangle", x: 0, y: 0, width: 0, height: 0.2 } }), gallery: keylessGallery(business, vector) });
  assert.equal(scope.refused, "scope");
  console.log("PASS stale, removed, cross-tenant, and invalid region scope");

  resetFeatureCache();
  const mismatch = await analyseRegion({ businessId: business, region: region({ observationId: "observation-mismatch" }), image: bytes, gallery: keylessGallery(business, vector), embed: () => embedding({ modelVersion: "9.9.9" }) });
  assert.equal(mismatch.feature.status, "not_run");
  assert.equal(mismatch.motif.status, "not_run");
  assert.equal(compatibleEmbedding(embedding({ modelVersion: "9.9.9" })), false);
  const gallery = await analyseRegion({ businessId: business, region: region({ observationId: "observation-gallery" }), image: bytes, gallery: { ...keylessGallery(business, vector), version: "unpinned" }, embed: () => embedding() });
  assert.equal(gallery.motif.status, "not_run");
  const missing = await analyseRegion({ businessId: business, region: region({ observationId: "observation-missing" }), image: bytes, gallery: keylessGallery(business, vector) });
  assert.equal(missing.colour.status, "observed");
  assert.equal(missing.feature.status, "not_run");
  assert.equal(missing.motif.status, "not_run");
  assert.equal(evidenceHash(body), evidenceHash(body));
  console.log("PASS model mismatch, gallery mismatch, and missing model");
}

main().catch(error => { console.error(error); process.exit(1); });
