import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import type { Decomposition } from "../lib/visual-decomposition/contracts";
import {claimGarment,publishGarment,closeGarmentDB} from '../lib/server/garment-queue';

async function main() {
assert.ok(process.env.THREADFLO_GARMENT_DATABASE_URL, 'Use a NEW isolated local database; see docs/GARMENT_WORKER.md');
process.env.THREADFLO_VISUAL_DATA = await mkdtemp(path.join(tmpdir(), "threadflo-visual-"));

const { bindBusiness, canRead, canReadJob } = await import("../lib/server/visual-access");
const { correctionRecord, hostedAnalysisStatus, pathBelongsToBusiness, regionInsertOrder, resolveHostedBusiness } = await import("../lib/server/visual-hosted");
const store = await import("../lib/server/visual-store");
const { chooseDraft, legacyPhotoAction, masterPatch, stripTransientPhotos } = await import("../lib/threadflo/durable-visual");
const { ownerSuggestions } = await import("../lib/threadflo/photo-review");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const ready = { pipelineRun: { status: "ready", stages: [], id: "run", version: "surface-v1", createdAt: new Date().toISOString(), inputSha256: "abc" }, observations: [], regions: [], image: { width: 1, height: 1 } } as unknown as Decomposition;

let runs = 0;
const processor = async () => {
  runs += 1;
  return ready;
};

const fail = new Error("model unavailable");
let failOnce = true;
const flaky = async () => {
  if (failOnce) { failOnce = false; throw fail; }
  return ready;
};

async function until(read: () => Promise<string | null | undefined>, expected: string) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await read() === expected) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${expected}`);
}

// Persistence tests publish through real lease RPCs. Independent-process model
// ownership/recovery is covered by garment-lease-tests, not an in-memory runner.
async function finish(id:string,process:()=>Promise<Decomposition> = processor){
 const claim=await claimGarment('persistence-test',60,id);assert.ok(claim);
 try{await publishGarment(claim,'complete',{status:'needs_review',output:await process()});}
 catch{await publishGarment(claim,'error',{status:'failed',error:'model_unavailable'});}
}

const business = "grp-generic";
const other = "grp-other";
const image = await store.storePhotograph(business, png, { name: "kurta.png", type: "image/png" }, { draftLineId: "line-1" });
assert.equal(image.sha256.length, 64);
assert.equal((await store.readImageBytes(other, image.id)), null);
assert.equal((await store.readImageBytes(business, image.id))?.body.equals(png), true);

const first = await store.enqueueVisualWork({ businessId: business, imageId: image.id, processor });
assert.ok(first);
assert.equal(first.job.status,'queued');assert.equal(runs,0);
await finish(first.job.id);
await until(async () => (await store.locateJob(first.job.id))?.status, "needs_review");
const again = await store.enqueueVisualWork({ businessId: business, buffer: png, mime: "image/png", name: "kurta.png", processor });
assert.equal(again?.job.id, first.job.id);
assert.equal(again?.reused, true);
assert.equal(runs, 1);

const unmatched = await store.storePhotograph(business, Buffer.from(png.toString("base64") + "x"), { name: "bad.png", type: "image/png" }, {});
assert.equal(unmatched, unmatched);
const secondImage = await store.storePhotograph(business, Buffer.concat([png, Buffer.from("tail")]), { name: "pending.png", type: "image/png" }, { draftLineId: "line-2" });
assert.equal(secondImage.productId, null);
const pendingJob = await store.enqueueVisualWork({ businessId: business, imageId: secondImage.id, processor });
assert.ok(pendingJob);
await finish(pendingJob.job.id);
await until(async () => (await store.locateJob(pendingJob.job.id))?.status, "needs_review");
const linked = await store.associateImage(business, secondImage.id, "prod-blouse");
assert.equal(linked?.productId, "prod-blouse");
const afterLink = await store.enqueueVisualWork({ businessId: business, imageId: secondImage.id, processor });
assert.equal(afterLink?.job.id, pendingJob.job.id);
assert.equal(afterLink?.reused, true);

// A preview must be readable without declaring the job complete or reusable.
const previewImage = await store.storePhotograph(business, Buffer.concat([png, Buffer.from("preview")]), { name: "preview.png", type: "image/png" }, {});
const progressive = await store.enqueueVisualWork({ businessId: business, imageId: previewImage.id });
assert.ok(progressive);
const previewClaim=await claimGarment('preview-test',60,progressive.job.id);assert.ok(previewClaim);
assert.equal(await publishGarment(previewClaim,'preview',{output:ready}),true);
await until(async () => {
  const current = await store.locateJob(progressive.job.id);
  return current && (await store.jobWithResult(current)).result ? "preview" : null;
}, "preview");
const during = await store.jobWithResult((await store.locateJob(progressive.job.id))!);
assert.equal(during.status, "processing");
assert.ok(during.result);
assert.equal(await publishGarment(previewClaim,'complete',{status:'needs_review',output:ready}),true);
await until(async () => (await store.locateJob(progressive.job.id))?.status, "needs_review");

const correction = await store.saveCorrection({ businessId: business, productId: "prod-blouse", imageId: secondImage.id, lineId: "line-2", field: "visualCollar", regionId: "region-neck", originalValue: "Not identified", correctedValue: "V-neck", source: "purchase", reviewer: "Asha", modelId: "threadflo.garment-layout-heuristics", modelVersion: "1.0.0" });
assert.equal(correction.verified, false);
assert.equal(correction.hosted, false);
const masters = await store.catalog(business);
const blouse = masters.find(item => item.productId === "prod-blouse");
assert.ok(blouse);
assert.equal(blouse?.corrections[0]?.correctedValue, "V-neck");
assert.equal(blouse?.corrections[0]?.verified, false);
assert.equal((await store.catalog(other)).length, 0);

const broken = await store.storePhotograph(business, Buffer.concat([png, Buffer.from("retry")]), { name: "retry.png", type: "image/png" }, { productId: "prod-retry" });
const failed = await store.enqueueVisualWork({ businessId: business, imageId: broken.id, processor: flaky });
assert.ok(failed);
await finish(failed.job.id,flaky);
await until(async () => (await store.locateJob(failed.job.id))?.status, "failed");
const retried = await store.enqueueVisualWork({ businessId: business, imageId: broken.id, retry: true, processor: flaky });
assert.ok(retried);
assert.notEqual(retried.job.id, failed.job.id);
await finish(retried.job.id,flaky);
await until(async () => (await store.locateJob(retried.job.id))?.status, "needs_review");

store.resetVisualRuntimeForTests();
const crashedImage = await store.storePhotograph(business, Buffer.concat([png, Buffer.from("crash")]), { name: "crash.png", type: "image/png" }, { productId: "prod-crash" });
const crashedId = "11111111-1111-4111-8111-111111111111";
const now = new Date(Date.now() - 60_000).toISOString();
const { writeFile, mkdir } = await import("node:fs/promises");
const root = store.visualDataRoot();
await mkdir(path.join(root, business, "jobs"), { recursive: true });
await mkdir(path.join(root, "indexes", "jobs"), { recursive: true });
await writeFile(path.join(root, business, "jobs", `${crashedId}.json`), JSON.stringify({ id: crashedId, businessId: business, imageId: crashedImage.id, sha256: crashedImage.sha256, pipelineVersion: store.VISUAL_PIPELINE_VERSION, status: "processing", attempt: 1, error: null, stages: [], createdAt: now, updatedAt: now, startedAt: now, completedAt: null, productId: "prod-crash", draftLineId: null, inputs: null }));
await writeFile(path.join(root, "indexes", "jobs", `${crashedId}.json`), JSON.stringify({ businessId: business }));
await store.resumeInterruptedJobs(processor);
const recovered = await store.locateJob(crashedId);
assert.equal(recovered?.status,'processing');
assert.equal(recovered?.attempt,1); // Legacy jobs are NOT silently adopted on read.

await store.saveDraft(business, "threadflo:draft:v1:grp-generic:u-owner:ent:pe", 20, { lines: [{ id: "line-2", photo: blouse?.url, visualCollar: "V-neck", visualReview: "edited" }] });
const draft = await store.readDraft(business, "threadflo:draft:v1:grp-generic:u-owner:ent:pe");
assert.equal((draft?.doc as { lines: { visualCollar: string }[] }).lines[0].visualCollar, "V-neck");
assert.equal(await store.readDraft(other, "threadflo:draft:v1:grp-generic:u-owner:ent:pe"), null);

assert.equal(canRead(business, other), false);
assert.equal(canRead(business, business), true);
assert.equal(canReadJob(business, other), false);
assert.equal(canReadJob(null, "vision-lab"), true);
assert.equal(canReadJob(null, business), false);
assert.equal(bindBusiness(other, "supabase", business), null);
assert.equal(bindBusiness(business, "supabase", business), business);

const local = { savedAt: 10, doc: { lines: [{ id: "a" }] } as never };
const remote = { savedAt: 30, doc: { lines: [{ id: "b", visualCollar: "V-neck" }] } as never };
assert.equal(chooseDraft(local, remote)?.doc.lines[0].id, "b");
const stripped = stripTransientPhotos({ lines: [{ id: "a", photo: "blob:local", visualImageId: image.id }] } as never, business);
assert.equal(stripped.lines[0].photo, `/api/visual-decomposition/photos/${business}/${image.id}`);
const patch = masterPatch({ productId: "prod-blouse", imageId: secondImage.id, url: "/photo", sha256: secondImage.sha256, jobId: pendingJob.job.id, jobStatus: "ready", inputs: { observedHex: "#6a7a4a", borderBands: 2, motifGroups: 4 }, corrections: [{ field: "visualCollar", originalValue: "Not identified", correctedValue: "V-neck", verified: false, createdAt: now }] }, "Blouse", "");
assert.equal(patch.visualCollar, "V-neck");
assert.equal(patch.visualReview, "edited");
assert.equal(patch.visualType, "Blouse");
assert.notEqual(patch.visualReview, "verified");
assert.equal(ownerSuggestions({ category: "", fabric: "", observedHex: "", borderBands: 0, motifGroups: 0 }).visualCollar, "Not identified");
assert.equal(store.supabaseWritesEnabled(), false);
const hostedA = "11111111-1111-4111-8111-111111111111";
const hostedB = "22222222-2222-4222-8222-222222222222";
assert.equal(resolveHostedBusiness(hostedA, "grp-generic").businessId, hostedA);
assert.equal(resolveHostedBusiness(hostedA, hostedB).error, 403);
assert.equal(resolveHostedBusiness(null, hostedA).error, 401);
assert.equal(hostedAnalysisStatus("ready"), "needs_review");
assert.equal(hostedAnalysisStatus("queued"), "processing");
assert.notEqual(hostedAnalysisStatus("needs_review"), "confirmed");
assert.equal(correctionRecord({ field: "visualCollar", originalValue: "Not identified", correctedValue: "V-neck", createdAt: now, reviewer: "Asha" }).verified, false);
assert.equal(pathBelongsToBusiness(`business/${hostedB}/item_images/photo`, hostedA), false);
assert.deepEqual(regionInsertOrder([{ id: hostedB, parentId: hostedA }, { id: hostedA, parentId: null }]).map(item => item.id), [hostedA, hostedB]);
assert.equal(legacyPhotoAction("/uploads/1790305998562-garment_patchwork.jpg")?.kind, "upload");
assert.equal(legacyPhotoAction(`/api/visual-decomposition/photos/grp-generic/${hostedA}`)?.kind, "adopt");
assert.equal(legacyPhotoAction(`/api/visual-decomposition/photos/${hostedA}/${hostedB}`), null);

await rm(store.visualDataRoot(), { recursive: true, force: true });
await closeGarmentDB();
console.log("PASS visual persistence: photographs, fenced jobs/partial results, corrections, explicit retry, legacy non-adoption, and tenant checks");
}

void main().catch(error=>{console.error(error);process.exitCode=1;void closeGarmentDB();});
