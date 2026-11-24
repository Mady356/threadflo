import assert from "node:assert/strict";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { transformSync } from "esbuild";
import { DINO_MODEL, DINO_PREPROCESS, DINO_VERSION } from "../lib/visual-decomposition/pretrained";
import { runMotifFeatureJob } from "../lib/server/motif-feature-job";
import { analyseRegion, evidenceHash, keylessGallery, resetFeatureCache, unitVector, type RegionEmbedding, type RegionSource } from "../lib/vision/region-specialists";
import { PGlite } from "@electric-sql/pglite";
import {
  evaluatePairs, motifGalleryEnabled, referenceState, retrieveReferences, snapshotFrom, visibleReviews,
  type MotifReference, type ReviewEvent,
} from "../lib/vision/motif-gallery";

const business = "business-a";
const rectangle = { kind: "rectangle" as const, x: 0.2, y: 0.2, width: 0.3, height: 0.3 };

function reference(patch: Partial<MotifReference> = {}): MotifReference {
  return {
    id: "reference-1", businessId: business, entityId: "entity-1", ownerId: "owner-1", targetType: "product",
    assetId: "asset-1", originalSha256: "sha-1", generation: 1, version: 1, observationId: "observation-1", revision: 1,
    geometry: rectangle, coordinateSpace: "image-normalized-v1", cropSha256: "crop-1", vector: unitVector(3),
    modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, recipe: "bbox-crop-v1", dimension: 384,
    source: "dinov2-worker", checkpointSha256: null, checkpointVerified: false, description: "working name", removed: false, ...patch,
  };
}

function review(patch: Partial<ReviewEvent>): ReviewEvent {
  return { id: "review-1", businessId: business, actorId: "owner-1", referenceId: "reference-1", kind: "usability", decision: "usable", otherReferenceId: null, groupId: null, at: "2026-01-01T00:00:00.000Z", ...patch };
}

