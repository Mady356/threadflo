import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { PGlite } from "@electric-sql/pglite";
import basic from "../../lib/smart-capture/contracts/examples/basic.no-photos.json";
import type { ClothingProfile } from "../../lib/smart-capture/generated/clothing-profile";
import {
  CAP_TAXONOMY,
  taxonomyProblems,
  CAP_V1,
} from "../../lib/vision/category/taxonomy";
import {
  classificationQuestions,
  classificationKey,
  interpretClassification,
  CLASSIFICATION_MODEL,
} from "../../lib/vision/category/classification";
import {
  requestClassification,
  MAX_REQUEST_RESERVATION_USD,
} from "../../lib/vision/category/classification-provider";
import { FileClassificationStore } from "../../lib/vision/category/classification-store";
import { appendClassification } from "../../lib/vision/category/classification-profile";
import { hashImage } from "../../lib/visual-decomposition/feature-cache";
import { validateProfile } from "../../lib/smart-capture/validation";
import { applyPassportReview } from "../../lib/server/passport-review";
import { resolveProductKnowledge } from "../../lib/passport/resolved";
import { visualAttributeIntelligence } from "../../lib/intelligence/visual-attributes";

export function capProfile() {
  const p = structuredClone(basic) as unknown as ClothingProfile;
  p.catalogue_kind = "cap";
  p.components = [
    {
      component_id: "cap",
      category: "cap",
      role: "primary",
      label: "Cap",
      region_slots: [],
    },
  ];
  p.assets = [
    {
      asset_id: "photo-a",
      kind: "image",
      origin: "store_upload",
      roles: ["front"],
      component_ids: ["cap"],
      asset_version: "1",
    },
  ];
  return validateProfile(p);
}

