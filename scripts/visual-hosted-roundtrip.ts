/**
 * Proves the private bucket and existing vision tables with the staging project.
 * Loads .env.local.staging in this process only. Does not print credentials.
 * Removes every row and object it creates.
 */
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

function loadStaging() {
  const file = path.join(process.cwd(), ".env.local.staging");
  const raw = readFileSync(file, "utf8");
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const key = t.slice(0, i).trim();
    let value = t.slice(i + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if ((key.includes("KEY") || key.includes("ANON")) && value.includes("eyJ") && !value.startsWith("eyJ")) value = value.slice(value.indexOf("eyJ"));
    if (!process.env[key]) process.env[key] = value;
  }
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (anon.startsWith("eyJ")) {
    const payload = JSON.parse(Buffer.from(anon.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
    if (payload.ref) process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${payload.ref}.supabase.co`;
  }
}

async function main() {
  loadStaging();
  process.env.THREADFLO_VISUAL_DATA = await mkdtemp(path.join(tmpdir(), "threadflo-hosted-"));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  assert.ok(url && anonKey && serviceKey, "Staging URL, anon key, and service role key are required");
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const store = await import("../lib/server/visual-store");
  const mirror = await import("../lib/server/visual-supabase-mirror");
  const schema = await mirror.hostedSchema();
  assert.equal(schema, "vision", "Migration 016 is not applied; photographs use vision_documents");
  const profiles = await admin.from("user_profiles").select("user_id,business_id").limit(20);
  assert.equal(profiles.error, null);
  const profile = (profiles.data || []).find(row => row.user_id && row.business_id);
  assert.ok(profile, "A user profile with a business UUID is required");
  const businessId = String(profile.business_id);
  const userId = String(profile.user_id);
  const other = (profiles.data || []).map(row => String(row.business_id)).find(id => id !== businessId) || "33333333-3333-4333-8333-333333333333";
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const productId = `threadflo-hosted-probe-${Date.now()}`;
  let imageId = "";
  let jobId = "";
  let objectPath = "";
  try {
    const image = await store.storePhotograph(businessId, png, { name: "probe.png", type: "image/png" }, { productId, userId });
    imageId = image.id;
    objectPath = image.objectPath || "";
    assert.equal(image.hosted, true, "Photograph was not stored in Supabase");
    assert.ok(objectPath.startsWith(`business/${businessId}/`));
    const localBlob = path.join(store.visualDataRoot(), businessId, "blobs", image.sha256);
    await rm(localBlob, { force: true });
    const restored = await store.readImageBytes(businessId, image.id);
    assert.equal(restored?.body.equals(png), true, "Private bucket did not restore the photograph");
    assert.equal(await store.readImageBytes(other, image.id), null);

    const anonObject = await fetch(`${url}/storage/v1/object/satvaseekr-evidence/${objectPath}`, { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` } });
    assert.notEqual(anonObject.status, 200);
    const anonRows = await anon.from("vision_documents").select("id").eq("id", image.id);
    assert.equal(anonRows.data?.length || 0, 0);

    const job = { id: crypto.randomUUID(), businessId, imageId: image.id, sha256: image.sha256, pipelineVersion: store.VISUAL_PIPELINE_VERSION, status: "processing" as const, attempt: 1, error: null, stages: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), startedAt: new Date().toISOString(), completedAt: null, productId, draftLineId: null, inputs: null };
    jobId = job.id;
    assert.equal(await mirror.mirrorVisualRun(job), true);
    const analysis = await admin.from("item_image_analyses").select("status,suggested_attributes_json").eq("id", job.id).single();
    assert.equal(analysis.data?.status, "processing");
    assert.equal(analysis.data?.suggested_attributes_json?.verified, false);

    const queued = (await mirror.hostedProcessingJobs(businessId)).find(item => item.jobId === job.id);
    assert.ok(queued, "Processing job was not visible for recovery");
    await store.recoverHostedJob(queued, async () => ({ pipelineRun: { status: "ready", stages: [], id: job.id, version: "test", createdAt: job.createdAt, inputSha256: image.sha256 }, observations: [], regions: [], image: { width: 1, height: 1 } }) as never);
    assert.equal((await store.locateJob(job.id))?.status, "ready");
    const finished = await admin.from("item_image_analyses").select("status,confirmed_at,confirmed_by").eq("id", job.id).single();
    assert.equal(finished.data?.status, "needs_review");
    assert.equal(finished.data?.confirmed_at, null);
    assert.equal(finished.data?.confirmed_by, null);

    const correction = await store.saveCorrection({ businessId, productId, imageId: image.id, lineId: "line", field: "visualCollar", regionId: "line", originalValue: "Not identified", correctedValue: "V-neck", source: "purchase", reviewer: "Owner", reviewerUserId: userId, modelId: "threadflo.garment-layout-heuristics", modelVersion: "1.0.0" });
    assert.equal(correction.verified, false);
    assert.equal(correction.hosted, true);
    const saved = await admin.from("item_image_analyses").select("status,suggested_attributes_json,confirmed_attributes_json").eq("id", job.id).single();
    const human = saved.data?.suggested_attributes_json?.humanCorrections || [];
    assert.equal(human.at(-1)?.correctedValue, "V-neck");
    assert.equal(human.at(-1)?.verified, false);
    assert.equal(saved.data?.status, "needs_review");
    assert.equal(saved.data?.confirmed_attributes_json, null);

    const masters = await store.catalog(businessId);
    assert.equal(masters.find(item => item.productId === productId)?.corrections.at(-1)?.correctedValue, "V-neck");
    assert.equal((await store.catalog(other)).find(item => item.productId === productId), undefined);
    console.log("PASS hosted visual roundtrip: private bucket, vision tables, recovery, correction, and cross-business catalog");
  } finally {
    if (jobId) await admin.from("item_image_analyses").delete().eq("business_id", businessId).eq("image_id", imageId);
    if (imageId) await admin.from("vision_documents").delete().eq("id", imageId).eq("business_id", businessId);
    if (objectPath || (jobId && imageId)) await admin.storage.from("satvaseekr-evidence").remove([objectPath, `business/${businessId}/item_images/product_photo/${imageId}/results/${jobId}.json`].filter(Boolean));
    await rm(process.env.THREADFLO_VISUAL_DATA, { recursive: true, force: true });
  }
}

void main();