async function main() {
  delete process.env.THREADFLO_MOTIF_GALLERY;
  assert.equal(motifGalleryEnabled(), false);
  const server = await readFile(new URL("../lib/server/region-specialists.ts", import.meta.url), "utf8");
  assert.equal(server.includes("embedPinnedRegion"), false);
  console.log("PASS gallery flag is off and the request path does not run DINOv2");

  const near = reference();
  const far = reference({ id: "reference-2", assetId: "asset-2", originalSha256: "sha-2", observationId: "observation-2", vector: unitVector(9), description: null });
  const events = [
    review({ id: "usable-1", decision: "usable" }),
    review({ id: "include-1", kind: "inclusion", decision: "include", at: "2026-01-01T00:01:00.000Z" }),
    review({ id: "usable-2", referenceId: "reference-2", decision: "usable" }),
    review({ id: "include-2", referenceId: "reference-2", kind: "inclusion", decision: "include", at: "2026-01-01T00:01:00.000Z" }),
  ];
  assert.equal(referenceState(near, []).groupId, null);
  const grouped = referenceState(near, [...events, review({ id: "group-1", kind: "group", decision: "group_add", groupId: "group-a", at: "2026-01-01T00:02:00.000Z" })]);
  assert.equal(grouped.groupId, "group-a");
  assert.equal(referenceState(near, [...events, review({ id: "group-2", kind: "group", decision: "group_remove", at: "2026-01-01T00:03:00.000Z" })]).groupId, null);
  const hidden = visibleReviews([review({ id: "other", actorId: "reviewer-2", decision: "unusable" })], "owner-1");
  assert.equal(hidden.length, 0);
  const shown = visibleReviews([review({ id: "mine", decision: "usable" }), review({ id: "other", actorId: "reviewer-2", decision: "unusable", at: "2026-01-01T00:02:00.000Z" })], "owner-1");
  assert.equal(shown.length, 2);
  console.log("PASS groups stay human and the second review stays hidden");

  const disagreed = referenceState(near, [...events, review({ id: "other-include", actorId: "reviewer-2", kind: "inclusion", decision: "reject_inclusion", at: "2026-01-01T00:04:00.000Z" })]);
  assert.equal(disagreed.disagreement, true);
  assert.equal(disagreed.eligible, false);
  const snapshot = snapshotFrom(business, "entity-1", [near, far, reference({ id: "draft-1", targetType: "draft", ownerId: "owner-2", assetId: "asset-3", originalSha256: "sha-3", observationId: "observation-3" })], events, "2026-01-02T00:00:00.000Z");
  assert.deepEqual(snapshot.references.map(item => item.id), ["reference-1", "reference-2"]);
  const groupedSnapshot = snapshotFrom(business, "entity-1", [near, far], [...events, review({ id: "group-1", kind: "group", decision: "group_add", groupId: "group-a", at: "2026-01-01T00:02:00.000Z" })], "2026-01-02T00:00:00.000Z");
  assert.equal(groupedSnapshot.checksum, snapshot.checksum);
  const again = snapshotFrom(business, "entity-1", [near, far], events, "2026-01-03T00:00:00.000Z");
  assert.equal(again.checksum, snapshot.checksum);
  const query = { businessId: business, entityId: "entity-1", ownerId: "owner-1", assetId: "query-asset", originalSha256: "sha-1", observationId: "query-1", vector: unitVector(3), modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, recipe: "bbox-crop-v1" };
  const found = retrieveReferences(query, snapshot, [near, far], events);
  assert.equal(found.identityAccepted, false);
  assert.equal(found.scoreInterpretation, "uncalibrated_ranking");
  assert.equal(found.candidates.some(candidate => candidate.referenceId === "reference-1"), false);
  assert.equal(found.candidates[0].referenceId, "reference-2");
  const foreign = retrieveReferences({ ...query, businessId: "business-b" }, snapshot, [near, far], events);
  assert.equal(foreign.status, "not_run");
  const incompatible = retrieveReferences({ ...query, modelVersion: "9.9.9" }, snapshot, [near, far], events);
  assert.equal(incompatible.status, "not_run");
  console.log(`EXAMPLE ${JSON.stringify({ snapshotId: snapshot.id, checksum: snapshot.checksum, candidate: found.candidates[0], liveRun: false })}`);
  console.log("PASS reviewed retrieval excludes the same photograph and another business");

  const empirical = evaluatePairs([], 0);
  assert.equal(empirical.empirical, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
  const engineering = evaluatePairs([{ id: "pair-1", family: "development", condition: "colour", queryAsset: "query", queryGroup: "group-a", expectedId: "reference-2", novel: false, cannotAssess: false, rankedIds: ["reference-2"] }], 0);
  assert.deepEqual(engineering.recallAt1, { hit: 1, total: 1 });
  assert.equal(engineering.engineeringOnly, true);
  console.log("PASS evaluation reports missing real evidence separately from a fixture");

  const published: { output?: { status?: string; vector?: number[] | null; checkpointVerified?: boolean } }[] = [];
  const context: Parameters<typeof runMotifFeatureJob>[1] = { signal: new AbortController().signal, publish: async (_operation, values) => { published.push(values as { output?: { status?: string; vector?: number[] | null; checkpointVerified?: boolean } }); } };
  const job = { claim_token: "token", job_input: { box: { x: 0, y: 0, width: 1, height: 1 } } } as unknown as Parameters<typeof runMotifFeatureJob>[0];
  await runMotifFeatureJob(job, context, async () => null, async () => Buffer.from("photograph"));
  assert.equal(published[0].output?.status, "not_run");
  assert.equal(published[0].output?.vector, null);
  let reads = 0;
  await runMotifFeatureJob(job, context, async () => ({ vector: unitVector(4), modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, source: "dinov2-worker", device: "cpu", checkpointSha256: null, checkpointVerified: false }), async () => { reads += 1; return reads === 1 ? Buffer.from("photograph") : null; });
  assert.equal(published[1].output?.status, "not_run");
  assert.equal(published[1].output?.vector, null);
  await runMotifFeatureJob(job, context, async () => ({ vector: unitVector(4), modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, source: "dinov2-worker", device: "cpu", checkpointSha256: null, checkpointVerified: false }), async () => Buffer.from("photograph"));
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(runMotifFeatureJob(job, { ...context, signal: aborted.signal }, async () => ({ vector: unitVector(4), modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, source: "dinov2-worker", device: "cpu", checkpointSha256: null, checkpointVerified: false }), async () => Buffer.from("photograph")));
  assert.equal(published.length, 3);
  assert.equal(published[2].output?.status, "extracted");
  assert.equal(published[2].output?.checkpointVerified, false);
  assert.equal(published[2].output?.vector?.length, 384);
  console.log("PASS worker withholds a feature when the model or the region is unavailable");

  const source = await readFile(new URL("../components/vision/motif-review/MotifReview.tsx", import.meta.url), "utf8");
  const compiled = transformSync(source, { loader: "tsx", jsx: "automatic", format: "cjs" });
  const require = createRequire(import.meta.url);
  const react = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const compiledModule: { exports: { MotifReview?: (props: { preview?: boolean }) => unknown } } = { exports: {} };
  const factory = new Function("exports", "require", "module", "React", compiled.code);
  factory(compiledModule.exports, require, compiledModule, react);
  if (!compiledModule.exports.MotifReview) throw new Error("review screen did not compile");
  const html = renderToStaticMarkup(react.createElement(compiledModule.exports.MotifReview, { preview: true }));
  assert.match(html, /Synthetic review fixture/);
  assert.match(html, /does not accept a product attribute/);
  const page = await readFile(new URL("../app/purchase/motif-review/page.tsx", import.meta.url), "utf8");
  const reviewSource = await readFile(new URL("../components/vision/motif-review/MotifReview.tsx", import.meta.url), "utf8");
  assert.equal(page.includes("onClose"), false);
  assert.match(page, /preview === "1"/);
  assert.match(reviewSource, /\/api\/vision\/motif-gallery/);
  assert.match(reviewSource, /sourcePhotoUrl/);
  assert.match(reviewSource, /stays hidden until you record one/);
  // Integration audit P1-4: a reviewer can revoke a crop, after confirming, and a revoked crop leaves the review list.
  assert.match(reviewSource, /action: "revoke", referenceId: crop\.id/);
  assert.match(reviewSource, /window\.confirm\("Revoke this crop\?/);
  assert.match(reviewSource, /filter\(item => !item\.removed_at\)/);
  assert.match(await readFile(new URL("../app/api/vision/motif-gallery/route.ts", import.meta.url), "utf8"), /body\.action === "revoke" \? await revokeMotifReference\(actor, body\)/);
  console.log("PASS review screen renders the source, crop, and decision contract");
  const { GET } = await import("../app/api/vision/motif-gallery/route");
  delete process.env.THREADFLO_MOTIF_GALLERY;
  const off = await GET(new Request("http://127.0.0.1/api/vision/motif-gallery?entity=00000000-0000-4000-8000-000000000020"));
  assert.equal(off.status, 404);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const loopback = Boolean(supabaseUrl) && ["localhost", "127.0.0.1"].includes(new URL(supabaseUrl).hostname);
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    process.env.THREADFLO_MOTIF_GALLERY = "1";
    const denied = await GET(new Request("http://127.0.0.1/api/vision/motif-gallery?entity=00000000-0000-4000-8000-000000000020"));
    assert.equal(denied.status, 503);
    delete process.env.THREADFLO_MOTIF_GALLERY;
    console.log("PASS gallery HTTP refuses work when the operational backend is not configured");
  } else if (!loopback) {
    console.log("BLOCKED authenticated gallery HTTP: Supabase URL is not loopback");
  } else {
    process.env.THREADFLO_MOTIF_GALLERY = "1";
    const response = await GET(new Request("http://127.0.0.1/api/vision/motif-gallery?entity=00000000-0000-4000-8000-000000000020"));
    delete process.env.THREADFLO_MOTIF_GALLERY;
    console.log(`AUTH gallery HTTP status ${response.status}`);
  }

  const db = new PGlite();
  const businessId = "00000000-0000-4000-8000-000000000001";
  const actorId = "00000000-0000-4000-8000-000000000010";
  const sessionId = "00000000-0000-4000-8000-000000000030";
  const assetId = "00000000-0000-4000-8000-000000000040";
  const observationId = "00000000-0000-4000-8000-000000000050";
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.businesses(id uuid primary key);
    create table public.vision_capture_sessions(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,target_type text,target_id text,line_id text,workflow text);
    create table public.capture_assets(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,mode text,target_type text,target_id text,line_id text,status text,version integer,metadata jsonb,removal_requested_at timestamptz);
    create table public.vision_capture_session_assets(id uuid primary key,session_id uuid,business_id uuid,asset_id uuid,generation integer,asset_version integer,original_sha256 text,active boolean);
    create table public.vision_region_observations(id uuid primary key,business_id uuid,session_id uuid,asset_id uuid,generation integer,asset_version integer,original_sha256 text,region_type text,review_status text,revision integer);
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/107_vision_region_specialist_evidence.sql", import.meta.url), "utf8"));
  await db.exec(`insert into businesses values ('${businessId}');
    insert into vision_capture_sessions values ('${sessionId}','${businessId}','${actorId}','00000000-0000-4000-8000-000000000020','draft','draft-1','line-1','capturing');
    insert into capture_assets values ('${assetId}','${businessId}','${actorId}','00000000-0000-4000-8000-000000000020','product','draft','draft-1','line-1','stored',1,'{"original":{"sha256":"sha-body"}}',null);
    insert into vision_capture_session_assets values ('00000000-0000-4000-8000-000000000041','${sessionId}','${businessId}','${assetId}',1,1,'sha-body',true);
    insert into vision_region_observations values ('${observationId}','${businessId}','${sessionId}','${assetId}',1,1,'sha-body','body','saved',1);`);
  await db.exec("grant all on public.vision_region_specialist_evidence, public.vision_capture_sessions, public.capture_assets, public.vision_capture_session_assets, public.vision_region_observations, public.businesses to service_role; set role service_role;");
  const regionSource: RegionSource = {
    businessId, observationId, revision: 1, regionType: "body", reviewStatus: "saved", geometry: rectangle,
    assetId, generation: 1, version: 1, originalSha256: "sha-body", orientation: 1, width: 8, height: 8,
    active: true, stored: true, mode: "product", removalPending: false,
  };
  const embedding: RegionEmbedding = { vector: unitVector(2), modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, source: "keyless-fixture" };
  const photograph = await sharp({ create: { width: 48, height: 72, channels: 3, background: { r: 176, g: 32, b: 48 } } }).png().toBuffer();
  resetFeatureCache();
  const extracted = await analyseRegion({ businessId, region: regionSource, image: photograph, gallery: keylessGallery(businessId, embedding.vector), embed: () => embedding });
  const cached = await analyseRegion({ businessId, region: regionSource, image: photograph, gallery: keylessGallery(businessId, embedding.vector), embed: () => { throw new Error("cache miss"); } });
  assert.equal(extracted.feature.status, "extracted");
  assert.equal(cached.feature.status, "cached");
  assert.equal(evidenceHash(extracted), evidenceHash(cached));
  const persist = (id: string, hash: string) => db.query("select public.save_vision_region_specialist($1,$2,$3,'purchase',$4,$5,1,'specialist-cache-1','threadflo.dinov2-vits14-384','1.0.0','threadflo.saree-motif-gallery','keyless-fixture-v1',$6,$7::jsonb) as row", [id, businessId, actorId, sessionId, observationId, hash, JSON.stringify(extracted)]);
  const first = ((await persist("00000000-0000-4000-8000-000000000060", evidenceHash(extracted))) as { rows: { row: { id: string } }[] }).rows[0].row;
  const second = ((await persist("00000000-0000-4000-8000-000000000061", evidenceHash(cached))) as { rows: { row: { id: string } }[] }).rows[0].row;
  assert.equal(second.id, first.id);
  await assert.rejects(persist("00000000-0000-4000-8000-000000000062", "b".repeat(64)), /idempotency_conflict/);
  console.log("PASS cached retry keeps the saved evidence and a different result conflicts");
}

main().catch(error => { console.error(error); process.exit(1); });