async function main() {
  let count = 0;
  const pass = (s: string) => {
    count++;
    console.log("PASS " + s);
  };
  assert.deepEqual(taxonomyProblems(CAP_TAXONOMY), []);
  assert.equal(CAP_TAXONOMY.attributes.length, 58);
  pass("taxonomy defines independent dimensions and source/ownership rules");
  const questions = classificationQuestions(),
    answers = Object.fromEntries(
      questions.map((q) => [
        q.id,
        {
          type: "choice",
          choice: q.option
            ? "yes"
            : q.attribute.startsWith("photo.view.")
              ? "front"
              : Object.keys(q.question.criteria)[0],
          confidence: 0.91,
        },
      ]),
    );
  const front = [
    {
      view: "front",
      sha256: "a".repeat(64),
      usable: true,
      viewVerified: false,
    },
  ];
  const interpreted = interpretClassification(questions, answers, front);
  assert.equal(
    interpreted.find((a) => a.key === "cap.closure")?.status,
    "abstained",
  );
  assert.equal(
    interpreted.find((a) => a.key === "cap.panel_count")?.status,
    "abstained",
  );
  assert.equal(
    interpreted.find((a) => a.key === "cap.crown.structure")?.status,
    "proposed",
  );
  pass(
    "front-only claims about hidden closure and complete panel count are guarded",
  );
  const rear = [{ ...front[0], view: "rear" }],
    combined = interpretClassification(questions, answers, [...front, ...rear]);
  assert.deepEqual(combined.find((a) => a.key === "cap.closure")?.value, [
    "plastic_snap",
    "fabric_strap",
    "metal_buckle",
    "hook_and_loop",
    "closed_no_adjuster",
  ]);
  pass(
    "compatible closure characteristics use independent questions and survive complementary views",
  );
  assert.equal(
    interpretClassification(questions, {}, front, true).every(
      (a) => a.status === "api_error",
    ),
    true,
  );
  pass("technical failures are distinct from visual abstention");
  const keyInput = {
    businessId: "b",
    entityId: "e",
    profileId: "p",
    orderedImageHashes: ["a", "b"],
    preparedImageHashes: ["x", "y"],
    questions,
  };
  assert.notEqual(
    classificationKey(keyInput),
    classificationKey({ ...keyInput, businessId: "other" }),
  );
  assert.notEqual(
    classificationKey(keyInput),
    classificationKey({ ...keyInput, orderedImageHashes: ["b", "a"] }),
  );
  assert.notEqual(
    classificationKey(keyInput),
    classificationKey({
      ...keyInput,
      taxonomy: { ...CAP_TAXONOMY, version: "2.0.0" },
    }),
  );
  pass("cache separates merchant, ordered bytes and taxonomy version");
  const p = capProfile(),
    source = [
      { assetId: "photo-a", sha256: "a".repeat(64), viewVerified: false },
    ];
  const enriched = appendClassification(p, {
    runId: "run-a",
    model: CLASSIFICATION_MODEL,
    at: "2026-12-11T10:00:00Z",
    images: source,
    attributes: interpreted,
    receipts: [],
  });
  assert.deepEqual(enriched.subject, p.subject);
  assert.deepEqual(enriched.assets, p.assets);
  assert.equal(enriched.review_events.length, 0);
  assert(enriched.observations.length > 0);
  assert.strictEqual(
    appendClassification(enriched, {
      runId: "run-a",
      model: CLASSIFICATION_MODEL,
      at: "2026-12-11T10:00:00Z",
      images: source,
      attributes: interpreted,
      receipts: [],
    }),
    enriched,
  );
  pass(
    "classification appends to existing profile without identity mutation or automatic acceptance; import is idempotent",
  );
  const observation = enriched.observations.find(
    (o) => o.attribute_key === "cap.crown.structure",
  )!;
  const reviewed = applyPassportReview(
    enriched,
    {
      operationId: "11111111-1111-4111-8111-111111111111",
      revision: enriched.revision,
      edits: [
        {
          action: "accept",
          attribute: "cap.crown.structure",
          target: observation.target,
          observationId: observation.observation_id,
        },
      ],
    },
    "staff",
    "2026-12-11T11:00:00Z",
  ).document;
  const corrected = applyPassportReview(
    reviewed,
    {
      operationId: "22222222-2222-4222-8222-222222222222",
      revision: reviewed.revision,
      edits: [
        {
          action: "set",
          attribute: "cap.crown.structure",
          target: observation.target,
          value: "unstructured",
          note: "Inspected crown.",
          basis: "staff_observed",
        },
      ],
    },
    "staff",
    "2026-12-11T12:00:00Z",
  ).document;
  const later = appendClassification(corrected, {
    runId: "run-b",
    model: CLASSIFICATION_MODEL,
    at: "2026-12-11T13:00:00Z",
    images: source,
    attributes: interpreted,
    receipts: [],
  });
  const field = resolveProductKnowledge(later).fields.find(
    (f) => f.attribute === "cap.crown.structure",
  )!;
  assert.equal(field.selected?.value, "unstructured");
  assert(field.conflicts.length);
  assert(
    later.observations.some(
      (o) => o.observation_id === observation.observation_id,
    ),
  );
  pass(
    "ordinary Passport correction persists, original model evidence remains, late model cannot replace confirmed value",
  );
  const historical = visualAttributeIntelligence(later, "2026-12-11T11:30:00Z");
  assert.equal(
    historical.observations.find((o) => o.id === observation.observation_id)
      ?.reviewStatus,
    "human_confirmed",
  );
  assert.equal(
    historical.observations.some((o) => o.recordedAt > "2026-12-11T11:30:00Z"),
    false,
  );
  pass(
    "shared agent projection replays complete observation and review history at a cutoff",
  );
  assert.deepEqual(
    visualAttributeIntelligence(later, "2026-12-11T03:30:00-08:00"),
    historical.asOf
      ? { ...historical, asOf: "2026-12-11T03:30:00-08:00" }
      : historical,
  );
  pass("historical cutoff handles equivalent timezone offsets");
  const design = structuredClone(enriched);
  design.subject = { ...design.subject, scope: "design", variant_id: null };
  assert.throws(
    () =>
      applyPassportReview(
        design,
        {
          operationId: "33333333-3333-4333-8333-333333333333",
          revision: design.revision,
          edits: [
            {
              action: "set",
              attribute: "cap.size.label",
              target: observation.target,
              value: "M",
              basis: "staff_observed",
            },
          ],
        },
        "staff",
        "2026-12-11T14:00:00Z",
      ),
    /variant/i,
  );
  pass(
    "variant-owned commercial values cannot be recorded against a design-only identity",
  );
  assert.throws(
    () =>
      appendClassification(p, {
        runId: "stale-source",
        model: CLASSIFICATION_MODEL,
        at: "2026-12-11T14:00:00Z",
        images: [{ ...source[0], assetId: "retired-photo" }],
        attributes: interpreted,
        receipts: [],
      }),
    /sources_changed/,
  );
  pass("incremental import refuses retired photographic sources");
  assert.throws(
    () =>
      appendClassification(p, {
        runId: "bad",
        model: CLASSIFICATION_MODEL,
        at: "2026-12-11T13:00:00Z",
        images: source,
        attributes: [
          {
            key: "cap.material.name",
            value: "cotton",
            status: "proposed",
            confidence: 1,
            reason: null,
            ownership: "product",
            knowledgeKind: "supplied",
            rawChoices: [],
          },
        ],
        receipts: [],
      }),
    /commercial/,
  );
  pass(
    "model cannot manufacture authoritative material composition, brand, size or other supplied facts",
  );
  const temp = await mkdtemp(join(tmpdir(), "threadflo-classification-unit-"));
  try {
    const image = await sharp({
        create: { width: 90, height: 150, channels: 3, background: "red" },
      })
        .png()
        .toBuffer(),
      store = new FileClassificationStore(temp);
    let calls = 0;
    const input = {
      businessId: "b",
      entityId: "e",
      profileId: "p",
      images: [
        {
          assetId: "not-sent",
          original: image,
          sha256: hashImage(image),
          authorizedForExternalProcessing: true,
        },
      ],
      questions: questions.slice(0, 8),
      store,
      key: "unit-test-only",
      remainingUsd: 1,
    };
    const send: typeof fetch = async (_url, init) => {
      calls++;
      const body = JSON.parse(init!.body as string);
      assert.equal(JSON.stringify(body).includes("not-sent"), false);
      assert.equal(Object.keys(body.questions).length, 8);
      const asset = Object.values(body.assets)[0] as any;
      const m = await sharp(
        Buffer.from(asset.data_base64, "base64"),
      ).metadata();
      assert(m.width! >= 280 && m.height! >= 280);
      return new Response(
        JSON.stringify({
          model: CLASSIFICATION_MODEL,
          answers: Object.fromEntries(
            input.questions.map((q) => [q.id, answers[q.id]]),
          ),
          usage: { input_tokens: 1000, output_tokens: 80 },
        }),
        { status: 200, headers: { "x-request-id": "synthetic-adapter-check" } },
      );
    };
    const first = await requestClassification({ ...input, send });
    const second = await requestClassification({ ...input, send });
    assert.equal(calls, 1);
    assert.equal(first.key, second.key);
    pass(
      "adapter pads small images, blinds IDs, preserves frozen questions and caches without a second call (mock transport only)",
    );
    await assert.rejects(
      requestClassification({
        ...input,
        profileId: "p2",
        remainingUsd: MAX_REQUEST_RESERVATION_USD / 2,
        send,
      }),
      /budget/,
    );
    assert.equal(calls, 1);
    pass("full maximum request charge must fit before dispatch");
    const uncertain = await requestClassification({
      ...input,
      profileId: "p3",
      send: async () => {
        calls++;
        throw Error("timeout");
      },
    });
    assert.equal(uncertain.status, "unknown_dispatch");
    await requestClassification({ ...input, profileId: "p3", send });
    assert.equal(calls, 2);
    pass(
      "ambiguous dispatch remains a reconciliation hold and never auto-retries",
    );
    await assert.rejects(
      requestClassification({
        ...input,
        images: [
          { ...input.images[0], authorizedForExternalProcessing: false },
        ],
        send,
      }),
      /not_authorized/,
    );
    pass("unapproved photo is refused before transmission");
    await assert.rejects(
      requestClassification({
        ...input,
        images: [{ ...input.images[0], sha256: "0".repeat(64) }],
        send,
      }),
      /sources_changed/,
    );
    assert.equal(calls, 2);
    pass("changed ordered bytes are refused before transmission");
    const wrongModel = await requestClassification({
      ...input,
      profileId: "wrong-model",
      send: async () =>
        new Response(
          JSON.stringify({
            model: "different-model",
            answers: first.answers,
            usage: { input_tokens: 1000, output_tokens: 80 },
          }),
          { status: 200 },
        ),
    });
    assert.equal(wrongModel.status, "http_error");
    assert.equal(wrongModel.error, "provider_answer_contract");
    pass("unexpected model response is retained as a technical failure");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  const db = new PGlite();
  try {
    await db.exec(
      "create role anon; create role authenticated; create role service_role; create table clothing_profiles(id uuid primary key,business_id uuid,entity_id uuid);",
    );
    await db.exec(
      await readFile(
        "docs/vision/classification/sql/001_execution_cache.draft.sql",
        "utf8",
      ),
    );
    const id = "33333333-3333-4333-8333-333333333333",
      business = "44444444-4444-4444-8444-444444444444",
      entity = "55555555-5555-4555-8555-555555555555";
    await db.query("insert into clothing_profiles values($1,$2,$3)", [
      id,
      business,
      entity,
    ]);
    const key = "a".repeat(64),
      receipt = {
        key,
        status: "intent",
        request: { images: ["public-image-hash"] },
      };
    const insert =
      "insert into visual_classification_requests values($1,$2,$3,$4,$5,now()) on conflict do nothing returning request_key";
    assert.equal(
      (await db.query(insert, [business, entity, id, key, receipt])).rows
        .length,
      1,
    );
    assert.equal(
      (await db.query(insert, [business, entity, id, key, receipt])).rows
        .length,
      0,
    );
    await assert.rejects(
      db.query(insert, [
        entity,
        business,
        id,
        "b".repeat(64),
        { ...receipt, key: "b".repeat(64) },
      ]),
      /scope_mismatch/,
    );
    await db.query("update visual_classification_requests set receipt=$1", [
      { ...receipt, status: "completed", raw: "original provider response" },
    ]);
    await assert.rejects(
      db.query("update visual_classification_requests set receipt=$1", [
        { ...receipt, status: "intent" },
      ]),
      /immutable/,
    );
    await db.exec(
      "alter table clothing_profiles add column revision integer default 1;alter table clothing_profiles add column document jsonb;alter table clothing_profiles add column updated_at timestamptz default now();",
    );
    const migration = await readFile(
      "supabase/migrations/030_smart_capture_v2.sql",
      "utf8",
    );
    const save = migration.match(
      /create or replace function public.save_clothing_profile[\s\S]*?\$\$;/,
    )?.[0];
    assert(save);
    await db.exec(save);
    await db.query("update clothing_profiles set document=$1 where id=$2", [
      p,
      id,
    ]);
    assert.equal(
      (
        await db.query<{ ok: boolean }>(
          "select save_clothing_profile($1,$2,$3,$4) as ok",
          [business, id, p.revision, enriched],
        )
      ).rows[0].ok,
      true,
    );
    const reopened = (
      await db.query<{ document: unknown }>(
        "select document from clothing_profiles where id=$1",
        [id],
      )
    ).rows[0].document;
    assert.deepEqual(validateProfile(reopened), enriched);
    assert.equal(
      (
        await db.query<{ ok: boolean }>(
          "select save_clothing_profile($1,$2,$3,$4) as ok",
          [business, id, p.revision, enriched],
        )
      ).rows[0].ok,
      false,
    );
    pass(
      "existing canonical profile SQL publishes and reopens cap provenance without a parallel attribute table; stale CAS refused",
    );
    await db.exec("set role authenticated");
    await assert.rejects(
      db.query("select * from visual_classification_requests"),
      /permission/,
    );
    pass(
      "actual SQL execution cache enforces scope, unique reservation, terminal immutability and no client access",
    );
  } finally {
    await db.close();
  }
  console.log(
    "PASS " +
      count +
      " classification checks. Mock transports above are engineering tests, not benchmark results.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
