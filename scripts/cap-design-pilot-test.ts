import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import {
  CAP_MODEL,
  CAP_PROTOCOL,
  decideCaps,
  reviewCap,
} from "../lib/vision/caps/decision";
import { compareCaps, providerImage, unanswered } from "../lib/vision/caps/jev";
import {
  validateProfile,
  acceptedProjection,
} from "../lib/smart-capture/validation";
import type {
  ClothingProfile,
  CapCandidate,
  CapDesignMatch,
} from "../lib/smart-capture/generated/clothing-profile";
import { compactPassportProfile } from "../lib/passport/compact";

const id = randomUUID,
  at = new Date().toISOString(),
  assetId = id(),
  runId = id(),
  actor = id();
const row = (title: string, answer: CapCandidate["answer"]): CapCandidate => ({
  ...unanswered,
  product_id: id(),
  asset_id: id(),
  reference_sha256: "b".repeat(64),
  title,
  similarity: 0.7,
  answer,
  model: CAP_MODEL,
});
const candidates: CapDesignMatch["candidates"] = [
  row("Niksun", "different_design"),
  row("JET TV", "different_design"),
  row("Memphis", "same_design"),
];
const match: CapDesignMatch = {
  run_id: runId,
  asset_id: assetId,
  source_sha256: "a".repeat(64),
  gallery_version: "c".repeat(64),
  protocol: CAP_PROTOCOL,
  created_at: at,
  candidates,
  ...decideCaps(candidates),
};
assert.equal(match.suggested_product_id, candidates[2].product_id);
assert.deepEqual(decideCaps(candidates.slice(0, 2)), {
  outcome: "manual_review",
  suggested_product_id: null,
});
assert.equal(
  decideCaps([row("missing", "provider_error"), ...candidates]).outcome,
  "processing_error",
);
assert.equal(
  decideCaps([row("unclear", "insufficient_visible_evidence")]).outcome,
  "manual_review",
);
assert.equal(decideCaps([]).outcome, "processing_error");
assert.equal(
  decideCaps([row("unassessed", "unassessed")]).outcome,
  "processing_error",
);
const base: ClothingProfile = {
  schema_version: "1.0.0",
  vocabulary_version: "1.0.0",
  profile_id: id(),
  revision: 1,
  subject: {
    scope: "design",
    organisation_id: id(),
    item_id: id(),
    variant_id: null,
    lot_id: null,
    piece_id: null,
  },
  catalogue_kind: "unknown",
  components: [
    {
      component_id: "main",
      role: "primary",
      label: "Cap",
      category: "unknown",
      region_slots: [],
    },
  ],
  assets: [
    {
      asset_id: assetId,
      asset_version: "1",
      origin: "store_upload",
      kind: "image",
      roles: ["overview"],
      component_ids: ["main"],
    },
  ],
  observations: [],
  evidence: [],
  review_events: [],
  analysis_runs: [],
};
validateProfile(base);
const profile = validateProfile({ ...base, cap_design_matches: [match] });
const edit = {
  runId,
  assetId,
  operationId: id(),
  productId: candidates[1].product_id,
  revision: 1,
};
const reviewed = validateProfile(reviewCap(profile, edit, actor, at));
assert.equal(
  reviewed.cap_design_matches![0].suggested_product_id,
  candidates[2].product_id,
);
assert.equal(
  reviewed.cap_design_reviews![0].product_id,
  candidates[1].product_id,
);
assert.equal(acceptedProjection(reviewed).size, 0);
assert.deepEqual(
  compactPassportProfile(reviewed).cap_design_reviews,
  reviewed.cap_design_reviews,
);
assert.equal(reviewCap(reviewed, edit, actor, at), reviewed);
assert.throws(() =>
  reviewCap(reviewed, { ...edit, productId: null }, actor, at),
);
assert.throws(() =>
  reviewCap(reviewed, { ...edit, operationId: id() }, actor, at),
);
assert.throws(() => reviewCap(profile, { ...edit, assetId: id() }, actor, at));
assert.throws(() =>
  reviewCap(profile, { ...edit, productId: id() }, actor, at),
);
assert.throws(() =>
  reviewCap(
    { ...profile, photo_selection: { main_id: null, active_ids: [] } },
    edit,
    actor,
    at,
  ),
);
const rejected = reviewCap(
  reviewed,
  { ...edit, revision: 2, operationId: id(), productId: null },
  actor,
  at,
);
assert.equal(rejected.cap_design_reviews?.length, 2);
assert.equal(rejected.cap_design_reviews?.at(-1)?.product_id, null);

