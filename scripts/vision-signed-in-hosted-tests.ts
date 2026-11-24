/**
 * Audit P1-5: the Vision journey signed in, over the real Next.js API, against a disposable hosted Supabase project.
 * Real Auth users and JWTs, real PostgREST grants, real private Storage, the real garment worker (DINOv2).
 * The service role is used only to seed synthetic tenants, to read state for assertions, and for the one stale case
 * with no user path (photo removal). Never prints keys, tokens or passwords.
 *
 * node --env-file=.env.disposable.local --import tsx scripts/vision-signed-in-hosted-tests.ts
 * (needs `next dev -p 3150` started with the same env file). Writes docs/vision/p1-5-signed-in-evidence.json and,
 * for the browser pass, the git-ignored .env.p15-ui.local (test accounts for this disposable project only).
 * POST_PHASE7_AUTH_ACCEPTANCE=1 permits only the exact local acceptance Supabase/PG pair,
 * uses .env.auth-acceptance.local for workers, and writes separate integration evidence/ignored UI credentials.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { uprightSize } from "../lib/vision/region-geometry";
import { sareeSessionRequest } from "../lib/vision/guided-flow";
import { acceptedProjection, targetKey } from "../lib/smart-capture/validation";
import { promotionStatus } from "../lib/vision/motif-promotion";
import { passportFixture } from "./passport-tests";
import { phase7AuthenticatedReview } from "./vision-phase7-authenticated-review";

const DISPOSABLE = "ddteqtrpqmsmfklgbrov";
const BASE = process.env.P15_BASE_URL || "http://localhost:3150";
const VIEWS = ["overview", "body_detail", "border_detail", "pallu_detail", "motif_detail"];
const PHOTOS = "design_handoff_threadflo_mobile/assets/products";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const LOCAL_ACCEPTANCE = process.env.POST_PHASE7_AUTH_ACCEPTANCE === "1";
if (LOCAL_ACCEPTANCE) {
  if (new URL(url).href !== "http://127.0.0.1:55561/") throw new Error("Refusing: local acceptance requires exactly http://127.0.0.1:55561");
  const database = new URL(process.env.DATABASE_URL || "");
  if (!["postgres:", "postgresql:"].includes(database.protocol) || database.hostname !== "127.0.0.1" || database.port !== "55562" || database.pathname !== "/postgres" || database.username !== "postgres" || database.search || database.hash) throw new Error("Refusing: local acceptance requires postgres on 127.0.0.1:55562/postgres without connection overrides");
  const app = new URL(BASE);
  if (app.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(app.hostname) || app.username || app.password || app.search || app.hash || app.pathname !== "/") throw new Error("Refusing: local acceptance requires a loopback Next app");
} else {
  if (new URL(url).hostname !== `${DISPOSABLE}.supabase.co`) throw new Error("Refusing: not the disposable project");
  if (!String(process.env.DATABASE_URL).includes(`postgres.${DISPOSABLE}`)) throw new Error("Refusing: DATABASE_URL is not the disposable project");
}
const PROJECT = LOCAL_ACCEPTANCE ? "post-phase7-local-auth" : DISPOSABLE;
const EVIDENCE_PATH = LOCAL_ACCEPTANCE ? "docs/integration/evidence/authenticated-vision-acceptance.json" : "docs/vision/p1-5-signed-in-evidence.json";
const SOURCE_PROVENANCE = LOCAL_ACCEPTANCE ? {
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  sourceSha256: Object.fromEntries(["scripts/vision-signed-in-hosted-tests.ts", "scripts/vision-phase7-authenticated-review.ts", "scripts/garment-worker.ts"].map(file => [file, createHash("sha256").update(readFileSync(file)).digest("hex")])),
  interpretation: "Commit plus exact working-tree source hashes; local guard/helper changes may not yet be committed.",
} : undefined;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY || "", { auth: { persistSession: false, autoRefreshToken: false } });
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

type Evidence = { id: string; actor: string; scope: string; entry: string; expected: string; observed: string; result: "PASS"; trace?: unknown };
const evidence: Evidence[] = [];
const pass = (id: string, actor: string, scope: string, entry: string, expected: string, observed: string, trace?: unknown) => {
  evidence.push({ id, actor, scope, entry, expected, observed, result: "PASS", trace }); console.log(`PASS ${id} ${expected}`);
};
const redact = (value: unknown): unknown => Array.isArray(value) ? value.map(redact)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, /token|secret|signed|password/i.test(k) ? "[redacted]" : redact(v)])) : value;
function fail(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  writeFileSync(EVIDENCE_PATH, JSON.stringify({ project: PROJECT, at: new Date().toISOString(), provenance: SOURCE_PROVENANCE, evidence, failure: message.slice(0, 1500) }, null, 2) + "\n");
  console.error(`FAIL ${message.slice(0, 1500)}`);
  process.exit(1);
}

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
const show = (r: Res) => `${r.status} ${JSON.stringify(redact(r.json)).slice(0, 300)}`;
async function ok(token: string, path: string, body?: unknown) {
  const res = await api(token, path, body);
  assert.equal(res.status, 200, `${path} → ${show(res)}`);
  return res.json;
}
async function refused(token: string | null, path: string, body: unknown, codes: number[], what: string) {
  const res = await api(token, path, body);
  assert.ok(codes.includes(res.status) && !res.json?.saved, `${what}: expected ${codes} got ${show(res)}`);
  return res.status;
}
const must = <T>(r: { data: T | null; error: { message: string } | null } | { data: any; error: any }, what: string): T => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data as T; };

const accounts: Record<string, { email: string; password: string }> = {};
async function user(role: string, business: string, tag: string, run: string) {
  const email = `p15-${tag}-${run}@example.com`, password = randomBytes(18).toString("base64url");
  const created = must(await admin.auth.admin.createUser({ email, password, email_confirm: true }), "createUser") as any;
  must(await admin.from("user_profiles").insert({ user_id: created.user.id, business_id: business, full_name: `P1-5 ${tag}`, role }), "profile");
  const signed = await createClient(url, anonKey, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password });
  if (signed.error || !signed.data.session) throw new Error(`sign-in ${tag}: ${signed.error?.message}`);
  accounts[tag] = { email, password };
  return { id: created.user.id as string, token: signed.data.session.access_token, role, tag };
}

// Async so idle keep-alive sockets are noticed as closed while the worker runs.
async function worker(jobId: string) {
  await promisify(execFile)(process.execPath, [`--env-file=${LOCAL_ACCEPTANCE ? ".env.auth-acceptance.local" : ".env.disposable.local"}`, "--import", "tsx", "scripts/garment-worker.ts", "--once"], {
    env: { ...process.env, THREADFLO_GARMENT_JOB_ID: jobId, THREADFLO_WORKER_KIND: "garment" }, timeout: 300_000, maxBuffer: 1 << 20,
  }).catch(error => { throw new Error(`worker ${jobId}: ${String(error.stderr || error.message).slice(-400)}`); });
}
const job = async (id: string) => must(await admin.from("visual_pipeline_runs").select("id,status,error,output,attempts,business_id,job_input").eq("id", id).single(), "job") as any;

async function upload(token: string, target: object, file: string) {
  const bytes = readFileSync(`${PHOTOS}/${file}`);
  const reserved = await ok(token, "/api/capture/assets", { ...target, size: bytes.length, mime: "image/jpeg", method: "upload", pageId: randomUUID(), version: 1 });
  const stored = await createClient(url, anonKey, { auth: { persistSession: false } })
    .storage.from(reserved.bucket).uploadToSignedUrl(reserved.path, reserved.token, bytes, { contentType: "image/jpeg", upsert: false });
  if (stored.error) throw new Error(`storage upload: ${stored.error.message}`);
  await ok(token, `/api/capture/assets/${reserved.id}`, {});
  return { id: reserved.id as string, sha: createHash("sha256").update(bytes).digest("hex"), path: reserved.path as string };
}

async function capture(token: string, entity: string, product: string, files: string[]) {
  const request = sareeSessionRequest({ draftId: product, lineId: "main", entityId: entity }, "product");
  let session = await ok(token, "/api/vision/sessions", request);
  const shots: { id: string; sha: string; path: string }[] = [];
  for (const [i, view] of VIEWS.entries()) {
    const shot = await upload(token, request, files[i]);
    shots.push(shot);
    session = await ok(token, `/api/vision/sessions/${session.id}/assets`, { revision: session.revision, assetId: shot.id, view });
  }
  return { session, shots, request };
}

const box = (x: number, y: number, s = 0.25) => ({ kind: "rectangle", x, y, width: s, height: s });
async function regionBody(token: string, sessionId: string, shot: { id: string; sha: string }, geometry: object, type = "motif", extra: object = {}) {
  const session = await ok(token, `/api/vision/sessions/${sessionId}`);
  const meta = await ok(token, `/api/capture/assets/${shot.id}?metadata=1`);
  const original = meta.metadata.original, orientation = Number(meta.orientation) || 1;
  const size = uprightSize(original.width_px, original.height_px, orientation)!;
  const link = session.assets.find((a: any) => a.assetId === shot.id && a.active);
  assert.ok(link, `photo ${shot.id} is active in the session`);
  return {
    assetId: shot.id, generation: link.generation, version: link.version ?? 1, sha256: shot.sha, regionType: type, geometry,
    width: size.width, height: size.height, orientation, label: null, supersedesId: null, baseRevision: null, idempotencyKey: `region-${randomUUID().slice(0, 18)}`, ...extra,
  };
}
async function region(token: string, sessionId: string, shot: { id: string; sha: string }, geometry: object, type = "motif", extra: object = {}) {
  return (await ok(token, `/api/vision/sessions/${sessionId}/regions`, await regionBody(token, sessionId, shot, geometry, type, extra))).region;
}
async function feature(token: string, sessionId: string, observationId: string) {
  const spec = await ok(token, `/api/vision/sessions/${sessionId}/specialists`, { observationId, idempotencyKey: `spec-${randomUUID().slice(0, 18)}` });
  const jobId = String(spec.featureJob?.jobId ?? spec.featureJob);
  assert.match(jobId, /^[0-9a-f-]{36}$/, `feature job ${JSON.stringify(spec.featureJob)}`);
  await worker(jobId);
  return { spec, jobId, job: await job(jobId) };
}

// Operational isolation: md5 of every public table outside Vision and the capture/worker records the journey is allowed to write.
async function checksums(db: pg.Client) {
  const tables = (await db.query(`select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname not like 'vision\\_%' order by 1`)).rows.map(r => r.relname as string);
  const out: Record<string, string> = {};
  for (const t of tables) out[t] = (await db.query(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) h from public.${t} t`)).rows[0].h;
  return out;
}

async function main() {
  const run = randomUUID().slice(0, 8);
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: LOCAL_ACCEPTANCE ? false : { rejectUnauthorized: false } });
  db.on("error", fail);
  await db.connect();
  // --- Seed (service role, as provisioning does): Business A with two branches, Business B, products, sales and stock.
  const B = randomUUID(), B2 = randomUUID(), G = randomUUID(), G2 = randomUUID(), E = randomUUID(), E2 = randomUUID(), E3 = randomUUID();
  const P1 = randomUUID(), P2 = randomUUID(), P3 = randomUUID(), PB = randomUUID(), LOC = randomUUID();
  must(await admin.from("businesses").insert([{ id: B, name: `P1-5 business A ${run}` }, { id: B2, name: `P1-5 business B ${run}` }]), "businesses");
  must(await admin.from("business_groups").insert([{ id: G, name: "P1-5 group A", auth_business_id: B }, { id: G2, name: "P1-5 group B", auth_business_id: B2 }]), "groups");
  must(await admin.from("company_entities").insert([{ id: E, name: "Shop", business_group_id: G }, { id: E2, name: "Second shop", business_group_id: G }, { id: E3, name: "B shop", business_group_id: G2 }]), "entities");
  must(await admin.from("inventory_locations").insert({ id: LOC, company_entity_id: E, name: "Front", business_group_id: G }), "location");
  const product = (id: string, n: string, g = G, e = E) => ({ id, title: `P1-5 saree ${n}`, status: "active", business_group_id: g, current_entity_id: e, category: "saree", internal_code: `P15-${n}-${run}`, metadata: {} });
  must(await admin.from("products").insert([product(P1, "one"), product(P2, "two"), product(P3, "three"), product(PB, "b", G2, E3)]), "products");
  const owner = await user("owner", B, "owner", run), manager = await user("manager", B, "manager", run), adminU = await user("admin", B, "admin", run);
  const purchaser = await user("purchase", B, "purchaser", run), photographer = await user("inventory", B, "photographer", run);
  const sales = await user("sales", B, "sales", run), denied = await user("manager", B, "denied", run), branch2 = await user("purchase", B, "branch2", run);
  const ownerB = await user("owner", B2, "ownerB", run), purchaserB = await user("purchase", B2, "purchaserB", run);
  const blindOne = LOCAL_ACCEPTANCE ? await user("manager", B, "blindOne", run) : null;
  const blindTwo = LOCAL_ACCEPTANCE ? await user("manager", B, "blindTwo", run) : null;
  const branchDenied = LOCAL_ACCEPTANCE ? await user("inventory", B, "branchDenied", run) : null;
  must(await admin.from("entity_access").insert([
    { user_id: purchaser.id, company_entity_id: E, permissions: { view: true, item_master_edit: true } },
    { user_id: photographer.id, company_entity_id: E, permissions: { view: true } },
    { user_id: sales.id, company_entity_id: E, permissions: { view: true } },
    { user_id: denied.id, company_entity_id: E, permissions: { view: true, item_master_edit: false } },
    { user_id: branch2.id, company_entity_id: E2, permissions: { view: true } },
    { user_id: purchaserB.id, company_entity_id: E3, permissions: { view: true } },
    ...(branchDenied ? [{ user_id: branchDenied.id, company_entity_id: E2, permissions: { view: true } }] : []),
  ]), "entity_access");
  const visit = randomUUID();
  must(await admin.from("sales_visits").insert({ id: visit, business_id: B, business_group_id: G, company_entity_id: E, location_id: LOC, created_by: owner.id, document: {}, status: "confirmed" }), "visit");
  must(await admin.from("sale_entries").insert({ id: randomUUID(), business_group_id: G, company_entity_id: E, invoice_number: `SI-${run}`, sale_date: new Date().toISOString().slice(0, 10), total: 5000, status: "confirmed", sales_visit_id: visit }), "sale");
  must(await admin.from("sales_visit_lines").insert({ id: randomUUID(), visit_id: visit, product_id: P1, snapshot: { unit: "pcs" }, quantity: 2, total: 5000, handed: 2 }), "line");
  must(await admin.from("inventory_units").insert({ id: randomUUID(), product_id: P1, company_entity_id: E, location_id: LOC, status: "in_stock", quantity: 3, metadata: { unit: "pcs" } }), "stock");
  const ctx = (actor: { tag: string; role: string }, scope = "A/Shop") => [`${actor.tag} (${actor.role})`, scope] as const;
  pass("SEED-1", "service role", "A,B", "Supabase Auth admin + PostgREST", `${LOCAL_ACCEPTANCE ? 13 : 10} synthetic users sign in with real passwords through Supabase Auth`,
    "10 routine sessions issued: owner, admin, manager, purchaser (item-master edit), photographer (inventory), sales, item-edit-denied manager, other-branch purchaser, B owner, B purchaser" + (LOCAL_ACCEPTANCE ? "; plus two fresh unexposed blind reviewers and an E2-only inventory actor" : ""));
  const before = await checksums(db);
  if (LOCAL_ACCEPTANCE) console.log("INFO Vision operational baseline captured; defer unrelated database mutations until ISO-1 completes");

  // --- SEC: direct database access and forged sessions.
  const asMember = createClient(url, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${purchaser.token}` } } });
  const asAnon = createClient(url, anonKey, { auth: { persistSession: false } });
  const codes = [];
  for (const [who, client] of [["authenticated", asMember], ["anon", asAnon]] as const) {
    const calls = [
      await client.rpc("list_motif_gallery", { p_business: B, p_actor: owner.id, p_role: "owner", p_entity: E }),
      await client.rpc("load_reference_evidence", { p_business: B, p_entity: E, p_reference: randomUUID() }),
      await client.rpc("decide_motif_attribute_promotion", { p_business: B, p_group: G, p_actor: owner.id, p_role: "owner", p_entity: E, p_key: "x", p_input: {} }),
      await client.rpc("apply_stock_delta", { p_product_id: P1, p_location_id: LOC, p_company_entity_id: E, p_delta: -1, p_allowed_statuses: ["in_stock"] }),
      await client.from("vision_capture_sessions").select("id").limit(1),
      await client.from("vision_attribute_promotions").select("id").limit(1),
      await client.from("stock_by_location_view").select("*").limit(1),
    ];
    for (const r of calls) assert.ok(r.error && /permission denied|42501/i.test(`${r.error.message} ${r.error.code}`), `${who} reached: ${JSON.stringify(r.error ?? r.data).slice(0, 200)}`);
    const rls = await client.from("entity_access").select("id").eq("company_entity_id", E);
    assert.deepEqual([rls.error, rls.data], [null, []], `${who} reads no entity_access rows`);
    codes.push({ who, codes: calls.map(r => r.error!.code) });
  }
  pass("SEC-1", "anon; purchaser JWT", "A", "PostgREST /rest/v1 direct", "Vision RPCs (incl. definer loader), promotion RPC, apply_stock_delta, Vision tables and stock view refused; RLS-less tables now return no rows", "all 42501; entity_access []", codes);
  await refused(null, "/api/vision/guided-capture", undefined, [401], "signed out");
  const forged = purchaser.token.replace(/\.[^.]+$/, `.${Buffer.from("forged").toString("base64url")}`);
  await refused(forged, "/api/vision/guided-capture", undefined, [401], "forged signature");
  const crossOrigin = await fetch(`${BASE}/api/vision/sessions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${purchaser.token}`, origin: "https://attacker.example" }, body: JSON.stringify(sareeSessionRequest({ draftId: P3, lineId: "main", entityId: E }, "product")) });
  assert.equal(crossOrigin.status, 403, "cross-origin POST with a valid session is refused");
  pass("SEC-2", "signed out; forged JWT", "-", "GET /api/vision/guided-capture", "the app requires a verified session; a foreign Origin is refused even with a valid token", "401, 401, 403");
  const flags = await ok(purchaser.token, "/api/vision/guided-capture");
  pass("FLAG-1", ...ctx(purchaser), "GET /api/vision/guided-capture", "guided capture on for the pilot environment; review authority follows role", JSON.stringify(flags));

  // --- D1. Product-scoped capture from the Passport target, five photographs to private Storage.
  const one = await capture(photographer.token, E, P1, ["p1.jpg", "p2.jpg", "p3.jpg", "p4.jpg", "p5.jpg"]);
  const reopened = await ok(photographer.token, "/api/vision/sessions", one.request);
  assert.equal(reopened.id, one.session.id);
  const rows = must(await admin.from("vision_capture_session_assets").select("asset_id,view_role,active,original_sha256").eq("session_id", one.session.id), "links") as any[];
  assert.deepEqual(VIEWS.map(v => rows.find(r => r.view_role === v && r.active)?.original_sha256), one.shots.map(s => s.sha));
  const sessionRow = must(await admin.from("vision_capture_sessions").select("target_type,target_id,entity_id").eq("id", one.session.id).single(), "session") as any;
  assert.deepEqual([sessionRow.target_type, sessionRow.target_id, sessionRow.entity_id], ["product", P1, E]);
  const listed = must(await admin.storage.from("satvaseekr-evidence").list(one.shots[0].path.replace(/\/original$/, "")), "storage list") as any[];
  assert.ok(listed.some(o => o.name === "original"));
  const anonObject = await asAnon.storage.from("satvaseekr-evidence").download(one.shots[0].path);
  assert.ok(anonObject.error, "originals are private");
  for (const [who, token] of [["sales", sales.token], ["other branch", branch2.token], ["business B", purchaserB.token]] as const) await refused(token, "/api/vision/sessions", one.request, [403, 404], who);
  pass("D1-1", ...ctx(photographer), "POST /api/capture/assets → Storage signed URL → POST /api/vision/sessions/:id/assets",
    "product session bound to P1; 5 originals in private Storage with matching sha256; reopen returns the same session; sales, other-branch and B refused; anon cannot download",
    `session ${one.session.id} target product/${P1.slice(0, 8)}; 5 hashes match; reopen same id`, { session: one.session.id });
  if (branchDenied) {
    const read = await api(branchDenied.token, `/api/vision/sessions/${one.session.id}`);
    assert.ok([403, 404].includes(read.status), `full branch denial: ${show(read)}`);
    await refused(branchDenied.token, "/api/vision/sessions", one.request, [403, 404], "inventory actor has no access to E");
    await refused(branch2.token, "/api/vision/motif-identities/reviews", { action: "begin", entityId: E, referenceId: randomUUID(), idempotencyKey: `branch-denied-${run}` }, [403, 404], "otherwise review-authorized purchaser has no access to E");
    pass("BRANCH-1", "E2-only inventory and E2-only purchaser Auth JWTs", "A/E2 only → A/Shop", "GET/POST Vision sessions; POST independent review", "actors otherwise able to capture/review have no branch access to E and cannot read or write E", "all refused 403/404; no E entity_access grant");
  }

  // --- D2. Regions: create, edit (supersede), remove, stale rejection.
  const [, body, border, pallu, motif] = one.shots;
  const A = await region(photographer.token, one.session.id, body, box(0.1, 0.1));
  const Bx = await region(photographer.token, one.session.id, border, box(0.2, 0.2));
  const Cx = await region(photographer.token, one.session.id, pallu, box(0.3, 0.3));
  const D = await region(photographer.token, one.session.id, motif, box(0.1, 0.1));
  const F = await region(photographer.token, one.session.id, motif, box(0.55, 0.55));
  for (const [type, shot] of [["body", body], ["border", border], ["pallu", pallu]] as const) await region(photographer.token, one.session.id, shot, box(0, 0, 0.9), type);
  const scratch = await region(photographer.token, one.session.id, motif, box(0.6, 0.1, 0.2));
  const edited = await region(photographer.token, one.session.id, motif, box(0.62, 0.12, 0.2), "motif", { supersedesId: scratch.id, baseRevision: scratch.revision });
  const removed = await ok(photographer.token, `/api/vision/sessions/${one.session.id}/regions`, { action: "remove", regionId: edited.id, revision: edited.revision });
  await refused(photographer.token, `/api/vision/sessions/${one.session.id}/regions`, await regionBody(photographer.token, one.session.id, motif, box(0.6, 0.1, 0.2), "motif", { supersedesId: scratch.id, baseRevision: scratch.revision }), [400, 404, 409], "edit of a superseded region");
  await refused(photographer.token, `/api/vision/sessions/${one.session.id}/regions`, { ...(await regionBody(photographer.token, one.session.id, motif, box(0.4, 0.4))), sha256: "0".repeat(64) }, [400, 404, 409], "stale hash");
  await refused(photographer.token, `/api/vision/sessions/${one.session.id}/regions`, { ...(await regionBody(photographer.token, one.session.id, motif, box(0.4, 0.4))), generation: 99 }, [400, 404, 409], "stale generation");
  await refused(sales.token, `/api/vision/sessions/${one.session.id}/regions`, await regionBody(photographer.token, one.session.id, motif, box(0.4, 0.4)), [403, 404], "sales region");
  const regions = (await ok(photographer.token, `/api/vision/sessions/${one.session.id}/regions`)).regions as any[];
  const status = (id: string) => regions.find(r => r.id === id)?.review_status;
  assert.deepEqual([status(scratch.id), status(edited.id), status(A.id), status(D.id)], ["superseded", removed.region?.review_status ?? "removed", "saved", "saved"]);
  const stored = must(await admin.from("vision_region_observations").select("id,generation,asset_version,original_sha256,geometry").eq("id", D.id).single(), "region row") as any;
  assert.deepEqual([stored.original_sha256, stored.geometry], [motif.sha, box(0.1, 0.1)]);
  pass("D2-1", ...ctx(photographer), "POST /api/vision/sessions/:id/regions",
    "body/border/pallu/motif regions saved on the current photographs; an edit supersedes, remove removes, re-editing a superseded region, stale hash or generation and sales are refused; stored source hash/geometry exact",
    `edit→superseded, remove→${status(edited.id)}; refusals 4/4`, { regions: regions.length });

  // --- D3. Specialist evidence and the real worker.
  const t0 = Date.now();
  const fA = await feature(photographer.token, one.session.id, A.id);
  assert.equal(fA.job.business_id, B);
  assert.equal(fA.spec.evidence?.attributesAccepted ?? false, false);
  const replayed = await ok(photographer.token, `/api/vision/sessions/${one.session.id}/specialists`, { observationId: A.id, idempotencyKey: `spec-replay-${run}` });
  assert.equal(String(replayed.featureJob?.jobId ?? replayed.featureJob), fA.jobId, "a repeated specialist run reuses the feature job");
  const passport0 = must(await admin.from("clothing_profiles").select("id").eq("target_id", P1), "profiles") as any[];
  assert.equal(passport0.length, 0, "no automatic Passport");
  const features = { A: fA };
  for (const [k, r] of [["B", Bx], ["C", Cx], ["D", D], ["F", F]] as const) (features as any)[k] = await feature(photographer.token, one.session.id, r.id);
  for (const f of Object.values(features)) assert.ok(f.job.status === "needs_review" && f.job.output && !JSON.stringify(f.job.output).includes("attributesAccepted\":true"), `job ${f.jobId} ${f.job.status}`);
  const claimTwice = await db.query("select public.claim_garment_job('p15-probe', 60, $1) as j", [fA.jobId]).then(r => r.rows[0].j);
  assert.equal(claimTwice, null, "a published job cannot be claimed again");
  pass("D3-1", ...ctx(photographer), "POST /api/vision/sessions/:id/specialists → garment worker",
    "evidence only, feature jobs bound to business A, real DINOv2 publishes 5 features, retry reuses the job, published job not re-claimable, no Passport written",
    `5 jobs needs_review in ${Date.now() - t0} ms incl. 5 worker process starts`, { jobs: Object.fromEntries(Object.entries(features).map(([k, f]) => [k, f.jobId])) });

  // Control on another product, an excluded reference, and the query session.
  const three = await capture(photographer.token, E, P3, ["p11.jpg", "p12.jpg", "p13.jpg", "p14.jpg", "p15.jpg"]);
  const Ec = await region(photographer.token, three.session.id, three.shots[4], box(0.2, 0.2));
  const Hx = await region(photographer.token, three.session.id, three.shots[4], box(0.6, 0.6));
  await feature(photographer.token, three.session.id, Ec.id); await feature(photographer.token, three.session.id, Hx.id);

  // --- D4. Gallery: save, review (include / exclude), snapshot, reopen, retrieval.
  // 108: crops are saved by the session's own owner/admin/manager/purchase user, or by owner/admin/manager. An inventory photographer cannot.
  const saveBody = (sessionId: string, r: any, d: string) => ({ sessionId, observationId: r.id, idempotencyKey: `ref-${randomUUID().slice(0, 18)}`, description: d });
  await refused(photographer.token, "/api/vision/motif-gallery", saveBody(one.session.id, A, "x"), [403], "inventory photographer saves a crop");
  await refused(purchaser.token, "/api/vision/motif-gallery", saveBody(one.session.id, A, "x"), [403], "purchaser saves another employee's crop");
  const save = async (sessionId: string, r: any, d: string) => (await ok(manager.token, "/api/vision/motif-gallery", saveBody(sessionId, r, d))).saved;
  const ref: Record<string, any> = { A: await save(one.session.id, A, "A body"), B: await save(one.session.id, Bx, "B border"), C: await save(one.session.id, Cx, "C pallu"),
    D: await save(one.session.id, D, "D motif"), F: await save(one.session.id, F, "F motif"), E: await save(three.session.id, Ec, "E control"), H: await save(three.session.id, Hx, "H excluded") };
  await refused(sales.token, "/api/vision/motif-gallery", { action: "review", referenceId: ref.A.id, kind: "usability", decision: "usable" }, [403], "sales review");
  for (const k of ["A", "B", "C", "D", "F", "E"]) for (const [kind, decision] of [["usability", "usable"], ["inclusion", "include"]]) await ok(manager.token, "/api/vision/motif-gallery", { action: "review", referenceId: ref[k].id, kind, decision });
  await ok(manager.token, "/api/vision/motif-gallery", { action: "review", referenceId: ref.H.id, kind: "usability", decision: "usable" });
  await ok(manager.token, "/api/vision/motif-gallery", { action: "review", referenceId: ref.H.id, kind: "inclusion", decision: "reject_inclusion" });
  await refused(purchaser.token, "/api/vision/motif-gallery", { action: "snapshot", entityId: E }, [403], "purchaser snapshot");
  const ids = (s: any) => new Set<string>(s.references.map((r: any) => r.id));
  const old = (await ok(manager.token, "/api/vision/motif-gallery", { action: "snapshot", entityId: E })).saved;
  const all = ["A", "B", "C", "D", "F", "E"].map(k => ref[k].id);
  assert.deepEqual(ids(old), new Set(all));
  assert.equal((await ok(manager.token, "/api/vision/motif-gallery", { action: "snapshot", entityId: E })).saved.checksum, old.checksum);
  const reread = async () => must(await admin.from("vision_motif_gallery_snapshots").select("id,checksum,document").eq("id", old.id).single(), "snapshot row") as any;
  const oldRow = await reread();
  await refused(ownerB.token, `/api/vision/motif-gallery?entity=${E}`, undefined, [403, 404], "business B reads A's gallery");
  pass("D4-1", ...ctx(manager), "POST /api/vision/motif-gallery (save/review/snapshot)",
    "inventory photographer and a purchaser who did not take the photos cannot save crops (108 rule); manager saves 7; sales cannot review; manager includes 6 and excludes H; purchaser cannot publish; snapshot holds exactly the 6, reproducible checksum; B cannot read A's gallery",
    `snapshot ${old.id} = 6 references, checksum stable`, { snapshot: old.id, checksum: old.checksum });

  const two = await capture(photographer.token, E, P2, ["p6.jpg", "p7.jpg", "p8.jpg", "p9.jpg", "p10.jpg"]);
  const Q = await region(photographer.token, two.session.id, two.shots[4], box(0.3, 0.3));
  const retrieve = (token: string, entityId = E, snapshotId = old.id) => api(token, "/api/vision/motif-gallery", { action: "retrieve", entityId, snapshotId, sessionId: two.session.id, observationId: Q.id });
  const notRun = (await retrieve(purchaser.token)).json.saved;
  assert.deepEqual([notRun.status, notRun.candidates.length], ["not_run", 0]);
  await feature(photographer.token, two.session.id, Q.id);
  const ranked = (await retrieve(purchaser.token)).json.saved;
  const candidates = (r: any) => new Set<string>(r.candidates.map((c: any) => c.referenceId));
  assert.deepEqual([ranked.status, ranked.scoreInterpretation, ranked.identityAccepted], ["candidates", "uncalibrated_ranking", false]);
  const subsetOf = (c: Set<string>, live: string[]) => [...c].every(id => live.includes(id)) && c.size === Math.min(5, live.length);
  assert.ok(subsetOf(candidates(ranked), all), "top-5 candidates drawn from the 6 members");
  await refused(branch2.token, "/api/vision/motif-gallery", { action: "retrieve", entityId: E2, snapshotId: old.id, sessionId: two.session.id, observationId: Q.id }, [403, 404, 409], "other branch retrieve");
  await refused(purchaserB.token, "/api/vision/motif-gallery", { action: "retrieve", entityId: E, snapshotId: old.id, sessionId: two.session.id, observationId: Q.id }, [403, 404, 409], "business B retrieve");
  pass("D4-2", ...ctx(purchaser), "POST /api/vision/motif-gallery (retrieve)",
    "not_run before the query feature; then the top 5 of the 6 members ranked (116 limit) with uncalibrated scores; other branch and business B refused", `not_run → 5 candidates`, { cosine: ranked.candidates.map((c: any) => Number(c.cosine.toFixed(3))) });

  // --- D7 (before revocation). Identity on D, link to P1.
  let k = 0;
  const identity = (token: string, action: string, input: object) => api(token, "/api/vision/motif-identities", { entityId: E, action, idempotencyKey: `idn-${run}-${++k}`, ...input });
  const proposed = await identity(purchaser.token, "propose", { referenceId: ref.D.id, name: "P1-5 peacock" });
  assert.equal(proposed.status, 200, show(proposed));
  const Y = proposed.json.saved.identity.id;
  assert.equal((await identity(purchaser.token, "confirm", { identityId: Y, expectedRevision: 1 })).status, 403);
  assert.equal((await identity(manager.token, "confirm", { identityId: Y, expectedRevision: 1 })).status, 200);
  const pairOf = async (identityId: string, referenceId: string) => (await ok(manager.token, `/api/vision/motif-identities?entity=${E}`)).associations
    .find((item: any) => !item.superseded_at && item.identity_id === identityId && item.reference_id === referenceId);
  assert.equal((await identity(manager.token, "associate", { identityId: Y, referenceId: ref.D.id, state: "accepted", expectedAssociationId: (await pairOf(Y, ref.D.id)).id })).status, 200);
  const catalogue = await ok(manager.token, `/api/vision/motif-identities?entity=${E}`);
  assert.ok(!JSON.stringify(catalogue.identities.find((i: any) => i.id === Y) ?? {}).match(/"sku"|product_id/), "identity is a motif, not a product");
  await refused(purchaserB.token, `/api/vision/motif-identities?entity=${E}`, undefined, [403, 404], "B reads A identities");
  const pair = await pairOf(Y, ref.D.id);
  assert.equal(pair.state, "accepted");
  pass("D7-1", ...ctx(manager), "POST /api/vision/motif-identities", "purchaser proposes, purchaser cannot confirm, manager confirms and accepts D; identity carries no product/SKU; B refused", `identity ${Y.slice(0, 8)} confirmed`, { identity: Y });
  if (blindOne && blindTwo) await phase7AuthenticatedReview({ api, db, pass, base: BASE, businessId: B, entityId: E, referenceId: ref.D.id, identityId: Y, identityName: "P1-5 peacock", productId: P1, reviewerOne: blindOne, reviewerTwo: blindTwo, adjudicator: owner, denied: sales, run });

  const link = (token: string, input: object) => api(token, "/api/vision/motif-commerce", { entityId: E, idempotencyKey: `lnk-${run}-${++k}`, ...input });
  assert.ok([403, 409].includes((await link(manager.token, { state: "approved", productId: P2, identityId: Y, associationId: pair.id })).status), "unphotographed product refused");
  const proposal = await link(purchaser.token, { state: "proposed", productId: P1, identityId: Y, associationId: pair.id });
  assert.equal(proposal.status, 200, show(proposal));
  assert.equal((await link(purchaser.token, { state: "approved", productId: P1, identityId: Y, associationId: pair.id, expectedDecisionId: proposal.json.saved.id })).status, 403);
  const approval = await link(manager.token, { state: "approved", productId: P1, identityId: Y, associationId: pair.id, expectedDecisionId: proposal.json.saved.id });
  assert.equal(approval.status, 200, show(approval));
  assert.equal(approval.json.saved.operational_write, false);
  pass("D7-2", ...ctx(manager), "POST /api/vision/motif-commerce", "P2 (not photographed) refused; purchaser proposes P1, cannot approve; manager approves; operational_write=false", `decision ${approval.json.saved.id.slice(0, 8)}`);

  // --- D8. Commercial view.
  const today = new Date(), from = new Date(today.getTime() - 30 * 864e5).toISOString().slice(0, 10), to = today.toISOString().slice(0, 10);
  const commerce = await ok(manager.token, `/api/vision/motif-commerce?entity=${E}&identity=${Y}&from=${from}&to=${to}`);
  assert.ok(JSON.stringify(commerce).includes(P1));
  await refused(purchaserB.token, `/api/vision/motif-commerce?entity=${E}&identity=${Y}&from=${from}&to=${to}`, undefined, [403, 404], "B commerce");
  await refused(branch2.token, `/api/vision/motif-commerce?entity=${E}&identity=${Y}&from=${from}&to=${to}`, undefined, [403, 404], "other branch commerce");
  await refused(manager.token, `/api/vision/motif-commerce?entity=${E}&identity=${Y}&from=2000-01-01&to=${to}`, undefined, [400, 413, 422], "unbounded period");
  pass("D8-1", ...ctx(manager), "GET /api/vision/motif-commerce", "P1's sales and stock with coverage; B, other branch and an unbounded period are refused, not reported as zero", JSON.stringify(redact(commerce.commerce?.coverage ?? commerce.coverage ?? "see trace")).slice(0, 120));

  // --- D9. Passport promotion. The Passport is seeded (shortcut: a full garment profile run is out of scope).
  const profileId = randomUUID(), fixture = passportFixture() as any;
  const shotIds = [...one.shots.map(s => s.id), one.shots[0].id];
  const real = new Map((fixture.assets as { asset_id: string }[]).map((a, i) => [a.asset_id, shotIds[i % shotIds.length]]));
  const remap = (value: any, key = ""): any => Array.isArray(value) ? value.map(item => remap(item, key))
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([kk, v]) => [kk, remap(v, kk)]))
    : /asset_ids?$/.test(key) && real.has(value) ? real.get(value) : value;
  const doc = { ...remap(fixture), profile_id: profileId };
  doc.subject = { ...doc.subject, item_id: P1, organisation_id: B, variant_id: P1 };
  must(await admin.from("clothing_profiles").insert({ id: profileId, business_id: B, user_id: purchaser.id, entity_id: E, target_type: "product", target_id: P1, line_id: "main", revision: 1, document: doc }), "passport");
  const before9 = await checksums(db);
  const requestBody = { action: "request", entityId: E, decisionId: approval.json.saved.id, productId: P1, profileId, target: { componentId: "saree", regionId: "body" }, attribute: "motif.family", value: ["bird"], rationale: "Same peacock drawing on the body" };
  const promo = (token: string, patch: object = {}) => api(token, "/api/vision/motif-promotions", { ...requestBody, idempotencyKey: `req-${run}-${++k}`, ...patch });
  for (const [who, token, codes] of [["sales", sales.token, [403]], ["denied", denied.token, [403]], ["B", purchaserB.token, [403, 404]], ["branch2", branch2.token, [403]], ["photographer", photographer.token, [403]]] as const) assert.ok((codes as readonly number[]).includes((await promo(token)).status), who);
  assert.equal((await promo(purchaser.token, { attribute: "colour.primary", value: ["red"] })).status, 400);
  const key = `req-${run}-replay`;
  const requested = await api(purchaser.token, "/api/vision/motif-promotions", { ...requestBody, idempotencyKey: key });
  assert.equal(requested.status, 200, show(requested));
  const replay = await api(purchaser.token, "/api/vision/motif-promotions", { ...requestBody, idempotencyKey: key });
  assert.equal(replay.json?.saved?.id, requested.json.saved.id, "lost acknowledgement replay returns the same request");
  assert.equal((await promo(purchaser.token)).status, 409, "a second open request for the same field is refused");
  const promotion = requested.json.saved;
  const decide = (token: string, action: string, current = promotion, kk = `dec-${run}-${++k}`) => api(token, "/api/vision/motif-promotions", { action, entityId: E, promotionId: current.id, expectedEventId: current.events.at(-1).id, rationale: `${action}: checked crop and Passport`, idempotencyKey: kk });
  assert.equal((await decide(purchaser.token, "approve")).status, 403, "requester");
  assert.equal((await decide(manager.token, "approve")).status, 403, "link approver");
  const [x, y] = await Promise.all([decide(adminU.token, "approve"), decide(owner.token, "approve")]);
  const winners = [x, y].filter(r => r.status === 200);
  assert.equal(winners.length, 1, `exactly one concurrent approval applies: ${x.status}/${y.status}`);
  assert.ok([x, y].some(r => r.status === 409), "the other sees a conflict");
  const applied = winners[0].json.saved, approver = x.status === 200 ? adminU : owner;
  assert.deepEqual(applied.events.map((e: any) => e.state), ["requested", "approved", "applied"]);
  assert.equal((await decide(adminU.token, "approve", applied)).status, 409, "duplicate approval after application");
  const profile = must(await admin.from("clothing_profiles").select("revision,document").eq("id", profileId).single(), "profile") as any;
  const value = acceptedProjection(profile.document).get(targetKey({ component_id: "saree", region_id: "body" }, "motif.family"));
  assert.deepEqual([profile.revision, value?.value, value?.producer.actor_id], [2, ["bird"], approver.id]);
  const after9 = await checksums(db);
  assert.deepEqual(Object.keys(after9).filter(t => after9[t] !== before9[t]), ["clothing_profiles"], "approval writes only the Passport");
  pass("D9-1", `${purchaser.tag} → ${approver.tag}`, "A/Shop", "POST /api/vision/motif-promotions",
    "sales, denied, photographer, other branch and B refused; invalid attribute 400; replay returns the same request; a second open request 409; requester and link approver refused; of two concurrent independent approvals exactly one applies; duplicate approval 409; Passport r1→r2 with motif.family=bird by the approver; only clothing_profiles changed",
    `${x.status}/${y.status}; revision 2`, { promotion: promotion.id });

  // --- D5. Stale sources against the older snapshot. Each case leaves the unaffected references ranked.
  const expectRanked = async (gone: string[], label: string) => {
    const r = (await retrieve(purchaser.token)).json.saved, c = candidates(r), live = all.filter(id => !gone.includes(id));
    assert.ok(subsetOf(c, live) && gone.every(id => !c.has(id)), `${label}: old snapshot ranks only live members (top 5): ${[...c]}`);
    const fresh = (await ok(manager.token, "/api/vision/motif-gallery", { action: "snapshot", entityId: E })).saved;
    assert.deepEqual(ids(fresh), new Set(live), `${label}: a new snapshot admits only live references`);
    const row = await reread();
    assert.deepEqual([row.checksum, JSON.stringify(row.document)], [oldRow.checksum, JSON.stringify(oldRow.document)], `${label}: the old snapshot keeps its membership and checksum`);
    return fresh;
  };
  const gone: string[] = [];
  // 1. Photograph removed. 045 lets removal_requested_at be set only for assets in a purchase_photo_cleanup record (draft
  // cleanup); no product-photo path exists, and a direct update is refused (asserted). The state is reached through that record.
  const direct = await admin.from("capture_assets").update({ removal_requested_at: new Date().toISOString() }).eq("id", body.id);
  assert.match(String(direct.error?.message), /photo_removal_requested/, "a product photo cannot be marked removed directly");
  must(await admin.from("purchase_photo_cleanup").insert({ business_id: B, draft_id: `p15-removal-${run}`, user_id: photographer.id, asset_ids: [body.id], status: "pending" }), "cleanup record");
  must(await admin.from("capture_assets").update({ removal_requested_at: new Date().toISOString() }).eq("id", body.id), "remove photo");
  gone.push(ref.A.id); await expectRanked(gone, "photo removed");
  assert.equal((await identity(purchaser.token, "propose", { referenceId: ref.A.id, name: "stale A" })).status, 409, "a removed-photo crop cannot start an identity");
  pass("D5-1", "service role (state); purchaser, manager", "A/Shop", "purchase_photo_cleanup + removal_requested_at (no product-photo user path; direct update refused); retrieve/snapshot APIs", "removed photo: A leaves new snapshots and old-snapshot ranking; old snapshot unchanged; identity refuses A; others ranked", "A excluded, 5 ranked");
  // 2. Photograph retaken (user path: attach a new photo to the same view).
  const retake = await upload(photographer.token, one.request, "p16.jpg");
  const cur = await ok(photographer.token, `/api/vision/sessions/${one.session.id}`);
  await ok(photographer.token, `/api/vision/sessions/${one.session.id}/assets`, { revision: cur.revision, assetId: retake.id, view: "border_detail" });
  gone.push(ref.B.id); await expectRanked(gone, "photo retaken");
  pass("D5-2", ...ctx(photographer), "POST /api/vision/sessions/:id/assets (retake)", "retake: B leaves new snapshots and ranking; old snapshot unchanged; others ranked", "B excluded, 4 ranked");
  // 3. Region redrawn (user path: supersede).
  await region(photographer.token, one.session.id, pallu, box(0.32, 0.32), "motif", { supersedesId: Cx.id, baseRevision: Cx.revision });
  gone.push(ref.C.id); await expectRanked(gone, "region redrawn");
  pass("D5-3", ...ctx(photographer), "POST /api/vision/sessions/:id/regions (supersede)", "redraw: C leaves new snapshots and ranking; old snapshot unchanged; others ranked", "C excluded, 3 ranked");
  // 4. Reference revoked (D6 negative cases first).
  for (const [who, token] of [["sales", sales.token], ["business B", purchaserB.token], ["other branch", branch2.token]] as const) await refused(token, "/api/vision/motif-gallery", { action: "revoke", referenceId: ref.D.id }, [403, 404], `${who} revoke`);
  await ok(manager.token, "/api/vision/motif-gallery", { action: "revoke", referenceId: ref.D.id });
  const again = await api(manager.token, "/api/vision/motif-gallery", { action: "revoke", referenceId: ref.D.id });
  assert.ok([200, 404, 409].includes(again.status), `repeat revoke ${show(again)}`);
  gone.push(ref.D.id); await expectRanked(gone, "revoked");
  const ended = (await ok(manager.token, `/api/vision/motif-identities?entity=${E}`)).associations.filter((a: any) => a.reference_id === ref.D.id);
  assert.ok(ended.length && ended.every((a: any) => a.superseded_at || a.state !== "accepted" || a.reference_removed), `D's association is ended: ${JSON.stringify(ended).slice(0, 200)}`);
  const listedAfter = await ok(manager.token, `/api/vision/motif-gallery?entity=${E}`);
  assert.ok(!JSON.stringify(listedAfter).includes(ref.D.id) || JSON.stringify(listedAfter).includes("removed"), "revoked crop leaves the review list");
  const afterRevoke = await ok(adminU.token, `/api/vision/motif-promotions?entity=${E}&product=${P1}`);
  assert.equal(promotionStatus(afterRevoke.promotions[0]).status, "needs_review");
  const profile2 = must(await admin.from("clothing_profiles").select("revision,document").eq("id", profileId).single(), "profile") as any;
  assert.deepEqual([profile2.revision, acceptedProjection(profile2.document).get(targetKey({ component_id: "saree", region_id: "body" }, "motif.family"))?.value], [2, ["bird"]]);
  assert.ok([403, 409].includes((await link(manager.token, { state: "approved", productId: P1, identityId: Y, associationId: pair.id })).status), "revoked evidence cannot back a new link");
  pass("D5-4/D6-1", ...ctx(manager), "POST /api/vision/motif-gallery (revoke)",
    "sales, B and other branch cannot revoke; manager revokes; repeat has no second effect; D leaves snapshots and ranking; identity association ended; crop leaves the review list; promotion needs_review; Passport stays r2 with bird; revoked evidence backs no new link; control E and F still ranked",
    `repeat → ${again.status}; ranked = E,F`);
  if (LOCAL_ACCEPTANCE) {
    const provenance = await ok(owner.token, `/api/vision/motif-identities/reviews?entity=${E}&reference=${ref.D.id}`);
    assert.deepEqual([provenance.eligible, provenance.reason, provenance.decisions.length], [false, "source_stale", 2]);
    assert.ok(provenance.adjudicationId, "revocation retains the prior adjudication audit record");
    pass("P7-4", ...ctx(owner), "GET independent review after real reference revoke", "source revocation invalidates eligibility and retains both independent decisions and adjudication", "eligible=false; source_stale; two decisions and prior adjudication retained");
  }

  // --- Operational isolation over the whole journey.
  const after = await checksums(db);
  const changed = Object.keys(after).filter(t => after[t] !== before[t]);
  const allowed = new Set(["capture_assets", "clothing_profiles", "visual_pipeline_runs", "product_worker_heartbeats", "purchase_photo_cleanup"]);
  assert.deepEqual(changed.filter(t => !allowed.has(t)), [], `unexpected operational writes: ${changed}`);
  pass("ISO-1", "all actors", "A,B", "md5 of every non-Vision public table before/after", "only capture records, the worker queue/heartbeat and the approved Passport change; no stock, sales, purchase, production, accounting or Tally table changes",
    `changed: ${changed.join(", ")}`);

  // --- Fixture for the browser pass: a fresh crop F is still live for the Revoke button; accounts stay local.
  writeFileSync(LOCAL_ACCEPTANCE ? ".env.phase7-auth-ui.local" : ".env.p15-ui.local", Object.entries({
    P15_RUN: run, P15_ENTITY: E, P15_PRODUCT: P1, P15_SESSION: one.session.id, P15_REF_F: ref.F.id, P15_REF_E: ref.E.id,
    P15_MANAGER_EMAIL: accounts.manager.email, P15_MANAGER_PASSWORD: accounts.manager.password,
    P15_PHOTOGRAPHER_EMAIL: accounts.photographer.email, P15_PHOTOGRAPHER_PASSWORD: accounts.photographer.password,
    P15_SALES_EMAIL: accounts.sales.email, P15_SALES_PASSWORD: accounts.sales.password,
    ...(LOCAL_ACCEPTANCE ? { P7_REVIEWER_ONE_EMAIL: accounts.blindOne.email, P7_REVIEWER_ONE_PASSWORD: accounts.blindOne.password, P7_REVIEWER_TWO_EMAIL: accounts.blindTwo.email, P7_REVIEWER_TWO_PASSWORD: accounts.blindTwo.password } : {}),
  }).map(([a, b]) => `${a}=${b}`).join("\n") + "\n");
  writeFileSync(EVIDENCE_PATH, JSON.stringify({ project: PROJECT, base: BASE, at: new Date().toISOString(), provenance: SOURCE_PROVENANCE, run, business: { A: B, B: B2 }, evidence, fixtureOnly: true, cameraHardware: "BLOCKED — no actual device", empiricalTesting: "NOT_RUN", sareeAccuracy: "NOT_EVALUATED" }, null, 2) + "\n");
  await db.end();
  console.log(`PASS signed-in Vision journey on ${PROJECT} (${evidence.length} checks)`);
}

main().catch(fail);
