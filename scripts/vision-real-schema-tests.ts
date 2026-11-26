import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./vision-real-schema-harness";
import { passportFixture } from "./passport-tests";

// Consolidated Phases 1-6 audit on the real Threadflo schema: every migration from 001 applied once, in order, on PostgreSQL 17.
// Synthetic records only. Worker output (vision summary, DINOv2 vectors) is written the way the worker publishes it; no model runs here.
const DATABASE = "threadflo_passport_test_real_schema";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const B = id(1), B2 = id(2), G = id(3), G2 = id(4), E = id(20), E2 = id(21), E3 = id(22), LOC = id(30);
const OWNER = id(10), PURCHASER = id(11), MANAGER = id(12), ADMIN = id(13), SALES = id(14), BRANCH2 = id(15), OUTSIDER = id(16), DENIED = id(17);
const P1 = id(301), P2 = id(302), PFOREIGN = id(303), PROFILE = id(401);
const GEOMETRY = { kind: "rectangle", x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
const VIEWS = ["overview", "body_detail", "border_detail", "pallu_detail", "motif_detail"];
// Pre-Vision functions the Vision chain is designed to wrap (Phase 1 keeps the earlier bodies as *_previous and delegates to them).
const WRAPPED = ["enqueue_garment_job(uuid,uuid,uuid,uuid,text,jsonb)", "publish_garment_job(uuid,uuid,text,text,text,jsonb,jsonb,text,integer,jsonb)"];

type Q = (sql: string, params?: unknown[]) => Promise<Record<string, any>[]>;
const query = (client: pg.Client): Q => async (sql, params = []) => (await client.query(sql, params)).rows;
const one = async (q: Q, sql: string, params: unknown[] = []) => (await q(sql, params))[0];

async function applyChain(client: pg.Client, until?: string) {
  await client.query(PLATFORM);
  const applied: string[] = [];
  for (const file of await migrationFiles()) {
    if (until && file.name >= until) break;
    await client.query(await migrationText(file));
    applied.push(file.name);
  }
  return applied;
}

const CATALOGUE = {
  functions: `select p.oid::regprocedure::text sig, md5(p.prosrc) body, p.prosecdef definer, coalesce(array_to_string(p.proconfig, ','), '') config, coalesce(p.proacl::text, '') acl
    from pg_proc p where p.pronamespace = 'public'::regnamespace`,
  triggers: `select tgrelid::regclass::text || ':' || tgname as name, tgfoid::regprocedure::text as fn, tgenabled from pg_trigger where not tgisinternal`,
  tables: `select c.relname, c.relrowsecurity rls, coalesce(c.relacl::text, '') acl from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm')`,
  policies: `select tablename || ':' || policyname as name, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public'`,
};
async function catalogue(q: Q) {
  const out: Record<string, Map<string, string>> = {};
  for (const [kind, sql] of Object.entries(CATALOGUE)) out[kind] = new Map((await q(sql)).map(row => [String(Object.values(row)[0]), JSON.stringify(row)]));
  return out;
}

// Seeds the real tenant, branch, user, product and photograph rows the journey needs. Called identically for both legacy parity databases.
async function seedTenants(q: Q) {
  await q(`insert into auth.users(id, email) select u, u::text || '@synthetic.test' from unnest($1::uuid[]) u`, [[OWNER, PURCHASER, MANAGER, ADMIN, SALES, BRANCH2, OUTSIDER, DENIED]]);
  await q(`insert into businesses(id, name) values ($1, 'Synthetic business'), ($2, 'Other synthetic business')`, [B, B2]);
  await q(`insert into business_groups(id, name) values ($1, 'Synthetic group'), ($2, 'Other group')`, [G, G2]);
  await q(`insert into company_entities(id, name, business_group_id) values ($1, 'Shop', $4), ($2, 'Second shop', $4), ($3, 'Other business shop', $5)`, [E, E2, E3, G, G2]);
  await q(`insert into inventory_locations(id, company_entity_id, name, business_group_id) values ($1, $2, 'Front', $3)`, [LOC, E, G]);
  await q(`insert into products(id, title, status, business_group_id, current_entity_id, category, internal_code, metadata) values
    ($1, 'Synthetic saree one', 'active', $4, $5, 'saree', 'SYN-1', '{}'), ($2, 'Synthetic saree two', 'active', $4, $5, 'saree', 'SYN-2', '{}'), ($3, 'Other business saree', 'active', $6, $7, 'saree', 'OTH-1', '{}')`,
    [P1, P2, PFOREIGN, G, E, G2, E3]);
  await q(`insert into entity_access(user_id, company_entity_id, permissions) values ($1, $4, '{"view":true}'), ($2, $4, '{"view":true}'), ($3, $5, '{"view":true}'), ($6, $4, '{"item_master_edit":false,"view":true}')`, [PURCHASER, SALES, BRANCH2, E, E2, DENIED]);
}

async function photo(q: Q, asset: number, target: { type: string; id: string; line: string | null }, user = PURCHASER, orientation = 1) {
  const sha = createHash("sha256").update(`synthetic-photo-${asset}`).digest("hex");
  await q(`insert into capture_assets(id, business_id, user_id, entity_id, mode, target_type, target_id, line_id, page_id, capture_method, original_path, expected_size, expected_mime, status, version, metadata, orientation)
    values ($1::uuid, $2, $3, $4, 'product', $5, $6, $7, $8, 'camera_still', 'synthetic/' || $1::text, 1000, 'image/jpeg', 'stored', 1, $9, $10)`,
    [id(asset), B, user, E, target.type, target.id, target.line, randomUUID(), JSON.stringify({ original: { sha256: sha, width_px: 1200, height_px: 800 } }), orientation]);
  return { id: id(asset), sha };
}

function vector(seed: number) {
  const values = Array.from({ length: 384 }, (_, i) => Number((Math.sin(seed * 0.7 + i * 0.31) + 1.2).toFixed(4)));
  const canonical = JSON.stringify(values);
  return { canonical, sha: createHash("sha256").update(canonical).digest("hex") };
}

// The same legacy garment jobs (product image, and capture run that saves a Passport) on a database stopped at 104 and on the full chain.
async function legacyGarmentRun(client: pg.Client) {
  const q = query(client);
  await seedTenants(q);
  const assets = [] as { id: string; sha: string }[];
  for (const n of [0, 1]) assets.push(await photo(q, 1500 + n, { type: "product", id: P1, line: "main" }));
  const fixture = passportFixture() as any;
  const real = new Map((fixture.assets as { asset_id: string }[]).map((asset, i) => [asset.asset_id, assets[i % 2].id]));
  const remap = (value: any, key = ""): any => Array.isArray(value) ? value.map(item => remap(item, key))
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remap(v, k)]))
    : /asset_ids?$/.test(key) && real.has(value) ? real.get(value) : value;
  const doc = { ...remap(fixture), profile_id: PROFILE };
  doc.subject = { ...doc.subject, item_id: P1 };
  await q(`insert into clothing_profiles(id, business_id, user_id, entity_id, target_type, target_id, line_id, revision, document) values ($1, $2, $3, $4, 'product', $5, 'main', 1, $6)`, [PROFILE, B, PURCHASER, E, P1, doc]);
  await q(`insert into visual_product_images(id, business_id, product_id, original_object_path, original_sha256, mime_type, width, height) values ($1, $2, $3, 'synthetic/image', 'sha-image', 'image/jpeg', 800, 1200), ($4, $5, null, 'synthetic/other', 'sha-other', 'image/jpeg', 800, 1200)`, [id(601), B, P1, id(602), B2]);
  for (const [run, key] of [[id(611), "legacy-capture"], [id(612), "legacy-stale"]]) await q(`insert into capture_runs(id, business_id, user_id, entity_id, mode, asset_ids, input_key, profile_id, status) values ($1, $2, $3, $4, 'product', $5, $6, $7, 'queued')`, [run, B, PURCHASER, E, assets.map(a => a.id), key, PROFILE]);
  const outcome = async (fn: () => Promise<unknown>) => { try { return { ok: await fn() }; } catch (error) { return { error: (error as Error).message }; } };
  const enqueue = (job: string, image: string | null, capture: string | null, key: string, input: object, business = B) => one(q, "select public.enqueue_garment_job($1,$2,$3,$4,$5,$6::jsonb) as j", [job, business, image, capture, key, JSON.stringify(input)]).then(row => row.j);
  const claim = (job: string) => one(q, "select public.claim_garment_job('legacy-worker', 60, $1) as j", [job]).then(row => row.j);
  const publish = (job: Record<string, any>, op: string, status: string, token = job.claim_token, revision: number | null = null, document: object | null = null) =>
    one(q, "select public.publish_garment_job($1,$2,$3,$4,$5,'[]'::jsonb,$6::jsonb,null,$7,$8::jsonb) as ok", [job.id, token, job.job_key, op, status, JSON.stringify({ result: "synthetic" }), revision, document ? JSON.stringify(document) : null]).then(row => row.ok);
  const captureInput = { kind: "garment", profileAssets: doc.assets, components: doc.components, category: doc.catalogue_kind };
  const steps: Record<string, unknown> = {};
  steps.image = await outcome(() => enqueue(id(701), id(601), null, "legacy-image", { kind: "garment" }));
  steps.imageReplay = await outcome(() => enqueue(id(799), id(601), null, "legacy-image", { kind: "garment" }));
  steps.noSource = await outcome(() => enqueue(id(702), null, null, "legacy-none", { kind: "garment" }));
  steps.otherBusiness = await outcome(() => enqueue(id(703), id(602), null, "legacy-foreign", { kind: "garment" }));
  const imageJob = await claim(id(701));
  steps.wrongToken = await outcome(() => publish(imageJob, "op-1", "needs_review", randomUUID()));
  steps.imagePublish = await outcome(() => publish(imageJob, "op-1", "needs_review"));
  steps.imageRepublish = await outcome(() => publish(imageJob, "op-1", "needs_review"));
  steps.capture = await outcome(() => enqueue(id(704), null, id(611), "legacy-capture", captureInput));
  const captureJob = await claim(id(704));
  steps.capturePublish = await outcome(() => publish(captureJob, "op-2", "needs_review", captureJob.claim_token, 1, { ...doc, revision: 2 }));
  steps.stale = await outcome(() => enqueue(id(705), null, id(612), "legacy-stale", { ...captureInput, category: "changed-since" }));
  const staleJob = await claim(id(705));
  steps.stalePublish = await outcome(() => publish(staleJob, "op-3", "needs_review"));
  const rows = await q(`select id, status, error, output, attempts, pipeline_version, (select array_agg(k order by k) from jsonb_object_keys(published_ops) k) ops from visual_pipeline_runs order by id`);
  const runs = await q(`select id, status, stage, result, error, attempts from capture_runs order by id`);
  const profile = await one(q, "select revision, document from clothing_profiles where id=$1", [PROFILE]);
  return JSON.parse(JSON.stringify({ steps, rows, runs, profile }));
}

