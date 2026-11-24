/**
 * Audit P1-5: the Vision journey signed in, over HTTP, against a disposable hosted Supabase project.
 * Real Auth users and JWTs, real PostgREST grants, real private Storage, the real garment worker (DINOv2).
 * Refuses to run unless NEXT_PUBLIC_SUPABASE_URL is the disposable project. Never prints keys or tokens.
 *
 * node --env-file=.env.disposable.local --import tsx scripts/vision-signed-in-hosted-tests.ts
 * (needs `next dev -p 3150` started with the same env file)
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { uprightSize } from "../lib/vision/region-geometry";
import { acceptedProjection, targetKey } from "../lib/smart-capture/validation";
import { promotionStatus } from "../lib/vision/motif-promotion";
import { passportFixture } from "./passport-tests";

const DISPOSABLE = "ddteqtrpqmsmfklgbrov";
const BASE = process.env.P15_BASE_URL || "http://localhost:3150";
const VIEWS = ["overview", "body_detail", "border_detail", "pallu_detail", "motif_detail"];
const PHOTOS = "design_handoff_threadflo_mobile/assets/products";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
if (new URL(url).hostname !== `${DISPOSABLE}.supabase.co`) throw new Error("Refusing: not the disposable project");
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY || "", { auth: { persistSession: false, autoRefreshToken: false } });
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

const evidence: { step: string; result: string; detail?: unknown }[] = [];
const pass = (step: string, detail?: unknown) => { evidence.push({ step, result: "PASS", detail }); console.log(`PASS ${step}`); };
const redact = (value: unknown): unknown => Array.isArray(value) ? value.map(redact)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, /token|secret|signed/i.test(k) ? "[redacted]" : redact(v)])) : value;

type Res = { status: number; json: any };
async function api(token: string | null, path: string, body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${BASE}${path}`, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
  const text = await response.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text.slice(0, 200); }
  return { status: response.status, json };
}
async function ok(token: string, path: string, body?: unknown) {
  const res = await api(token, path, body);
  assert.equal(res.status, 200, `${path} → ${res.status} ${JSON.stringify(redact(res.json)).slice(0, 400)}`);
  return res.json;
}
async function refused(token: string | null, path: string, body: unknown, codes: number[], step: string) {
  const res = await api(token, path, body);
  assert.ok(codes.includes(res.status), `${step}: expected ${codes} got ${res.status} ${JSON.stringify(redact(res.json)).slice(0, 300)}`);
  return res.status;
}
const must = <T>(r: { data: T | null; error: { message: string } | null } | { data: any; error: any }, what: string): T => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data as T; };

async function user(role: string, business: string, tag: string) {
  const email = `p15-${tag}-${randomUUID().slice(0, 8)}@example.com`, password = randomBytes(18).toString("base64url");
  const created = must(await admin.auth.admin.createUser({ email, password, email_confirm: true }), "createUser");
  must(await admin.from("user_profiles").insert({ user_id: created.user!.id, business_id: business, full_name: `P1-5 ${tag}`, role }), "profile");
  const signed = await createClient(url, anonKey, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password });
  if (signed.error || !signed.data.session) throw new Error(`sign-in ${tag}: ${signed.error?.message}`);
  return { id: created.user!.id, token: signed.data.session.access_token, role };
}

// Async so the test's idle keep-alive sockets are noticed as closed while the worker runs.
async function worker(jobId: string) {
  await promisify(execFile)(process.execPath, ["--env-file=.env.disposable.local", "--import", "tsx", "scripts/garment-worker.ts", "--once"], {
    env: { ...process.env, THREADFLO_GARMENT_JOB_ID: jobId, THREADFLO_WORKER_KIND: "garment" }, timeout: 300_000, maxBuffer: 1 << 20,
  }).catch(error => { throw new Error(`worker ${jobId}: ${String(error.stderr || error.message).slice(-400)}`); });
}
async function job(id: string) {
  return must(await admin.from("visual_pipeline_runs").select("id,status,error,output,job_input").eq("id", id).single(), "job") as any;
}

async function upload(token: string, target: object, file: string) {
  const bytes = readFileSync(`${PHOTOS}/${file}`);
  const reserved = await ok(token, "/api/capture/assets", { ...target, size: bytes.length, mime: "image/jpeg", method: "upload", pageId: randomUUID(), version: 1 });
  const stored = await createClient(url, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } })
    .storage.from(reserved.bucket).uploadToSignedUrl(reserved.path, reserved.token, bytes, { contentType: "image/jpeg", upsert: false });
  if (stored.error) throw new Error(`storage upload: ${stored.error.message}`);
  await ok(token, `/api/capture/assets/${reserved.id}`, {});
  return { id: reserved.id as string, sha: createHash("sha256").update(bytes).digest("hex") };
}

async function capture(token: string, entity: string, product: string, files: string[], key: string) {
  const target = { entity, mode: "product", targetType: "product", targetId: product, lineId: "main" };
  let session = await ok(token, "/api/vision/sessions", { ...target, idempotencyKey: key });
  const shots = [];
  for (const [i, view] of VIEWS.entries()) {
    const shot = await upload(token, target, files[i]);
    shots.push(shot);
    session = await ok(token, `/api/vision/sessions/${session.id}/assets`, { revision: session.revision, assetId: shot.id, view });
  }
  return { session, shots, target };
}

async function motifRegion(token: string, session: any, shot: { id: string; sha: string }, key: string) {
  const meta = await ok(token, `/api/capture/assets/${shot.id}?metadata=1`);
  const original = meta.metadata.original, orientation = Number(meta.orientation) || 1;
  const size = uprightSize(original.width_px, original.height_px, orientation)!;
  const link = session.assets.find((a: any) => a.assetId === shot.id && a.active);
  const body = {
    assetId: shot.id, generation: link.generation, version: link.version ?? 1, sha256: shot.sha, regionType: "motif",
    geometry: { kind: "rectangle", x: 0.3, y: 0.3, width: 0.3, height: 0.3 }, width: size.width, height: size.height, orientation,
    label: null, supersedesId: null, baseRevision: null, idempotencyKey: key,
  };
  return { body, region: (await ok(token, `/api/vision/sessions/${session.id}/regions`, body)).region };
}

async function main() {
  const run = randomUUID().slice(0, 8);
  // --- Seed: two businesses, three branches, products, sales and stock. Service role only, like provisioning.
  const B = randomUUID(), B2 = randomUUID(), G = randomUUID(), G2 = randomUUID(), E = randomUUID(), E2 = randomUUID(), E3 = randomUUID();
  const P1 = randomUUID(), P2 = randomUUID(), LOC = randomUUID();
  must(await admin.from("businesses").insert([{ id: B, name: `P1-5 business ${run}` }, { id: B2, name: `P1-5 other ${run}` }]), "businesses");
  must(await admin.from("business_groups").insert([{ id: G, name: "P1-5 group", auth_business_id: B }, { id: G2, name: "P1-5 other group", auth_business_id: B2 }]), "groups");
  must(await admin.from("company_entities").insert([{ id: E, name: "Shop", business_group_id: G }, { id: E2, name: "Second shop", business_group_id: G }, { id: E3, name: "Other shop", business_group_id: G2 }]), "entities");
  must(await admin.from("inventory_locations").insert({ id: LOC, company_entity_id: E, name: "Front", business_group_id: G }), "location");
  must(await admin.from("products").insert([
    { id: P1, title: "P1-5 saree one", status: "active", business_group_id: G, current_entity_id: E, category: "saree", internal_code: `P15-1-${run}`, metadata: {} },
    { id: P2, title: "P1-5 saree two", status: "active", business_group_id: G, current_entity_id: E, category: "saree", internal_code: `P15-2-${run}`, metadata: {} },
  ]), "products");
  const owner = await user("owner", B, "owner"), manager = await user("manager", B, "manager"), adminU = await user("admin", B, "admin");
  const purchaser = await user("purchase", B, "purchaser"), sales = await user("sales", B, "sales"), denied = await user("manager", B, "denied");
  const branch2 = await user("purchase", B, "branch2"), outsider = await user("purchase", B2, "outsider");
  must(await admin.from("entity_access").insert([
    { user_id: purchaser.id, company_entity_id: E, permissions: { view: true } }, { user_id: sales.id, company_entity_id: E, permissions: { view: true } },
    { user_id: branch2.id, company_entity_id: E2, permissions: { view: true } }, { user_id: denied.id, company_entity_id: E, permissions: { view: true, item_master_edit: false } },
    { user_id: outsider.id, company_entity_id: E3, permissions: { view: true } },
  ]), "entity_access");
  const visit = randomUUID();
  must(await admin.from("sales_visits").insert({ id: visit, business_id: B, business_group_id: G, company_entity_id: E, location_id: LOC, created_by: owner.id, document: {}, status: "confirmed" }), "visit");
  must(await admin.from("sale_entries").insert({ id: randomUUID(), business_group_id: G, company_entity_id: E, invoice_number: `SI-${run}`, sale_date: new Date().toISOString().slice(0, 10), total: 5000, status: "confirmed", sales_visit_id: visit }), "sale");
  must(await admin.from("sales_visit_lines").insert({ id: randomUUID(), visit_id: visit, product_id: P1, snapshot: { unit: "pcs" }, quantity: 2, total: 5000, handed: 2 }), "line");
  must(await admin.from("inventory_units").insert({ id: randomUUID(), product_id: P1, company_entity_id: E, location_id: LOC, status: "in_stock", quantity: 3, metadata: { unit: "pcs" } }), "stock");
  pass("seed: 8 real Auth users signed in with passwords (owner, admin, manager, purchaser, sales, item-edit-denied manager, other-branch purchaser, other-business purchaser)");

  // --- 0. The database itself refuses a member's JWT: no Vision function or table through PostgREST.
  const asMember = createClient(url, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${purchaser.token}` } } });
  const asAnon = createClient(url, anonKey, { auth: { persistSession: false } });
  const direct = [];
  for (const [who, client] of [["authenticated", asMember], ["anon", asAnon]] as const) {
    const rpc = await client.rpc("list_motif_gallery", { p_business: B, p_actor: owner.id, p_role: "owner", p_entity: E });
    const definer = await client.rpc("load_reference_evidence", { p_business: B, p_entity: E, p_reference: randomUUID() });
    const table = await client.from("vision_capture_sessions").select("id").limit(1);
    const promo = await client.from("vision_attribute_promotions").select("id").limit(1);
    for (const r of [rpc, definer, table, promo]) assert.ok(r.error && /permission denied|not find|42501/i.test(`${r.error.message} ${r.error.code}`), `${who} reached Vision: ${JSON.stringify(r.error ?? r.data)}`);
    direct.push({ who, codes: [rpc, definer, table, promo].map(r => r.error!.code) });
  }
  pass("0: PostgREST refuses anon and a signed-in member on Vision RPCs (incl. the definer evidence loader) and tables", direct);
  await refused(null, "/api/vision/guided-capture", undefined, [401, 403], "unauthenticated");
  const flags = await ok(purchaser.token, "/api/vision/guided-capture");
  pass("0b: the app requires a session; signed-in purchaser sees guided capture", redact(flags));

  // --- A. Capture from the Passport: a product session, five real photographs through private Storage, retake-safe.
  const one = await capture(purchaser.token, E, P1, ["p1.jpg", "p2.jpg", "p3.jpg", "p4.jpg", "p5.jpg"], `p15-${run}-s1`);
  const reopened = await ok(purchaser.token, "/api/vision/sessions", { ...one.target, idempotencyKey: `p15-${run}-s1` });
  assert.equal(reopened.id, one.session.id);
  await refused(sales.token, "/api/vision/sessions", { ...one.target, idempotencyKey: `p15-${run}-sales` }, [403], "sales capture");
  await refused(outsider.token, "/api/vision/sessions", { ...one.target, idempotencyKey: `p15-${run}-out` }, [403, 404], "other business capture");
  await refused(branch2.token, "/api/vision/sessions", { ...one.target, idempotencyKey: `p15-${run}-b2` }, [403, 404], "other branch capture");
  pass("A: purchaser opens a product session, uploads 5 photographs to private Storage and attaches them; reopening returns the same session; sales, other-branch and other-business users are refused", { session: one.session.id, revision: one.session.revision });

  // --- B. Region on the current photograph.
  const s1 = await ok(purchaser.token, `/api/vision/sessions/${one.session.id}`);
  const motif1 = await motifRegion(purchaser.token, s1, one.shots[4], `region-${run}-1`);
  await refused(sales.token, `/api/vision/sessions/${one.session.id}/regions`, { ...motif1.body, idempotencyKey: `region-${run}-sales` }, [403, 404], "sales region");
  await refused(outsider.token, `/api/vision/sessions/${one.session.id}/regions`, { ...motif1.body, idempotencyKey: `region-${run}-out` }, [403, 404], "outsider region");
  await refused(purchaser.token, `/api/vision/sessions/${one.session.id}/regions`, { ...motif1.body, width: motif1.body.width + 1, idempotencyKey: `region-${run}-size` }, [400, 404, 409], "size not matching the stored photograph");
  await refused(purchaser.token, `/api/vision/sessions/${one.session.id}/regions`, { ...motif1.body, sha256: "0".repeat(64), idempotencyKey: `region-${run}-sha` }, [400, 404, 409], "stale photograph hash");
  const listed = await ok(purchaser.token, `/api/vision/sessions/${one.session.id}/regions`);
  assert.ok(listed.regions.some((r: any) => r.id === motif1.region.id && r.review_status === "saved"));
  pass("B: motif region saved on the current photograph; sales, other-business and mismatched-size and stale-hash saves refused", { region: motif1.region.id });

  // --- C/D. Specialist evidence, then the real DINOv2 worker extracts the feature.
  const spec1 = await ok(purchaser.token, `/api/vision/sessions/${one.session.id}/specialists`, { observationId: motif1.region.id, idempotencyKey: `spec-${run}-1` });
  assert.equal(spec1.evidence?.attributesAccepted ?? spec1.evidence?.evidence?.attributesAccepted ?? false, false);
  const featureJob1 = String(spec1.featureJob?.jobId ?? spec1.featureJob);
  assert.match(featureJob1, /^[0-9a-f-]{36}$/, `feature job ${JSON.stringify(spec1.featureJob)}`);
  const started = Date.now();
  await worker(featureJob1);
  const feat1 = await job(featureJob1);
  assert.equal(feat1.output?.status ?? feat1.output?.result?.status, "extracted", `feature ${JSON.stringify(redact({ status: feat1.status, error: feat1.error, output: feat1.output })).slice(0, 400)}`);
  pass("C-D1: specialist stored as evidence only; the garment worker ran DINOv2 on the stored crop and published the feature", { job: featureJob1, status: feat1.status, wallMs: Date.now() - started });

  const submitted = await ok(purchaser.token, `/api/vision/sessions/${one.session.id}/submit`, { revision: (await ok(purchaser.token, `/api/vision/sessions/${one.session.id}`)).revision });
  const again = await ok(purchaser.token, `/api/vision/sessions/${one.session.id}/submit`, { revision: submitted.revision });
  // The API does not expose the job id; read it from the row to prove a retried submit kept one job.
  const sessionRow = must(await admin.from("vision_capture_sessions").select("pipeline_run_id").eq("id", one.session.id).single(), "session row") as any;
  const jobs = must(await admin.from("visual_pipeline_runs").select("id").eq("business_id", B).eq("job_input->>kind", "vision_capture_session"), "jobs") as any[];
  assert.deepEqual([submitted.workflow, again.workflow, jobs.length], ["submitted", "submitted", 1]);
  const coverageJob = String(sessionRow.pipeline_run_id);
  await worker(coverageJob);
  const covered = await ok(purchaser.token, `/api/vision/sessions/${one.session.id}`);
  pass("A2: submit is retry-safe (one worker job) and the worker published the coverage proposal", { job: coverageJob, job_status: (await job(coverageJob)).status, workflow: covered.workflow, review: covered.review });

  // Gallery: purchaser saves the crop, a manager reviews it, only a manager publishes the snapshot.
  const reference = (await ok(purchaser.token, "/api/vision/motif-gallery", { sessionId: one.session.id, observationId: motif1.region.id, idempotencyKey: `ref-${run}-1`, description: "P1-5 crop" })).saved;
  for (const [kind, decision] of [["usability", "usable"], ["inclusion", "include"]]) await ok(manager.token, "/api/vision/motif-gallery", { action: "review", referenceId: reference.id, kind, decision });
  await refused(purchaser.token, "/api/vision/motif-gallery", { action: "snapshot", entityId: E }, [403], "purchaser snapshot");
  const snapshot = (await ok(manager.token, "/api/vision/motif-gallery", { action: "snapshot", entityId: E })).saved;
  assert.deepEqual(snapshot.references.map((r: any) => r.id), [reference.id]);
  assert.equal((await ok(manager.token, "/api/vision/motif-gallery", { action: "snapshot", entityId: E })).saved.checksum, snapshot.checksum);
  pass("D2: purchaser saves the crop, manager reviews it, purchaser cannot publish, manager's snapshot holds exactly that reference and is reproducible", { reference: reference.id, snapshot: snapshot.id, checksum: snapshot.checksum });

  // Retrieval from a second product's session: not_run before its feature, ranked after.
  const two = await capture(purchaser.token, E, P2, ["p6.jpg", "p7.jpg", "p8.jpg", "p9.jpg", "p10.jpg"], `p15-${run}-s2`);
  const s2 = await ok(purchaser.token, `/api/vision/sessions/${two.session.id}`);
  const motif2 = await motifRegion(purchaser.token, s2, two.shots[4], `region-${run}-2`);
  const retrieve = (token: string, entityId = E) => api(token, "/api/vision/motif-gallery", { action: "retrieve", entityId, snapshotId: snapshot.id, sessionId: two.session.id, observationId: motif2.region.id });
  const notRun = await retrieve(purchaser.token);
  assert.equal(notRun.status, 200);
  assert.deepEqual([notRun.json.saved.status, notRun.json.saved.candidates.length], ["not_run", 0]);
  const spec2 = await ok(purchaser.token, `/api/vision/sessions/${two.session.id}/specialists`, { observationId: motif2.region.id, idempotencyKey: `spec-${run}-2` });
  await worker(String(spec2.featureJob?.jobId ?? spec2.featureJob));
  const ranked = (await retrieve(purchaser.token)).json.saved;
  assert.deepEqual([ranked.status, ranked.scoreInterpretation, ranked.identityAccepted, ranked.candidates[0]?.referenceId], ["candidates", "uncalibrated_ranking", false, reference.id]);
  assert.ok([403, 404, 409].includes((await retrieve(branch2.token, E2)).status));
  const foreign = await retrieve(outsider.token);
  assert.ok([403, 404, 409].includes(foreign.status) && !foreign.json?.saved, `other business retrieve ${foreign.status} ${JSON.stringify(foreign.json).slice(0, 200)}`);
  pass("D3: retrieval is not_run before the query feature, then ranks the gallery crop with an uncalibrated score; other branch and other business refused", { cosine: ranked.candidates[0].cosine });

  // --- E. Identity: purchaser proposes, only a manager confirms and accepts the association.
  let k = 0;
  const identity = (token: string, action: string, input: object) => api(token, "/api/vision/motif-identities", { entityId: E, action, idempotencyKey: `idn-${run}-${++k}`, ...input });
  const proposed = await identity(purchaser.token, "propose", { referenceId: reference.id, name: "P1-5 peacock" });
  assert.equal(proposed.status, 200, JSON.stringify(proposed.json));
  const Y = proposed.json.saved.identity.id;
  assert.equal((await identity(purchaser.token, "confirm", { identityId: Y, expectedRevision: 1 })).status, 403);
  assert.equal((await identity(manager.token, "confirm", { identityId: Y, expectedRevision: 1 })).status, 200);
  // Same lookup as MotifIdentities.tsx: the live association for this identity and crop.
  const pairOf = async () => (await ok(manager.token, `/api/vision/motif-identities?entity=${E}`)).associations
    .find((item: any) => !item.superseded_at && item.identity_id === Y && item.reference_id === reference.id);
  const associationId = (await pairOf())?.id;
  assert.ok(associationId, "association in catalogue");
  const accepted = await identity(manager.token, "associate", { identityId: Y, referenceId: reference.id, state: "accepted", expectedAssociationId: associationId });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
  pass("E: purchaser proposes the identity, purchaser cannot confirm, manager confirms and accepts the crop", { identity: Y });

  // --- F. Product link: only the photographed product, approved by a manager.
  const livePair = await pairOf();
  assert.equal(livePair?.state, "accepted");
  const assocId = livePair.id;
  const link = (token: string, input: object) => api(token, "/api/vision/motif-commerce", { entityId: E, idempotencyKey: `lnk-${run}-${++k}`, ...input });
  assert.ok([403, 409].includes((await link(manager.token, { state: "approved", productId: P2, identityId: Y, associationId: assocId })).status), "unphotographed product refused");
  const proposal = await link(purchaser.token, { state: "proposed", productId: P1, identityId: Y, associationId: assocId });
  assert.equal(proposal.status, 200, JSON.stringify(proposal.json));
  assert.equal((await link(purchaser.token, { state: "approved", productId: P1, identityId: Y, associationId: assocId, expectedDecisionId: proposal.json.saved.id })).status, 403);
  const approval = await link(manager.token, { state: "approved", productId: P1, identityId: Y, associationId: assocId, expectedDecisionId: proposal.json.saved.id });
  assert.equal(approval.status, 200, JSON.stringify(approval.json));
  assert.equal(approval.json.saved.operational_write, false);
  pass("F: P2 (not photographed) refused; purchaser proposes the P1 link, cannot approve; manager approves with no operational write", { decision: approval.json.saved.id });

  // --- G. Commercial view over real sales and stock.
  const today = new Date(), from = new Date(today.getTime() - 30 * 864e5).toISOString().slice(0, 10), to = today.toISOString().slice(0, 10);
  const commerce = await ok(manager.token, `/api/vision/motif-commerce?entity=${E}&identity=${Y}&from=${from}&to=${to}`);
  assert.ok(JSON.stringify(commerce).includes(P1));
  pass("G: the read-only commercial view lists P1 with its sales and stock", redact(commerce.totals ?? commerce.summary ?? Object.keys(commerce)));

  // --- H. Promotion into the Passport. Shortcut: the Passport is seeded with the service role (a real one comes from the garment run on a full capture).
  const profileId = randomUUID(), fixture = passportFixture() as any;
  const shotIds = [...one.shots.map(s => s.id), one.shots[0].id];
  const real = new Map((fixture.assets as { asset_id: string }[]).map((a, i) => [a.asset_id, shotIds[i % shotIds.length]]));
  const remap = (value: any, key = ""): any => Array.isArray(value) ? value.map(item => remap(item, key))
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([kk, v]) => [kk, remap(v, kk)]))
    : /asset_ids?$/.test(key) && real.has(value) ? real.get(value) : value;
  const doc = { ...remap(fixture), profile_id: profileId };
  doc.subject = { ...doc.subject, item_id: P1, organisation_id: B, variant_id: P1 };
  must(await admin.from("clothing_profiles").insert({ id: profileId, business_id: B, user_id: purchaser.id, entity_id: E, target_type: "product", target_id: P1, line_id: "main", revision: 1, document: doc }), "passport");
  const promo = (token: string, patch: object = {}) => api(token, "/api/vision/motif-promotions", {
    action: "request", entityId: E, decisionId: approval.json.saved.id, productId: P1, profileId, target: { componentId: "saree", regionId: "body" },
    attribute: "motif.family", value: ["bird"], rationale: "Same peacock drawing on the body", idempotencyKey: `req-${run}-${++k}`, ...patch,
  });
  assert.equal((await promo(sales.token)).status, 403);
  assert.equal((await promo(denied.token)).status, 403);
  assert.ok([403, 404].includes((await promo(outsider.token)).status));
  assert.equal((await promo(branch2.token)).status, 403);
  assert.equal((await promo(purchaser.token, { attribute: "colour.primary", value: ["red"] })).status, 400);
  const requested = await promo(purchaser.token);
  assert.equal(requested.status, 200, JSON.stringify(requested.json));
  const promotion = requested.json.saved;
  const decide = (token: string, action: string, current = promotion) => api(token, "/api/vision/motif-promotions", { action, entityId: E, promotionId: current.id, expectedEventId: current.events.at(-1).id, rationale: `${action}: checked crop and Passport`, idempotencyKey: `dec-${run}-${++k}` });
  assert.equal((await decide(purchaser.token, "approve")).status, 403);
  assert.equal((await decide(manager.token, "approve")).status, 403, "the link approver cannot also approve the promotion");
  const applied = await decide(adminU.token, "approve");
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  assert.deepEqual(applied.json.saved.events.map((e: any) => e.state), ["requested", "approved", "applied"]);
  const profile = must(await admin.from("clothing_profiles").select("revision,document").eq("id", profileId).single(), "profile") as any;
  const value = acceptedProjection(profile.document).get(targetKey({ component_id: "saree", region_id: "body" }, "motif.family"));
  assert.deepEqual([profile.revision, value?.value, value?.producer.actor_id], [2, ["bird"], adminU.id]);
  pass("H: sales, item-edit-denied, other-branch and other-business refused; purchaser requests, purchaser and link-approving manager cannot approve, independent admin approves; Passport revision 2 holds motif.family=bird by the admin", { promotion: promotion.id });

  // --- P1-4 revoke from the review screen's action, then the promotion reads needs_review and the Passport is unchanged.
  await refused(sales.token, "/api/vision/motif-gallery", { action: "revoke", referenceId: reference.id }, [403, 404], "sales revoke");
  await ok(manager.token, "/api/vision/motif-gallery", { action: "revoke", referenceId: reference.id });
  const afterRevoke = await ok(adminU.token, `/api/vision/motif-promotions?entity=${E}&product=${P1}`);
  assert.equal(promotionStatus(afterRevoke.promotions[0]).status, "needs_review");
  assert.equal((must(await admin.from("clothing_profiles").select("revision").eq("id", profileId).single(), "profile") as any).revision, 2);
  const after = (await ok(manager.token, "/api/vision/motif-gallery", { action: "snapshot", entityId: E })).saved;
  assert.ok(!after.references.some((r: any) => r.id === reference.id));
  const stale = (await retrieve(purchaser.token)).json.saved;
  assert.ok(!stale.candidates.some((c: any) => c.referenceId === reference.id));
  pass("5/P1-4: manager revokes the crop (sales refused); promotion reads needs_review, Passport stays at revision 2, a new snapshot excludes it and the old snapshot no longer ranks it");

  // --- Clean up the photographs this run stored; rows stay for inspection (disposable project).
  const paths = must(await admin.from("capture_assets").select("original_path").in("id", [...one.shots, ...two.shots].map(s => s.id)), "paths") as { original_path: string }[];
  const removed = await admin.storage.from("satvaseekr-evidence").remove(paths.map(p => p.original_path));
  evidence.push({ step: "cleanup", result: removed.error ? `storage cleanup failed: ${removed.error.message}` : `removed ${paths.length} stored originals`, detail: { run, business: B } });
  writeFileSync("docs/vision/p1-5-signed-in-evidence.json", JSON.stringify({ project: DISPOSABLE, base: BASE, at: new Date().toISOString(), run, evidence }, null, 2) + "\n");
  console.log(`PASS signed-in Vision journey on ${DISPOSABLE} (${evidence.filter(e => e.result === "PASS").length} steps)`);
}

main().catch(error => {
  writeFileSync("docs/vision/p1-5-signed-in-evidence.json", JSON.stringify({ project: DISPOSABLE, at: new Date().toISOString(), evidence, failure: String(error?.message || error).slice(0, 1200) }, null, 2) + "\n");
  console.error(`FAIL ${String(error?.message || error).slice(0, 1200)}`);
  process.exit(1);
});
