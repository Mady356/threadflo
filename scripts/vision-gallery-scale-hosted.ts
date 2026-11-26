/**
 * Audit Phase F: motif gallery scale on the disposable hosted project with genuinely ELIGIBLE references.
 * Clones one real worker-backed reference (its stored photo, active session link and DINOv2 model metadata) into
 * N distinct saved motif regions + references with varied 384-d vectors and manager reviews, verifies every clone
 * passes motif_identity_evidence_eligible, then times snapshot and retrieval in the database and through the API.
 * Synthetic vectors: says nothing about recognition accuracy.
 *
 * node --env-file=.env.disposable.local --env-file=.env.p15-ui.local --import tsx scripts/vision-gallery-scale-hosted.ts <refId> <queryObservationId>
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";

const DISPOSABLE = "ddteqtrpqmsmfklgbrov", BASE = process.env.P15_BASE_URL || "http://localhost:3150", RUNS = 15;
if (!String(process.env.DATABASE_URL).includes(`postgres.${DISPOSABLE}`)) throw new Error("Refusing: not the disposable project");
const [refId, queryObs] = process.argv.slice(2);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = (sql: string, v: unknown[] = []) => db.query(sql, v).then(r => r.rows);
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]); };
const time = async (fn: () => Promise<unknown>) => { const t = performance.now(); await fn(); return performance.now() - t; };
async function series(fn: () => Promise<unknown>) { const cold = await time(fn); const warm: number[] = []; for (let i = 0; i < RUNS; i++) warm.push(await time(fn)); return { cold: Math.round(cold), p50: pct(warm, 0.5), p95: pct(warm, 0.95) }; }

async function main() {
  await db.connect();
  const [ref] = await q("select * from vision_motif_references where id=$1", [refId]);
  const [query] = await q("select o.id, o.session_id from vision_region_observations o where o.id=$1", [queryObs]);
  assert.ok(ref && query && (await q("select public.motif_identity_evidence_eligible($1,$2,$3) ok", [ref.business_id, ref.entity_id, ref.id]))[0].ok, "control reference is eligible");
  const [mgr] = await q(`select p.user_id from user_profiles p where p.business_id=$1 and p.role='manager' and p.full_name='P1-5 manager'`, [ref.business_id]);
  const B = ref.business_id, E = ref.entity_id, M = mgr.user_id;
  const token = (await createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } })
    .auth.signInWithPassword({ email: process.env.P15_MANAGER_EMAIL!, password: process.env.P15_MANAGER_PASSWORD! })).data.session!.access_token;
  const api = async (body: object) => { const r = await fetch(`${BASE}/api/vision/motif-gallery`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }); const text = await r.text(); assert.equal(r.status, 200, text.slice(0, 300)); return JSON.parse(text).saved; };

  const tag = `perf${Date.now().toString(36)}`;
  let made = 0;
  const grow = async (target: number) => {
    const n0 = made + 1, n1 = target;
    // Each clone: its own saved motif region on the control's stored photo (same session link and source hash), and a worker-shaped reference.
    await q(`insert into vision_region_observations(id,business_id,session_id,entity_id,target_type,target_id,line_id,asset_id,generation,asset_version,original_sha256,region_type,geometry,image_width,image_height,orientation,label,review_status,revision,idempotency_key,created_by,coordinate_space,annotation_source,attributes_accepted,motif_identity_accepted)
      select gen_random_uuid(), o.business_id, o.session_id, o.entity_id, o.target_type, o.target_id, o.line_id, o.asset_id, o.generation, o.asset_version, o.original_sha256, 'motif',
        jsonb_build_object('kind','rectangle','x',round((0.05 + (n % 40) * 0.015)::numeric,4),'y',round((0.05 + (n / 40 % 40) * 0.015)::numeric,4),'width',0.2,'height',0.2),
        o.image_width, o.image_height, o.orientation, null, 'saved', 1, $5 || '-obs-' || n, o.created_by, o.coordinate_space, 'human', false, false
      from vision_region_observations o, generate_series($2::int, $3::int) n where o.id=$1 and $4::uuid is not null`, [ref.observation_id, n0, n1, B, tag]);
    await q(`insert into vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,coordinate_space,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_sha256,checkpoint_verified,description,idempotency_key,created_by)
      select gen_random_uuid(), r.business_id, r.entity_id, r.owner_id, r.session_id, r.target_type, o.id, o.revision, r.asset_id, r.generation, r.asset_version, r.original_sha256, o.geometry, r.coordinate_space,
        $5 || '-crop-' || n, (select jsonb_agg(round((sin(n * 0.37 + i * 0.31) + 1.2)::numeric, 4)) from generate_series(0, 383) i), $5 || '-vec-' || n,
        r.model_id, r.model_version, r.preprocessing, r.recipe, r.dimension, r.source, r.checkpoint_sha256, r.checkpoint_verified, 'perf ' || n, $5 || '-ref-' || n, r.created_by
      from vision_motif_references r, generate_series($2::int, $3::int) n join vision_region_observations o on o.idempotency_key = $5 || '-obs-' || n and o.business_id = $4
      where r.id=$1`, [ref.id, n0, n1, B, tag]);
    await q(`insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision)
      select gen_random_uuid(), r.business_id, $2, r.id, k, case k when 'usability' then 'usable' else 'include' end
      from vision_motif_references r, unnest(array['usability','inclusion']) k where r.business_id=$1 and r.idempotency_key like $3 and not exists(select 1 from vision_motif_review_events e where e.reference_id=r.id)`, [B, M, `${tag}-ref-%`]);
    made = target;
    const [{ eligible }] = await q(`select count(*) filter (where public.motif_identity_evidence_eligible(business_id, entity_id, id))::int eligible from vision_motif_references where business_id=$1 and idempotency_key like $2`, [B, `${tag}-ref-%`]);
    assert.equal(eligible, made, `all ${made} clones are eligible`);
  };

  const results: Record<string, unknown>[] = [];
  const measure = async (label: string, workload: string) => {
    let snapshotId = "";
    const dbSnap = await series(async () => { snapshotId = (await q("select public.publish_motif_gallery_snapshot($1,$2,'manager',$3) g", [B, M, E]))[0].g.id; });
    const dbRet = await series(() => q("select public.retrieve_motif_snapshot($1,$2,'manager',$3,$4,$5,$6) r", [B, M, E, snapshotId, query.session_id, query.id]));
    const apiSnap = await series(() => api({ action: "snapshot", entityId: E }));
    const apiRet = await series(() => api({ action: "retrieve", entityId: E, snapshotId, sessionId: query.session_id, observationId: query.id }));
    const snap = (await q("select jsonb_array_length(document->'references') n from vision_motif_gallery_snapshots where id=$1", [snapshotId]))[0].n;
    const ranked = (await q("select public.retrieve_motif_snapshot($1,$2,'manager',$3,$4,$5,$6) r", [B, M, E, snapshotId, query.session_id, query.id]))[0].r;
    const row = { label, workload, members: snap, candidates: ranked.candidates.length, status: ranked.status, dbSnapshotMs: dbSnap, dbRetrieveMs: dbRet, apiSnapshotMs: apiSnap, apiRetrieveMs: apiRet };
    results.push(row); console.log(JSON.stringify(row));
    return snapshotId;
  };

  for (const n of [10, 200, 2000]) { await grow(n); await measure(`eligible-${n}`, "eligible references (all pass live eligibility)"); }
  const plan = (await q(`explain (analyze, buffers, format text) select count(*) from vision_motif_references r where r.business_id=$1 and r.entity_id=$2 and public.motif_identity_evidence_eligible(r.business_id, r.entity_id, r.id)`, [B, E])).map(r => r["QUERY PLAN"]).join("\n");
  // Stale-rejection workload: the 2000-member snapshot after every clone's photo link changes (revocation), retrieval re-checks each member.
  const big = (await q("select id from vision_motif_gallery_snapshots where business_id=$1 and jsonb_array_length(document->'references') >= 2000 order by created_at desc limit 1", [B]))[0].id;
  await q(`update vision_motif_references set removed_at = now() where business_id=$1 and idempotency_key like $2`, [B, `${tag}-ref-%`]);
  const staleDb = await series(() => q("select public.retrieve_motif_snapshot($1,$2,'manager',$3,$4,$5,$6) r", [B, M, E, big, query.session_id, query.id]));
  const staleApi = await series(() => api({ action: "retrieve", entityId: E, snapshotId: big, sessionId: query.session_id, observationId: query.id }));
  const staleSnap = await series(() => q("select public.publish_motif_gallery_snapshot($1,$2,'manager',$3) g", [B, M, E]));
  results.push({ label: "stale-2000", workload: "same 2000 references revoked; old 2000-member snapshot re-checked", dbRetrieveMs: staleDb, apiRetrieveMs: staleApi, dbSnapshotMs: staleSnap });
  console.log(JSON.stringify(results.at(-1)));
  const indexes = (await q(`select indexdef from pg_indexes where tablename in ('vision_motif_references','vision_motif_review_events','vision_region_observations','vision_capture_session_assets') order by 1`)).map(r => r.indexdef);
  writeFileSync("docs/vision/p1-5-gallery-scale.json", JSON.stringify({ project: DISPOSABLE, at: new Date().toISOString(), runsPerSeries: RUNS, note: "Synthetic vectors; timings from a laptop in India to a Supabase project in us-west-2 (pooler) and a local next dev server; not a production SLA.", results, eligibilityPlan2000: plan, indexes }, null, 2) + "\n");
  await db.end();
}
main().catch(error => { console.error(`FAIL ${error.message}`); process.exit(1); });