async function checkDatabaseRoundTrip() {
  const db = new PGlite(),
    business = id(),
    untouched = id(),
    capture = id(),
    token = id();
  const migration = async (name: string) =>
    readFile("supabase/migrations/" + name, "utf8");
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table businesses(id uuid primary key);
      create table visual_product_images(id uuid primary key,business_id uuid);
      create table clothing_profiles(id uuid primary key,business_id uuid,revision integer,document jsonb,updated_at timestamptz);
      create table capture_runs(id uuid primary key,business_id uuid,mode text,profile_id uuid,asset_ids uuid[],status text,stage text,result jsonb,error text,attempts integer,started_at timestamptz,completed_at timestamptz);
      create table visual_pipeline_runs(id uuid primary key,business_id uuid,image_id uuid not null,pipeline_version text,status text,stages jsonb,error text,started_at timestamptz,completed_at timestamptz,created_at timestamptz default now());`);
    const sql = await migration("030_smart_capture_v2.sql");
    await db.exec(
      sql.slice(
        sql.indexOf("create or replace function public.save_clothing_profile"),
        sql.indexOf("-- Serialise tenant claims"),
      ),
    );
    await db.exec(await migration("031_garment_worker_leases.sql"));
    await db.query(
      "insert into clothing_profiles values ($1,$2,1,$3,now()),($4,$2,1,$5,now())",
      [
        base.profile_id,
        business,
        JSON.stringify(base),
        untouched,
        JSON.stringify({ ...base, profile_id: untouched }),
      ],
    );
    await db.query(
      "insert into capture_runs(id,business_id,mode,profile_id) values ($1,$2,'product',$3)",
      [capture, business, base.profile_id],
    );
    await db.query(
      `insert into visual_pipeline_runs(id,business_id,capture_run_id,lease_protocol,job_input,job_key,
      status,claim_token,lease_until) values ($1,$2,$3,1,$4,'cap','processing',$5,now()+interval '1 minute')`,
      [
        runId,
        business,
        capture,
        JSON.stringify({
          kind: "capture",
          profileAssets: base.assets,
          components: base.components,
          category: base.catalogue_kind,
        }),
        token,
      ],
    );
    const publication = async (claim: string) =>
      db.query<{ ok: boolean }>(
        "select publish_garment_job($1,$2,'cap','save','needs_review','[]',$3,null,1,$4) as ok",
        [
          runId,
          claim,
          JSON.stringify({ capMatch: match }),
          JSON.stringify({ ...profile, revision: 2 }),
        ],
      );
    assert.equal((await publication(id())).rows[0].ok, false);
    assert.equal((await publication(token)).rows[0].ok, true);
    assert.equal((await publication(token)).rows[0].ok, true);
    const read = async (key: string) =>
      (
        await db.query<{ document: ClothingProfile }>(
          "select document from clothing_profiles where id=$1",
          [key],
        )
      ).rows[0].document;
    const stored = validateProfile(await read(base.profile_id));
    assert.deepEqual(stored.cap_design_matches, [match]);
    assert.equal(stored.cap_design_reviews, undefined);
    const corrected = reviewCap(
      stored,
      { ...edit, revision: stored.revision },
      actor,
      at,
    );
    const save = (revision: number) =>
      db.query<{ ok: boolean }>(
        "select save_clothing_profile($1,$2,$3,$4) as ok",
        [business, base.profile_id, revision, JSON.stringify(corrected)],
      );
    assert.equal((await save(2)).rows[0].ok, true);
    assert.equal((await save(2)).rows[0].ok, false);
    const reopened = compactPassportProfile(
      validateProfile(await read(base.profile_id)),
    );
    assert.deepEqual(reopened.cap_design_matches, [match]);
    assert.equal(reopened.cap_design_reviews?.[0].product_id, edit.productId);
    assert.equal((await read(untouched)).cap_design_matches, undefined);
    console.log(
      "Passed local PostgreSQL publication and reopen, stale lease, duplicate publication, conflicting edit and profile isolation.",
    );
  } finally {
    await db.close();
  }
}

async function main() {
  await checkDatabaseRoundTrip();
  const img = await sharp({
    create: { width: 2048, height: 100, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const prepared = await providerImage(img),
    info = await sharp(prepared).metadata();
  assert.equal(info.width, 1568);
  assert.equal(info.height, 280);
  assert.equal(info.format, "jpeg");
  let submissions = 0;
  const fake =
    (
      status: number,
      answer: string,
      confidence: number,
      model = CAP_MODEL,
    ): typeof fetch =>
    async (_url, init) => {
      submissions++;
      const body = JSON.parse(String(init?.body));
      assert.equal(Object.keys(body.questions).length, 1);
      assert.equal(Object.keys(body.assets).length, 2);
      assert.equal(body.model, CAP_MODEL);
      assert.deepEqual(Object.keys(body.questions.design.criteria), [
        "same_design",
        "different_design",
        "insufficient_visible_evidence",
      ]);
      assert.equal(
        body.assets[body.state.query].data_base64,
        prepared.toString("base64"),
      );
      return Response.json(
        {
          model,
          answers: { design: { type: "choice", choice: answer, confidence } },
          usage: { input_tokens: 300, output_tokens: 12 },
        },
        { status },
      );
    };
  const compare = (send: typeof fetch) =>
    compareCaps(
      prepared,
      prepared,
      "local-test",
      new AbortController().signal,
      send,
    );
  const valid = await compare(fake(200, "different_design", 0.43));
  assert.equal(valid.answer, "different_design");
  assert.equal(valid.confidence, 0.43);
  assert.equal(valid.input_tokens, 300);
  assert.equal(
    (await compare(fake(200, "same_design", 0.98))).answer,
    "same_design",
  );
  assert.equal(
    (await compare(fake(200, "insufficient_visible_evidence", 0.7))).answer,
    "insufficient_visible_evidence",
  );
  assert.equal(
    (await compare(fake(400, "different_design", 0.7))).answer,
    "provider_error",
  );
  assert.equal(
    (await compare(fake(200, "unknown", 0.7))).answer,
    "provider_error",
  );
  assert.equal(
    (await compare(fake(200, "same_design", 0.99, "other-model"))).answer,
    "provider_error",
  );
  assert.equal(submissions, 6);
  console.log(
    "Passed shortlist outcomes, review binding and replay, profile validation, passport persistence projection, image sizing and six simulated provider calls.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
