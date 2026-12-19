import assert from "node:assert/strict";
import basic from "../../lib/smart-capture/contracts/examples/basic.no-photos.json";
import type { ClothingProfile } from "../../lib/smart-capture/generated/clothing-profile";
import { validateProfile } from "../../lib/smart-capture/validation";
import {
  CAP_TAXONOMY,
  CAP_TAXONOMY_11,
  taxonomyProblems,
} from "../../lib/vision/category/taxonomy";
import { protocols } from "../../lib/vision/category";
import {
  classificationQuestions11,
  interpretClassification11,
} from "../../lib/vision/category/classification-v11";
import { appendClassification } from "../../lib/vision/category/classification-profile";
import { appendLocalizedDecorations } from "../../lib/vision/category/classification-regions";
import { usefulCapField } from "../../lib/passport/cap-summary";
import {
  grantMatches,
  classificationDispatchAuthorized,
} from "../../lib/vision/category/processing-authorization";
import {
  qualifiedVisualFacts,
  analyzeVisualCommerce,
} from "../../lib/intelligence/visual-analysis";
import { BudgetClassificationStore } from "../../lib/vision/category/classification-budget-store";
import { requestClassification } from "../../lib/vision/category/classification-provider";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createHash } from "node:crypto";
function profile() {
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
      asset_id: "photo",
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
  let n = 0;
  const pass = (s: string) => {
    n++;
    console.log("PASS " + s);
  };
  assert.equal(CAP_TAXONOMY.attributes.length, 58);
  assert.equal(CAP_TAXONOMY_11.attributes.length, 58);
  assert.deepEqual(taxonomyProblems(CAP_TAXONOMY_11), []);
  assert.equal(protocols.get("cap-v1")?.version, "1.0.0");
  assert.equal(protocols.get("cap-v1.1", "1.1.0")?.attributes.length, 58);
  pass("taxonomy versions coexist without changing the old protocol default");
  const qs = classificationQuestions11();
  assert.equal(new Set(qs.map((q) => q.attribute)).size, 38);
  assert(
    !qs.some(
      (q) =>
        CAP_TAXONOMY_11.attributes.find((a) => a.id === q.attribute)
          ?.knowledge_kind === "supplied",
    ),
  );
  const answers = Object.fromEntries(
    qs.map((q) => [
      q.id,
      {
        type: "choice",
        choice:
          q.option === "__visibility"
            ? "hidden"
            : q.option
              ? "yes"
              : Object.keys(q.question.criteria)[0],
        confidence: 0.9,
      },
    ]),
  );
  assert(
    interpretClassification11(qs, answers).every(
      (a) => a.status === "abstained" && a.value === null,
    ),
  );
  pass(
    "hidden features override a raw value; supplied commercial fields never sent",
  );
  const colour = qs.filter((q) => q.attribute === "cap.colour.primary");
  for (const q of colour)
    answers[q.id].choice = q.option === "__visibility" ? "visible" : "navy";
  let p = appendClassification(profile(), {
    runId: "test-v11",
    model: "jev-1.14.0",
    at: "2026-12-12T09:00:00Z",
    taxonomy: CAP_TAXONOMY_11,
    questionVersion: "v11",
    images: [
      {
        assetId: "photo",
        sha256: "a".repeat(64),
        viewVerified: false,
        bbox: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
        derivedSha256: "b".repeat(64),
        recipe: "test-crop",
      },
    ],
    attributes: interpretClassification11(qs, answers),
    receipts: [],
  });
  assert.equal(p.review_events.length, 0);
  assert.equal(
    p.observations.find((o) => o.attribute_key === "cap.colour.primary")?.value,
    "navy",
  );
  assert(p.evidence.some((e) => e.kind === "image_region" && e.bbox));
  pass(
    "canonical proposals preserve original-photo crop coordinates and never autoaccept",
  );
  p.review_events.push({
    decision_id: "synthetic-test-review",
    sequence: 1,
    action: "accept",
    target: { component_id: "cap", region_id: null },
    attribute_key: "cap.colour.primary",
    observation_id: p.observations.find(
      (o) => o.attribute_key === "cap.colour.primary",
    )!.observation_id,
    actor_user_id: "synthetic-test-user",
    at: "2026-12-12T09:05:00Z",
  });
  assert.equal(qualifiedVisualFacts(p, "2026-12-12T09:04:00Z").facts.length, 0);
  assert.equal(
    qualifiedVisualFacts(p, "2026-12-12T09:06:00Z").facts[0].value,
    "navy",
  );
  assert.equal(
    qualifiedVisualFacts(p, "2026-12-12T09:06:00Z").facts[0].authority,
    "staff_reviewed",
  );
  pass("shared agent facts respect review cutoffs and reviewed authority");
  const localized = appendLocalizedDecorations(p, {
    runId: "regions",
    model: "jev-1.14.0",
    at: "2026-12-12T09:10:00Z",
    images: [{ assetId: "photo", sha256: "a".repeat(64), viewVerified: false }],
    receipts: [],
    regions: [
      {
        id: "logo1",
        assetId: "photo",
        box: { x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
      },
      {
        id: "logo2",
        assetId: "photo",
        box: { x: 0.7, y: 0.3, width: 0.1, height: 0.1 },
      },
    ],
  });
  assert.equal(localized.components[0].region_slots.length, 2);
  assert.equal(localized.review_events.length, 1);
  assert.deepEqual(
    localized.observations.find(
      (o) => o.attribute_key === "cap.decoration.instances",
    )?.value,
    ["logo1", "logo2"],
  );
  assert.throws(() =>
    appendLocalizedDecorations(p, {
      runId: "bad",
      model: "jev-1.14.0",
      at: "2026-12-12T09:10:00Z",
      images: [
        { assetId: "photo", sha256: "a".repeat(64), viewVerified: false },
      ],
      receipts: [],
      regions: [
        {
          id: "bad",
          assetId: "other",
          box: { x: 0, y: 0, width: 1, height: 1 },
        },
      ],
    }),
  );
  pass(
    "independent decorations retain exact source, canonical region references and original staff selection",
  );
  assert(
    !usefulCapField("cap.colour.primary", undefined, {
      availability: "not_visible",
      value: null,
    }),
  );
  assert(
    !usefulCapField("cap.finish", undefined, {
      availability: "value",
      value: ["plain"],
    }),
  );
  assert(
    usefulCapField(
      "cap.finish",
      { availability: "value", value: ["plain"] },
      undefined,
    ),
  );
  pass(
    "merchant summary hides missing data and internal unreviewed attributes; retains reviewed facts",
  );
  const grant = {
    businessId: "b",
    entityId: "e",
    profileId: "p",
    provider: "typesafe",
    purpose: "product_visual_classification",
    sourceSha256: "a".repeat(64),
    approvedBy: "staff",
    approvedAt: "2026-12-12T09:00:00Z",
    expiresAt: "2026-12-12T10:00:00Z",
    revokedAt: null,
  };
  const scope = {
    businessId: "b",
    entityId: "e",
    profileId: "p",
    provider: "typesafe",
    sourceSha256: "a".repeat(64),
    at: "2026-12-12T09:30:00Z",
  };
  assert(grantMatches(grant, scope));
  for (const changed of [
    { businessId: "other" },
    { profileId: "other" },
    { provider: "other" },
    { at: "2026-12-12T10:00:00Z" },
  ])
    assert(!grantMatches(grant, { ...scope, ...changed }));
  assert(!grantMatches({ ...grant, revokedAt: "2026-12-12T09:10:00Z" }, scope));
  assert(!classificationDispatchAuthorized(scope.sourceSha256, []));
  pass(
    "scoped grants are revocable and do not activate private-photo dispatch",
  );
  const dir = await mkdtemp(join(tmpdir(), "visual-recovery-")),
    store = new BudgetClassificationStore(
      join(dir, "ledger.sqlite"),
      "test",
      0.02,
      10,
    );
  const image = await sharp({
    create: { width: 320, height: 320, channels: 3, background: "blue" },
  })
    .jpeg()
    .toBuffer();
  let intent: any;
  const crashStore = {
    get: (key: string) => store.get(key),
    reserve: async (r: any) => {
      intent = structuredClone(r);
      return store.reserve(r);
    },
    checkpoint: async (r: any) => {
      await store.checkpoint(r);
      throw Error("simulated crash after raw receipt");
    },
    put: async () => {
      throw Error("simulated process exit before terminal write");
    },
  };
  const input = {
    businessId: "test",
    entityId: "test",
    profileId: "test",
    images: [
      {
        assetId: "photo",
        original: image,
        sha256: createHash("sha256").update(image).digest("hex"),
        authorizedForExternalProcessing: true,
      },
    ],
    questions: [colour[0]],
    key: "mock-only",
    remainingUsd: 0.02,
  };
  await assert.rejects(() =>
    requestClassification({
      ...input,
      store: crashStore,
      send: async () =>
        new Response(
          JSON.stringify({
            model: "jev-1.14.0",
            usage: { input_tokens: 1000, output_tokens: 2 },
            answers: {
              [colour[0].id]: {
                type: "choice",
                choice: "visible",
                confidence: 0.9,
              },
            },
          }),
          { headers: { "x-request-id": "known-response" } },
        ),
    }),
  );
  const recovered = await requestClassification({
    ...input,
    store,
    send: async () => {
      throw Error("must not redispatch known response");
    },
  });
  assert.equal(recovered.status, "completed");
  assert.equal(recovered.requestId, "known-response");
  assert.equal(store.snapshot().spentMicros, 42);
  assert.equal(store.snapshot().heldMicros, 0);
  store.close();
  pass(
    "process crash after raw response recovers and settles locally with no inference retry",
  );
  console.log(
    JSON.stringify({
      status: "passed",
      checks: n,
      notice:
        "Engineering tests use scripted transports and synthetic staff events; excluded from experiment labels.",
    }),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
