/**
 * Signed-in staging check. Creates temporary users, then deletes them and
 * only the photographs this run stored. Does not print secrets.
 */
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function loadEnv(file: string) {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if ((key.includes("KEY") || key.includes("ANON")) && value.includes("eyJ") && !value.startsWith("eyJ")) value = value.slice(value.indexOf("eyJ"));
    if (!process.env[key]) process.env[key] = value;
  }
}

const base = "http://localhost:3000";

async function api(token: string | null, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${base}${path}`, { ...init, headers });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* binary or empty */ }
  return { status: response.status, json, text: text.slice(0, 240) };
}

async function main() {
  loadEnv(".env.local");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const businesses = await admin.from("businesses").select("id").limit(5);
  if (businesses.error || !businesses.data?.length) throw new Error(businesses.error?.message || "No businesses");
  const businessA = String(businesses.data[0].id);
  let businessB = businesses.data[1] ? String(businesses.data[1].id) : "";
  let createdBusiness = false;
  if (!businessB) {
    const created = await admin.from("businesses").insert({ name: "Threadflo visual isolation probe" }).select("id").single();
    if (created.error || !created.data) throw new Error(created.error?.message || "Could not create isolation business");
    businessB = String(created.data.id);
    createdBusiness = true;
  }
  const createdUsers: string[] = [];
  const imageIds: string[] = [];
  try {
    const userA = await temporaryUser(admin, url, anonKey, businessA, createdUsers);
    const userB = await temporaryUser(admin, url, anonKey, businessB, createdUsers);
    const session = await api(userA.token, "/api/visual-decomposition/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessId: "grp-generic" }) });
    if (session.status !== 200 || session.json?.businessId !== businessA || session.json?.hosted !== true) {
      throw new Error(`session ${session.status} ${session.text}`);
    }

    const bytes = readFileSync("public/visual-decomposition/garment_patchwork.jpg");
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: "image/jpeg" }), "garment_patchwork.jpg");
    form.append("businessId", businessA);
    form.append("productId", "probe-garment");
    const lineId = randomUUID();
    form.append("draftLineId", lineId);
    const uploaded = await api(userA.token, "/api/visual-decomposition/photos", { method: "POST", body: form });
    if (uploaded.status !== 200 || uploaded.json?.hosted !== true) throw new Error(`upload ${uploaded.status} ${uploaded.text}`);
    const imageId = String(uploaded.json.imageId);
    imageIds.push(imageId);
    const photoPath = `/api/visual-decomposition/photos/${businessA}/${imageId}`;

    const started = await api(userA.token, "/api/visual-decomposition/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ imageId, businessId: businessA }) });
    if (started.status !== 202 || !started.json?.id) throw new Error(`job ${started.status} ${started.text}`);
    const jobId = String(started.json.id);
    let jobStatus = String(started.json.status);
    for (let attempt = 0; attempt < 80 && (jobStatus === "queued" || jobStatus === "processing"); attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const job = await api(userA.token, `/api/visual-decomposition/jobs/${jobId}`);
      jobStatus = String(job.json?.status || job.status);
      if (job.json?.error) jobStatus = `${jobStatus}:${job.json.error}`;
    }
    if (!jobStatus.startsWith("ready") && !jobStatus.startsWith("needs_review")) throw new Error(`analysis ${jobStatus}`);

    const correction = await api(userA.token, "/api/visual-decomposition/corrections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ correctedValue: "V-neck", originalValue: "Not identified", businessId: businessA, productId: "probe-garment", imageId, lineId, field: "visualCollar", regionId: lineId, reviewer: "Owner" }),
    });
    if (correction.status !== 200 || correction.json?.hosted !== true || correction.json?.verified !== false) throw new Error(`correction ${correction.status} ${correction.text}`);

    const catalog = await api(userA.token, "/api/visual-decomposition/catalog");
    const masters = Array.isArray(catalog.json?.masters) ? catalog.json.masters as Array<Record<string, unknown>> : [];
    const master = masters.find(item => item.imageId === imageId);
    if (!master || master.sha256 !== uploaded.json.sha256) throw new Error("catalog did not return the hosted photograph");
    const corrections = Array.isArray(master.corrections) ? master.corrections as Array<Record<string, unknown>> : [];
    if (corrections.at(-1)?.correctedValue !== "V-neck" || corrections.at(-1)?.verified !== false) throw new Error("catalog correction was not retained");

    const again = await api(userA.token, "/api/visual-decomposition/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ imageId, businessId: businessA }) });
    if (again.json?.reused !== true || again.json?.id !== jobId) throw new Error(`reuse ${again.status} ${again.text}`);

    const reload = await api(userA.token, photoPath);
    if (reload.status !== 200) throw new Error(`reload photo ${reload.status}`);

    const otherPhoto = await api(userB.token, photoPath);
    const otherJob = await api(userB.token, `/api/visual-decomposition/jobs/${jobId}`);
    const otherCatalog = await api(userB.token, "/api/visual-decomposition/catalog");
    const otherMasters = Array.isArray(otherCatalog.json?.masters) ? otherCatalog.json.masters as Array<Record<string, unknown>> : [];
    if (otherPhoto.status !== 404 || otherJob.status !== 404 || otherMasters.some(item => item.imageId === imageId)) throw new Error(`cross-business photo ${otherPhoto.status} job ${otherJob.status}`);

    const anonymousPhoto = await api(null, photoPath);
    const anonymousJob = await api(null, `/api/visual-decomposition/jobs/${jobId}`);
    const anonymousCatalog = await api(null, "/api/visual-decomposition/catalog");
    if (anonymousPhoto.status !== 401 || anonymousJob.status !== 401 || anonymousCatalog.status !== 401) throw new Error(`anonymous photo ${anonymousPhoto.status} job ${anonymousJob.status} catalog ${anonymousCatalog.status}`);

    const legacy = await api(userA.token, "/api/visual-decomposition/photos/reconcile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "upload", path: "/uploads/1790305998562-garment_patchwork.jpg", productId: "probe-garment", draftLineId: lineId }) });
    if (legacy.status !== 200 || legacy.json?.hosted !== true) throw new Error(`reconcile ${legacy.status} ${legacy.text}`);
    if (legacy.json?.imageId && legacy.json.imageId !== imageId) imageIds.push(String(legacy.json.imageId));

    const stored = await admin.from("visual_product_images").select("id,original_object_path").eq("id", imageId).eq("business_id", businessA).maybeSingle();
    const savedCorrection = await admin.from("visual_human_corrections").select("corrected_value").eq("business_id", businessA).eq("corrected_by", userA.userId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!stored.data?.original_object_path?.startsWith(`business/${businessA}/`)) throw new Error("image row missing");
    if (savedCorrection.data?.corrected_value?.verified !== false || savedCorrection.data?.corrected_value?.value !== "V-neck") throw new Error("hosted correction missing");

    console.log("PASS signed-in staging workflow");
    console.log(JSON.stringify({ sessionBusinessIsUuid: true, hosted: true, analysis: jobStatus.split(":")[0], reused: true, correctionVerified: false, crossBusiness: "404", anonymous: "401", reconciledHosted: true }));
  } finally {
    for (const imageId of imageIds) await removeVisual(admin, imageId);
    for (const userId of createdUsers) await admin.from("visual_human_corrections").delete().eq("corrected_by", userId);
    for (const userId of createdUsers) {
      await admin.from("user_profiles").delete().eq("user_id", userId);
      await admin.auth.admin.deleteUser(userId);
    }
    if (createdBusiness) await admin.from("businesses").delete().eq("id", businessB);
  }
}

async function temporaryUser(admin: SupabaseClient, url: string, anonKey: string, businessId: string, createdUsers: string[]) {
  const password = randomBytes(18).toString("base64url");
  const email = `threadflo-visual-${randomUUID()}@example.com`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || "Could not create user");
  createdUsers.push(created.data.user.id);
  const profile = await admin.from("user_profiles").insert({ user_id: created.data.user.id, business_id: businessId, full_name: "Visual probe", role: "owner" });
  if (profile.error) throw new Error(profile.error.message);
  const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await anon.auth.signInWithPassword({ email, password });
  if (signed.error || !signed.data.session) throw new Error(signed.error?.message || "Sign-in failed");
  return { token: signed.data.session.access_token, userId: created.data.user.id };
}

async function removeVisual(admin: SupabaseClient, imageId: string) {
  const runs = await admin.from("visual_pipeline_runs").select("id").eq("image_id", imageId);
  const runIds = (runs.data || []).map(row => row.id as string);
  for (const runId of runIds) {
    await admin.from("visual_observations").delete().eq("pipeline_run_id", runId);
    await admin.from("visual_embeddings").delete().eq("pipeline_run_id", runId);
    await admin.from("visual_spatial_relationships").delete().eq("pipeline_run_id", runId);
    await admin.from("visual_landmarks").delete().eq("pipeline_run_id", runId);
    for (let pass = 0; pass < 8; pass += 1) {
      const regions = await admin.from("visual_regions").select("id,parent_region_id").eq("pipeline_run_id", runId);
      const rows = regions.data || [];
      if (!rows.length) break;
      const parents = new Set(rows.map(row => row.parent_region_id).filter(Boolean));
      const leaves = rows.filter(row => !parents.has(row.id)).map(row => row.id as string);
      if (!leaves.length) break;
      await admin.from("visual_regions").delete().in("id", leaves);
    }
    await admin.from("visual_pipeline_runs").delete().eq("id", runId);
  }
  await admin.from("visual_human_corrections").delete().eq("subject_id", imageId);
  const image = await admin.from("visual_product_images").select("original_object_path").eq("id", imageId).maybeSingle();
  if (image.data?.original_object_path) await admin.storage.from("satvaseekr-evidence").remove([image.data.original_object_path]);
  await admin.from("visual_product_images").delete().eq("id", imageId);
}

void main();