async function main() {
  const c = await startCluster(DATABASE);
  if (typeof c === "string") {
    console.log(`BLOCKED real-schema audit: ${c}`);
    process.exit(2);
  }
  const q = query(c.client);
  try {
    // 1. The real chain: 001-104, then 105-118, once each, in order.
    const files = await migrationFiles();
    const versions = files.map(file => file.name.slice(0, 3));
    assert.equal(new Set(versions).size, versions.length, "one migration per version");
    const vision = files.filter(file => file.name >= "105_").map(file => file.name);
    assert.deepEqual(vision.map(name => name.slice(0, 3)), ["105", "106", "107", "108", "109", "110", "111", "112", "113", "114", "115", "116", "117", "118"]);
    await applyChain(c.client, "105_");
    const before = await catalogue(q);
    for (const file of files.filter(file => file.name >= "105_")) await c.client.query(await migrationText(file));
    const after = await catalogue(q);
    console.log(`PASS all ${files.length} real migrations (001-${versions.at(-1)}) apply once, in order, on PostgreSQL ${(await one(q, "show server_version")).server_version} with the Supabase platform roles and default privileges`);

    // 2. Nothing operational is replaced, dropped, re-triggered or re-granted, except the two designed garment wrappers.
    const changed = (kind: string) => [...before[kind]].filter(([name, row]) => after[kind].get(name) !== row).map(([name]) => name);
    const replaced = changed("functions");
    assert.deepEqual(replaced.filter(sig => !after.functions.has(sig) ), [], "no pre-Vision function is dropped");
    assert.deepEqual(replaced.sort(), [...WRAPPED].sort(), "only the designed garment enqueue/publish wrappers replace pre-Vision functions");
    for (const sig of WRAPPED) {
      const previous = JSON.parse(before.functions.get(sig)!), now = JSON.parse(after.functions.get(sig)!);
      assert.deepEqual([now.definer, now.acl], [previous.definer, previous.acl], `${sig} keeps its security mode and grants`);
      const kept = JSON.parse(after.functions.get(sig.replace("_job(", "_previous("))!);
      assert.equal(kept.body, previous.body, `${sig} keeps the earlier body as *_previous`);
    }
    assert.deepEqual(changed("triggers"), [], "no pre-Vision trigger is changed or removed");
    assert.deepEqual([...after.triggers.keys()].filter(name => !before.triggers.has(name) && !name.startsWith("vision_")), [], "Vision adds triggers only to Vision tables");
    assert.deepEqual(changed("tables"), [], "no pre-Vision table changes RLS or grants");
    assert.deepEqual(changed("policies"), [], "no pre-Vision policy changes");
    const newFunctions = [...after.functions.keys()].filter(sig => !before.functions.has(sig) && !/_previous\(/.test(sig));
    const exposed = await q(`select p.oid::regprocedure::text sig from pg_proc p where p.pronamespace = 'public'::regnamespace and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`);
    assert.deepEqual(exposed.map(row => row.sig).filter(sig => newFunctions.includes(sig)), [], "no Vision function is executable by anon or authenticated");
    const definers = await q(`select p.oid::regprocedure::text sig, coalesce(array_to_string(p.proconfig, ','), '') config from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef`);
    for (const row of definers.filter(row => newFunctions.includes(row.sig))) assert.match(row.config, /search_path=public/, `${row.sig} pins search_path`);
    const tables = await q(`select c.relname, c.relrowsecurity rls, has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger') a, has_table_privilege('authenticated', c.oid, 'select,insert,update,delete,truncate,references,trigger') u
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'vision\\_%'`);
    const created = tables.filter(row => !before.tables.has(row.relname));
    assert.equal(created.length, 20, "migrations 105-116 create 20 Vision tables");
    assert.deepEqual(created.filter(row => !row.rls || row.a || row.u).map(row => row.relname), [], "every new Vision table has RLS and no anon/authenticated privilege");
    assert.deepEqual((await q(`select conrelid::regclass::text t from pg_constraint where not convalidated and conrelid::regclass::text like 'vision\\_%'`)), []);
    assert.deepEqual((await q(`select indexrelid::regclass::text i from pg_index where not indisvalid`)), []);
    console.log(`PASS only enqueue/publish_garment_job are wrapped (bodies kept as *_previous, grants unchanged); no operational trigger, policy or grant changes; ${created.length} Vision tables have RLS; ${newFunctions.length} new functions are service-role only; definer functions pin search_path`);

    // 3. Seed the real tenant tables, then snapshot every table outside Vision so the journey can prove what it did not touch.
    await seedTenants(q);
    await q(`insert into sales_visits(id, business_id, business_group_id, company_entity_id, location_id, created_by, document, status) values ($1, $2, $3, $4, $5, $6, '{}', 'confirmed')`, [id(501), B, G, E, LOC, OWNER]);
    await q(`insert into sale_entries(id, business_group_id, company_entity_id, invoice_number, sale_date, total, status, sales_visit_id) values ($1, $2, $3, 'SI-1', '2026-01-05', 5000, 'confirmed', $4)`, [id(511), G, E, id(501)]);
    await q(`insert into sales_visit_lines(id, visit_id, product_id, snapshot, quantity, total, handed) values ($1, $2, $3, '{"unit":"pcs"}', 2, 5000, 2)`, [id(521), id(501), P1]);
    await q(`insert into inventory_units(id, product_id, company_entity_id, location_id, status, quantity, metadata) values ($1, $2, $3, $4, 'in_stock', 3, '{"unit":"pcs"}')`, [id(531), P1, E, LOC]);
    // The Purchase draft the camera photographs belong to; migration 040 refuses draft photos without exactly one matching line.
    await q(`insert into voucher_drafts(business_id, user_id, draft_key, saved_at, document) values ($1, $2, 'purchase:draft-synthetic-1', 1, $3)`,
      [B, PURCHASER, JSON.stringify({ id: "draft-synthetic-1", h: { company_entity_id: E }, lines: [{ id: "line-1", name: "Synthetic saree" }] })]);
    const draftShots = [] as { id: string; sha: string }[];
    for (const [i] of VIEWS.entries()) draftShots.push(await photo(q, 1000 + i, { type: "draft", id: "draft-synthetic-1", line: "line-1" }));
    const shots = [] as { id: string; sha: string }[];
    for (const [i] of VIEWS.entries()) shots.push(await photo(q, 1100 + i, { type: "product", id: P1, line: "main" }, PURCHASER, i === 4 ? 6 : 1));
    const retake = await photo(q, 1110, { type: "product", id: P1, line: "main" }, PURCHASER, 6);
    // The Passport fixture's photographs become real P1 capture assets: migration 045 checks every Passport asset against capture_assets.
    const fixture = passportFixture() as any;
    const real = new Map((fixture.assets as { asset_id: string }[]).map((asset, i) => [asset.asset_id, [...shots, retake][i].id]));
    const remap = (value: any, key = ""): any => Array.isArray(value) ? value.map(item => remap(item, key))
      : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remap(v, k)]))
      : /asset_ids?$/.test(key) && real.has(value) ? real.get(value) : value;
    assert.ok(real.size <= 6);
    const doc = remap(fixture);
    Object.assign(doc, { profile_id: PROFILE });
    Object.assign(doc.subject, { item_id: P1 });
    await q(`insert into clothing_profiles(id, business_id, user_id, entity_id, target_type, target_id, line_id, revision, document) values ($1, $2, $3, $4, 'product', $5, 'main', 1, $6)`, [PROFILE, B, PURCHASER, E, P1, doc]);
    const queryShots = [] as { id: string; sha: string }[];
    for (const [i] of VIEWS.entries()) queryShots.push(await photo(q, 1200 + i, { type: "product", id: P2, line: "main" }));
    const OUTSIDE_VISION = (await q(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname not like 'vision\\_%' order by 1`)).map(row => row.relname as string);
    const snapshot = async () => {
      const out: Record<string, string> = {};
      for (const table of OUTSIDE_VISION) out[table] = (await one(q, `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) h from public.${table} t`)).h;
      return out;
    };
    const baseline = await snapshot();

    // 4A. Photograph: a product-targeted guided session, reopened, retaken and submitted; the worker publishes through the wrapped functions.
    const open = (key: string, actor = PURCHASER, target = P1) => one(q, "select public.open_vision_capture_session($1,$2,$3,$4,'product',$5,'main',null,$6) as s", [randomUUID(), B, actor, E, target, key]).then(row => row.s);
    const S1 = await open("journey-session-1");
    assert.equal((await open("journey-session-1")).id, S1.id, "the same employee reopens the same session");
    let revision = S1.revision as number;
    for (const [i, view] of VIEWS.entries()) revision = (await one(q, "select public.attach_vision_capture_asset($1,$2,$3,$4,$5,$6) as s", [B, PURCHASER, S1.id, revision, shots[i].id, view])).s.revision;
    await assert.rejects(q("select public.attach_vision_capture_asset($1,$2,$3,$4,$5,'overview')", [B, PURCHASER, S1.id, revision, draftShots[0].id]), /asset_scope/, "a draft photograph is not attachable to a product session without a binding");
    await assert.rejects(q("select public.attach_vision_capture_asset($1,$2,$3,$4,$5,'overview')", [B, PURCHASER, S1.id, revision - 1, shots[0].id]), /revision_conflict/);
    const links = async (session: string) => q("select * from vision_capture_session_assets where session_id=$1 order by view_role, generation", [session]);
    const linkFor = async (session: string, view: string) => (await links(session)).find(row => row.view_role === view && row.active)!;
    const firstMotif = await linkFor(S1.id, "motif_detail");
    const save = (session: string, actor: string, role: string, link: Record<string, any>, sha: string, key: string, type = "motif", width = 800, height = 1200, orientation = 6) =>
      q("select public.save_vision_region($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,null,null,null,$15) as r", [randomUUID(), B, actor, role, session, link.asset_id, link.generation, link.asset_version, sha, type, JSON.stringify(GEOMETRY), width, height, orientation, key]).then(rows => rows[0].r);
    const early = await save(S1.id, PURCHASER, "purchase", firstMotif, shots[4].sha, "journey-region-early");
    revision = (await one(q, "select public.attach_vision_capture_asset($1,$2,$3,$4,$5,'motif_detail') as s", [B, PURCHASER, S1.id, revision, retake.id])).s.revision;
    assert.equal((await one(q, "select review_status from vision_region_observations where id=$1", [early.id])).review_status, "superseded", "a retake supersedes regions drawn on the replaced photograph");
    assert.equal((await links(S1.id)).filter(row => row.view_role === "motif_detail" && row.active).length, 1);
    const submitted = (await one(q, "select public.submit_vision_capture($1,$2,$3,$4) as s", [B, PURCHASER, S1.id, revision])).s;
    assert.equal(submitted.workflow, "submitted");
    assert.equal((await one(q, "select public.submit_vision_capture($1,$2,$3,$4) as s", [B, PURCHASER, S1.id, revision])).s.pipeline_run_id, submitted.pipeline_run_id, "a retried submit keeps one worker job");
    const claim = async (jobId: string) => (await one(q, "select public.claim_garment_job('audit-worker', 60, $1) as j", [jobId])).j;
    const job = await claim(submitted.pipeline_run_id);
    assert.equal(job.job_input.kind, "vision_capture_session");
    assert.equal((await one(q, "select public.publish_garment_job($1,$2,$3,'summary',$4,'[]'::jsonb,$5::jsonb) as ok", [job.id, job.claim_token, job.job_key, "needs_review", JSON.stringify({ coverage: [] })])).ok, true);
    assert.equal((await one(q, "select review from vision_capture_sessions where id=$1", [S1.id])).review, "needs_review");
    console.log("PASS A: a product-targeted session reopens idempotently, a retake supersedes earlier regions, submit is retry-safe, and the worker publishes through the wrapped functions");

    // 4B. Regions: orientation-aware coordinates on the current photograph, owner-only on drafts, duplicate-safe.
    const motifLink = await linkFor(S1.id, "motif_detail");
    await assert.rejects(save(S1.id, PURCHASER, "purchase", motifLink, retake.sha, "journey-region-upright", "motif", 1200, 800, 1), /region_source/, "coordinates must match the stored orientation");
    await assert.rejects(save(S1.id, SALES, "sales", motifLink, retake.sha, "journey-region-sales"), /region_denied/);
    await assert.rejects(save(S1.id, OUTSIDER, "purchase", motifLink, retake.sha, "journey-region-other"), /region_denied/);
    const region = await save(S1.id, PURCHASER, "purchase", motifLink, retake.sha, "journey-region-motif");
    assert.equal((await save(S1.id, PURCHASER, "purchase", motifLink, retake.sha, "journey-region-motif")).id, region.id, "a duplicate save returns the same evidence");
    const listed = (await one(q, "select public.list_vision_regions($1,$2,'purchase',$3) as l", [B, PURCHASER, S1.id])).l;
    assert.deepEqual(listed.filter((row: any) => row.review_status === "saved").map((row: any) => [row.id, row.geometry, row.asset_id, row.orientation ?? 6]), [[region.id, GEOMETRY, retake.id, 6]]);
    console.log("PASS B: regions reference the current photograph and revision, keep their coordinates on reopening, respect orientation, and refuse other employees and roles");

    // 4C. Specialist evidence is stored as observed, never as accepted attributes.
    const evidence = { schema: "threadflo.region-specialist.v1", attributesAccepted: false, motifIdentityAccepted: false, modifiesOperations: false, region: { regionType: "motif" }, colour: { basis: "photographic_observation" } };
    const specialist = (patch: object, key: string) => q("select public.save_vision_region_specialist($1,$2,$3,'purchase',$4,$5,1,$6,'threadflo.dinov2-vits14-384','1.0.0','threadflo.saree-motif-gallery','keyless-fixture-v1',$7,$8::jsonb) as r", [randomUUID(), B, PURCHASER, S1.id, region.id, key, "a".repeat(64), JSON.stringify({ ...evidence, ...patch })]);
    await specialist({}, "journey-specialist");
    for (const flag of ["attributesAccepted", "motifIdentityAccepted", "modifiesOperations"]) await assert.rejects(specialist({ [flag]: true }, `journey-${flag}`), /attributes_accepted/);
    console.log("PASS C: specialist output is stored as evidence only; any claim to accept attributes, identities or operational changes is refused");

    // 4D. Features, reference, snapshot and retrieval. The worker output here is synthetic; the DINOv2 worker itself is not run in this test.
    const feature = async (session: string, observation: Record<string, any>, sha: string, seed: number) => {
      const key = `motif-feature:${observation.id}:${observation.revision}:threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1`;
      const jobId = (await one(q, "select public.enqueue_motif_feature_job($1,$2,$3,$4,$5::jsonb) as j", [randomUUID(), B, session, key, JSON.stringify({ kind: "motif_feature", observationId: observation.id, revision: observation.revision, sha256: sha })])).j;
      const claimed = await claim(jobId);
      const v = vector(seed);
      assert.equal((await one(q, "select public.publish_garment_job($1,$2,$3,'feature',$4,'[]'::jsonb,$5::jsonb) as ok", [claimed.id, claimed.claim_token, claimed.job_key, "needs_review", JSON.stringify({ status: "extracted", vectorCanonical: v.canonical, vectorSha256: v.sha, checkpointVerified: false })])).ok, true);
      return jobId;
    };
    await feature(S1.id, region, retake.sha, 1);
    const reference = (await one(q, "select public.save_motif_reference($1,$2,$3,'purchase',$4,'journey-reference',$5,'Synthetic peacock crop') as r", [randomUUID(), B, PURCHASER, S1.id, region.id])).r;
    assert.equal(reference.source, "dinov2-worker");
    for (const [kind, decision] of [["usability", "usable"], ["inclusion", "include"]]) await q("select public.append_motif_review($1,$2,$3,'manager',$4,$5,$6,null,null)", [randomUUID(), B, MANAGER, reference.id, kind, decision]);
    // A draft (Purchase camera) reference is saved but stays out of the shared gallery.
    const D = await q("select public.open_vision_capture_session($1,$2,$3,$4,'draft','draft-synthetic-1','line-1',null,'journey-draft') as s", [randomUUID(), B, PURCHASER, E]).then(rows => rows[0].s);
    let draftRevision = D.revision;
    for (const [i, view] of VIEWS.entries()) draftRevision = (await one(q, "select public.attach_vision_capture_asset($1,$2,$3,$4,$5,$6) as s", [B, PURCHASER, D.id, draftRevision, draftShots[i].id, view])).s.revision;
    const draftRegion = await save(D.id, PURCHASER, "purchase", await linkFor(D.id, "motif_detail"), draftShots[4].sha, "journey-draft-region", "motif", 1200, 800, 1);
    await feature(D.id, draftRegion, draftShots[4].sha, 1);
    const draftReference = (await one(q, "select public.save_motif_reference($1,$2,$3,'purchase',$4,'journey-draft-reference',$5,null) as r", [randomUUID(), B, PURCHASER, D.id, draftRegion.id])).r;
    for (const [kind, decision] of [["usability", "usable"], ["inclusion", "include"]]) await q("select public.append_motif_review($1,$2,$3,'purchase',$4,$5,$6,null,null)", [randomUUID(), B, PURCHASER, draftReference.id, kind, decision]);
    await assert.rejects(q("select public.publish_motif_gallery_snapshot($1,$2,'purchase',$3)", [B, PURCHASER, E]), /reference_denied/);
    const gallery = (await one(q, "select public.publish_motif_gallery_snapshot($1,$2,'manager',$3) as g", [B, MANAGER, E])).g;
    assert.deepEqual(gallery.references.map((row: any) => row.id), [reference.id], "only the reviewed product reference enters the snapshot; the draft reference does not");
    assert.equal((await one(q, "select public.publish_motif_gallery_snapshot($1,$2,'manager',$3) as g", [B, MANAGER, E])).g.checksum, gallery.checksum, "snapshot membership is reproducible");
    const S2 = await open("journey-session-2", PURCHASER, P2);
    let r2 = S2.revision;
    for (const [i, view] of VIEWS.entries()) r2 = (await one(q, "select public.attach_vision_capture_asset($1,$2,$3,$4,$5,$6) as s", [B, PURCHASER, S2.id, r2, queryShots[i].id, view])).s.revision;
    const queryRegion = await save(S2.id, PURCHASER, "purchase", await linkFor(S2.id, "motif_detail"), queryShots[4].sha, "journey-query-region", "motif", 1200, 800, 1);
    const retrieve = (session: string, observation: string, entity = E, business = B) => one(q, "select public.retrieve_motif_snapshot($1,$2,'purchase',$3,$4,$5,$6) as r", [business, PURCHASER, entity, gallery.id, session, observation]).then(row => row.r);
    const notRun = await retrieve(S2.id, queryRegion.id);
    assert.deepEqual([notRun.status, notRun.candidates.length, notRun.identityAccepted], ["not_run", 0, false], "a missing feature is not_run, not an abstention");
    await feature(S2.id, queryRegion, queryShots[4].sha, 1.05);
    const ranked = await retrieve(S2.id, queryRegion.id);
    assert.deepEqual([ranked.status, ranked.scoreInterpretation, ranked.identityAccepted, ranked.candidates[0]?.referenceId], ["candidates", "uncalibrated_ranking", false, reference.id]);
    assert.equal(typeof ranked.candidates[0].cosine, "number");
    await assert.rejects(retrieve(S2.id, queryRegion.id, E2), /snapshot_denied/, "another branch cannot use this branch's snapshot");
    await assert.rejects(retrieve(S2.id, queryRegion.id, E, B2), /snapshot_denied/, "another business cannot use it");
    console.log("PASS D: features come only from the worker job, the draft reference stays out of the gallery, snapshots are reproducible, missing features are not_run, and ranking is uncalibrated and branch-scoped");

    // 4E-F. Identity confirmation and the product link, through their own functions.
    let identityKey = 0;
    const decide = (action: string, input: object, role = "manager", actor = MANAGER) => one(q, "select public.decide_motif_identity($1,$2,$3,$4,$5,$6,$7::jsonb) as r", [B, actor, role, E, `journey-identity-${++identityKey}`, action, JSON.stringify(input)]).then(row => row.r);
    const association = async (identityId: string, referenceId: string) => (await one(q, "select id from vision_motif_identity_associations where identity_id=$1 and reference_id=$2 and superseded_at is null", [identityId, referenceId])).id as string;
    const Y = (await decide("propose", { referenceId: reference.id, name: "Synthetic peacock" }, "purchase", PURCHASER)).identity.id as string;
    await assert.rejects(decide("confirm", { identityId: Y, expectedRevision: 1 }, "purchase", PURCHASER), /identity_denied|denied/);
    await decide("confirm", { identityId: Y, expectedRevision: 1 });
    await decide("associate", { identityId: Y, referenceId: reference.id, state: "accepted", expectedAssociationId: await association(Y, reference.id) });
    let linkKey = 0;
    const link = (input: object, role = "manager", actor = MANAGER) => one(q, "select public.decide_product_motif_link($1,$2,$3,$4,$5,$6,$7::jsonb) as r", [B, G, actor, role, E, `journey-link-${++linkKey}`, JSON.stringify(input)]).then(row => row.r);
    const assocId = await association(Y, reference.id);
    await assert.rejects(link({ state: "approved", productId: P2, identityId: Y, associationId: assocId }), /link_unbound/, "only the photographed product can be linked");
    const proposal = await link({ state: "proposed", productId: P1, identityId: Y, associationId: assocId }, "purchase", PURCHASER);
    await assert.rejects(link({ state: "approved", productId: P1, identityId: Y, associationId: assocId, expectedDecisionId: proposal.id }, "purchase", PURCHASER), /link_denied/);
    const approval = await link({ state: "approved", productId: P1, identityId: Y, associationId: assocId, expectedDecisionId: proposal.id });
    assert.equal(approval.operational_write, false);
    await assert.rejects(decide("propose", { referenceId: draftReference.id, name: "Draft-only crop" }, "purchase", PURCHASER), /evidence_ineligible/, "a Purchase-camera (draft) reference cannot start an identity");
    await assert.rejects(decide("associate", { identityId: Y, referenceId: draftReference.id, state: "accepted" }), /evidence_ineligible/, "nor join one, so it can never reach a product link");
    console.log("PASS E-F: a manager confirms the identity; only the photographed product links, by human approval; a Purchase-camera (draft) reference cannot enter any identity, so it can never link to a product");

    // 4G. Commercial view: the real 035 report source over the real sales and stock tables.
    const { productLinks, summarizeCommerce } = await import("../lib/vision/motif-commerce");
    const catalogueView = (await one(q, "select public.read_motif_identities($1,$2,'manager',$3) as c", [B, MANAGER, E])).c;
    const linkView = (await one(q, "select public.read_product_motif_links($1,$2,$3,'manager',$4) as l", [B, G, MANAGER, E])).l;
    const joined = productLinks(catalogueView, linkView, Y, E);
    assert.deepEqual(joined.rows.filter(row => row.status === "effective").map(row => row.productId), [P1]);
    const sales = (await one(q, "select public.intelligence_report_source($1,$2,$3,'sales','2026-01-01','2026-03-31') as s", [B, G, E])).s;
    const stock = (await one(q, "select public.intelligence_report_source($1,$2,$3,'stock','2026-01-01','2026-03-31') as s", [B, G, E])).s;
    const commerce = summarizeCommerce([P1], sales, stock.rows);
    assert.equal(commerce.totals.productCount, 1);
    console.log(`PASS G: the commercial view reads the real 035 report source (coverage ${commerce.coverage?.status ?? "n/a"}) without writing`);

    // 4H. Promotion into the Product Passport through the real server code and the local Passport adapter.
    process.env.THREADFLO_PASSPORT_TEST_DATABASE_URL = `postgres://postgres@127.0.0.1:${c.port}/${DATABASE}`;
    for (const flag of ["THREADFLO_MOTIF_ATTRIBUTE_PROMOTION", "THREADFLO_MOTIF_COMMERCE", "THREADFLO_MOTIF_IDENTITIES"]) process.env[flag] = "1";
    const { requestMotifPromotion, decideMotifPromotion, readMotifPromotions } = await import("../lib/server/motif-promotions");
    const actor = (userId: string, role: string, businessId = B, businessGroupId = G) => ({ userId, businessId, businessGroupId, role, isDemo: true }) as never;
    const status = (code: number, promise: Promise<unknown>) => assert.rejects(promise, (error: { status?: number; message?: string }) => { assert.equal(error.status, code, error.message); return true; });
    let requestKey = 0;
    const request = (who: never, patch: object = {}) => requestMotifPromotion(who, { entityId: E, decisionId: approval.id, productId: P1, profileId: PROFILE, target: { componentId: "saree", regionId: "body" }, attribute: "motif.family", value: ["bird"], rationale: "Same peacock drawing on the body", idempotencyKey: `journey-request-${++requestKey}`, ...patch });
    await status(403, request(actor(SALES, "sales")));
    await status(403, request(actor(DENIED, "manager")));
    await status(404, request(actor(OUTSIDER, "purchase", B2, G2)));
    await status(403, request(actor(BRANCH2, "purchase")));
    await status(400, request(actor(PURCHASER, "purchase"), { attribute: "colour.primary", value: ["red"] }));
    const promotion = await request(actor(PURCHASER, "purchase")) as any;
    let decisionKey = 0;
    const decidePromotion = (who: never, action: string, current = promotion) => decideMotifPromotion(who, { entityId: E, promotionId: current.id, expectedEventId: current.events.at(-1).id, action, rationale: `${action}: checked the crop and the Passport`, idempotencyKey: `journey-decision-${++decisionKey}` }) as Promise<any>;
    await status(403, decidePromotion(actor(PURCHASER, "purchase"), "approve"));
    await status(403, decidePromotion(actor(MANAGER, "manager"), "approve"));
    const applied = await decidePromotion(actor(ADMIN, "admin"), "approve");
    assert.deepEqual(applied.events.map((event: any) => event.state), ["requested", "approved", "applied"]);
    const profile = await one(q, "select revision, document from clothing_profiles where id=$1", [PROFILE]);
    assert.equal(profile.revision, 2);
    const { acceptedProjection, targetKey } = await import("../lib/smart-capture/validation");
    const accepted = acceptedProjection(profile.document).get(targetKey({ component_id: "saree", region_id: "body" }, "motif.family"))!;
    assert.deepEqual([accepted.value, accepted.basis, accepted.producer.kind, accepted.producer.actor_id], [["bird"], "staff_observed", "user", ADMIN]);
    const history = await readMotifPromotions(actor(ADMIN, "admin"), { entityId: "", productId: P1 }) as any;
    assert.equal(history.promotions[0].events.at(-1).state, "applied");
    console.log("PASS H: a branch purchaser with item-master editing requests, an independent admin approves, and one revision-checked Passport save applies the attribute; sales, denied, other-branch and other-business users are refused");

    // 5. Revocation after application: the value stays, the status needs review; nothing outside Vision changed except that Passport.
    await q("select public.revoke_motif_reference($1,$2,'manager',$3)", [B, MANAGER, reference.id]);
    const afterRevoke = await readMotifPromotions(actor(ADMIN, "admin"), { entityId: "", productId: P1 }) as any;
    const { promotionStatus } = await import("../lib/vision/motif-promotion");
    assert.equal(promotionStatus(afterRevoke.promotions[0]).status, "needs_review");
    assert.equal((await one(q, "select revision from clothing_profiles where id=$1", [PROFILE])).revision, 2);
    const end = await snapshot();
    const touched = OUTSIDE_VISION.filter(table => end[table] !== baseline[table]);
    assert.deepEqual(touched, ["clothing_profiles", "visual_pipeline_runs"], "outside Vision, only the approved Passport and the worker job queue changed");
    console.log("PASS 5: revoking the source after application marks the promotion needs_review without changing the Passport; of every non-Vision table, only clothing_profiles (the approved attribute) and visual_pipeline_runs (worker jobs) changed");

    // 6. Database roles cannot bypass the server: anon and authenticated (with a member's JWT) are refused every Vision call and table.
    for (const role of ["anon", "authenticated"]) {
      await q(`set role ${role}`);
      await q(`select set_config('request.jwt.claim.sub', $1, false)`, [role === "anon" ? "" : PURCHASER]);
      await assert.rejects(q("select public.load_reference_evidence($1,$2,$3)", [B, E, reference.id]), /permission denied/, `${role} cannot read reference evidence through the definer function`);
      await assert.rejects(q("select public.read_motif_identities($1,$2,'owner',$3)", [B, OWNER, E]), /permission denied/);
      await assert.rejects(q("select public.decide_motif_attribute_promotion($1,$2,$3,'owner',$4,'x','{}'::jsonb)", [B, G, OWNER, E]), /permission denied/);
      await assert.rejects(q("select public.list_motif_gallery($1,$2,'owner',$3)", [B, OWNER, E]), /permission denied/);
      await assert.rejects(q("select * from vision_attribute_promotions"), /permission denied/);
      await q("reset role");
    }
    console.log("PASS 6: anon and authenticated database roles cannot call any Vision function (including the definer evidence loader) or read any Vision table");

    // 7. Legacy garment jobs behave exactly as before Vision.
    const legacyBefore = await c.connect("threadflo_passport_test_legacy_104");
    await applyChain(legacyBefore, "105_");
    const legacyAfter = await c.connect("threadflo_passport_test_legacy_115");
    await applyChain(legacyAfter);
    const [was, now] = [await legacyGarmentRun(legacyBefore), await legacyGarmentRun(legacyAfter)];
    assert.deepEqual(now, was, "legacy garment enqueue, claim, publish and Passport save are unchanged by migrations 105-116");
    assert.equal(was.steps.imageReplay.ok, was.steps.image.ok);
    assert.match(was.steps.noSource.error, /Source required/);
    assert.match(was.steps.otherBusiness.error, /Source scope/);
    assert.deepEqual([was.steps.wrongToken.ok, was.steps.imagePublish.ok, was.steps.imageRepublish.ok, was.steps.capturePublish.ok, was.steps.stalePublish.ok], [false, true, true, true, false]);
    assert.equal(was.profile.revision, 2);
    console.log("PASS 7: legacy product-image and capture-run garment jobs (enqueue, replay, scope refusals, claim, publish, replay, wrong token, Passport save, stale source) give identical results before and after 105-116");

    // 8. The 20,000-source reporting limit refuses instead of returning a partial total.
    await q(`insert into sale_entries(id, business_group_id, company_entity_id, invoice_number, sale_date, total, status)
      select gen_random_uuid(), $1, $2, 'BULK-' || n, '2026-02-01', 1, 'confirmed' from generate_series(1, 20001) n`, [G, E]);
    await assert.rejects(q("select public.intelligence_report_source($1,$2,$3,'sales','2026-01-01','2026-03-31')", [B, G, E]), /report_scope_too_large/);
    console.log("PASS 8: a sales period with 20,002 source invoices is refused with report_scope_too_large; no partial total is returned");

    // 9. Gallery scale, measured on this machine (not a production throughput claim): bulk reviewed references, then snapshot and retrieval.
    const SCALE = 2000;
    await q(`insert into vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_verified,idempotency_key,created_by)
      select gen_random_uuid(), business_id, entity_id, owner_id, session_id, target_type, gen_random_uuid(), revision, gen_random_uuid(), generation, asset_version, 'bulk-' || n, geometry, 'crop-' || n,
       (select jsonb_agg(round((sin(n * 0.37 + i * 0.31) + 1.2)::numeric, 4)) from generate_series(0, 383) i), 'vec-' || n, model_id, model_version, preprocessing, recipe, dimension, source, false, 'bulk-' || n, created_by
      from vision_motif_references, generate_series(1, $2) n where id = $1`, [reference.id, SCALE]);
    await q(`insert into vision_motif_review_events(id, business_id, actor_id, reference_id, kind, decision)
      select gen_random_uuid(), business_id, $1, id, k, case k when 'usability' then 'usable' else 'include' end from vision_motif_references, unnest(array['usability','inclusion']) k where idempotency_key like 'bulk-%'`, [MANAGER]);
    const timed = async <T>(work: () => Promise<T>) => { const started = performance.now(); const value = await work(); return { value, ms: Math.round(performance.now() - started) }; };
    // 9b. 118 evaluates 116's review rule set-wise. Oracle: 116's original per-reference query must select exactly the snapshot members,
    // including a live reference whose two reviewers disagree (excluded by both).
    const dup = (await one(q, `insert into vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_verified,idempotency_key,created_by)
      select gen_random_uuid(),business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,'crop-dis','[1]'::jsonb||vector-0,'vec-dis',model_id,model_version,preprocessing,recipe,dimension,source,false,'disagree-1',created_by
      from vision_motif_references where id=$1 returning id`, [reference.id])).id;
    for (const [actor, decision] of [[MANAGER, "include"], [ADMIN, "reject_inclusion"], [ADMIN, "include"], [OWNER, "reject_inclusion"]]) await q("insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision) values (gen_random_uuid(),$1,$2,$3,'inclusion',$4)", [B, actor, dup, decision]);
    await q("insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision) values (gen_random_uuid(),$1,$2,$3,'usability','usable')", [B, MANAGER, dup]);
    const oracle = new Set((await q(`with latest as (select distinct on (reference_id, kind) reference_id, kind, decision from vision_motif_review_events where business_id=$1 order by reference_id, kind, created_at desc),
      actor_latest as (select distinct on (reference_id, kind, actor_id) reference_id, kind, decision from vision_motif_review_events where business_id=$1 and kind in ('inclusion','usability') order by reference_id, kind, actor_id, created_at desc),
      disagreement as (select reference_id from actor_latest group by reference_id, kind having count(distinct decision) > 1)
      select r.id::text from vision_motif_references r where r.business_id=$1 and r.entity_id=$2 and r.target_type is distinct from 'draft' and r.removed_at is null and r.source='dinov2-worker'
      and exists(select 1 from latest u where u.reference_id=r.id and u.kind='usability' and u.decision='usable') and exists(select 1 from latest i where i.reference_id=r.id and i.kind='inclusion' and i.decision='include')
      and not exists(select 1 from disagreement d where d.reference_id=r.id) and public.motif_identity_evidence_eligible($1,$2,r.id)`, [B, E])).map(row => row.id));
    const big = await timed(() => one(q, "select public.publish_motif_gallery_snapshot($1,$2,'manager',$3) as g", [B, MANAGER, E]).then(row => row.g));
    // Audit finding P1-4 (fixed by 116): these references have no live photograph or region, so a new snapshot leaves them out.
    const bulkIds = new Set((await q("select id::text from vision_motif_references where idempotency_key like 'bulk-%'")).map(row => row.id));
    assert.equal(bulkIds.size, SCALE);
    assert.equal(big.value.references.filter((item: { id: string }) => bulkIds.has(item.id)).length, 0, "a new snapshot admits no stale-source reference");
    assert.deepEqual(new Set(big.value.references.map((item: { id: string }) => item.id)), oracle, "118 selects exactly 116's members");
    assert.ok(!oracle.has(dup), "a reference whose reviewers disagree stays out");
    const bulk = (await one(q, "select id from vision_motif_references where idempotency_key = 'bulk-1'")).id;
    assert.equal((await one(q, "select public.motif_identity_evidence_eligible($1,$2,$3) as ok", [B, E, bulk])).ok, false);
    await assert.rejects(decide("propose", { referenceId: bulk, name: "Stale crop" }), /evidence_ineligible/, "a stale-source reference cannot start or join an identity");
    // A snapshot published while they were live keeps its recorded membership; retrieval re-checks each member and ranks none of them.
    const frozen = { ...big.value, id: "gallery-frozenstale0001", checksum: "frozen-stale-checksum", references: [...bulkIds].map(id => ({ id, revision: 1, vectorSha256: "vec", cropSha256: "crop" })) };
    await q("insert into vision_motif_gallery_snapshots(id,business_id,checksum,document,created_by) values ($1,$2,$3,$4,$5)", [frozen.id, B, frozen.checksum, frozen, MANAGER]);
    const search = await timed(() => one(q, "select public.retrieve_motif_snapshot($1,$2,'purchase',$3,$4,$5,$6) as r", [B, PURCHASER, E, frozen.id, S2.id, queryRegion.id]).then(row => row.r));
    assert.equal(search.value.status, "no_reliable_match", "retrieval ranks no member whose source changed after the snapshot");
    assert.deepEqual(search.value.candidates, []);
    const catalogueRead = await timed(() => q("select public.read_motif_identities($1,$2,'manager',$3)", [B, MANAGER, E]));
    const promotionRead = await timed(() => readMotifPromotions(actor(ADMIN, "admin"), { entityId: "", productId: P1 }));
    console.log(`PASS 9 stale-source references are left out of new snapshots, not ranked from an older snapshot, and refused by identities (P1-4 fixed). MEASURED (${SCALE} reviewed stale references, this machine): snapshot ${big.ms} ms, one retrieval re-checking all ${SCALE} members ${search.ms} ms, identity catalogue read ${catalogueRead.ms} ms, one product's promotion history ${promotionRead.ms} ms`);

    // 10. The real pinned DINOv2 ViT-S/14 worker on one synthetic crop, where the checkpoint is installed locally.
    const { existsSync } = await import("node:fs");
    const { embedPinnedRegion } = await import("../lib/visual-decomposition/pretrained");
    if (!existsSync(process.env.THREADFLO_VISION_PYTHON || ".venv-vision/bin/python")) console.log("NOT RUN 10: no .venv-vision Python here, so the pinned DINOv2 worker was not executed");
    else {
      const sharp = (await import("sharp")).default;
      const crop = await sharp({ create: { width: 224, height: 224, channels: 3, background: { r: 180, g: 40, b: 60 } } }).composite([{ input: Buffer.from('<svg width="224" height="224"><circle cx="112" cy="112" r="60" fill="gold"/></svg>') }]).png().toBuffer();
      const run = await timed(() => embedPinnedRegion(crop, { x: 0, y: 0, width: 224, height: 224 }));
      if (!run.value) console.log("NOT RUN 10: the pinned DINOv2 worker returned no feature (weights or Python unavailable); nothing was substituted");
      else {
        assert.deepEqual([run.value.vector.length, run.value.modelId, run.value.source, run.value.checkpointVerified], [384, "threadflo.dinov2-vits14-384", "dinov2-worker", true]);
        console.log(`PASS 10: the pinned DINOv2 ViT-S/14 worker produced a 384-dimension feature with a verified checkpoint (${run.value.device ?? "device unknown"}, ${run.ms} ms wall time including process start; not a latency benchmark)`);
      }
    }
  } finally {
    const { passportLocalDB } = await import("../lib/server/passport-database");
    if (process.env.THREADFLO_PASSPORT_TEST_DATABASE_URL) await passportLocalDB()?.end();
    await c.stop();
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
