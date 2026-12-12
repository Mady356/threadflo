import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import basic from "../../lib/smart-capture/contracts/examples/basic.no-photos.json";
import type { ClothingProfile } from "../../lib/smart-capture/generated/clothing-profile";
import { appendClassification } from "../../lib/vision/category/classification-profile";
import { CAP_TAXONOMY_11 } from "../../lib/vision/category/taxonomy";
import { QUESTION_VERSION_11 } from "../../lib/vision/category/classification-v11";
import { analyzeVisualCommerce } from "../../lib/intelligence/visual-analysis";
import { validateProfile } from "../../lib/smart-capture/validation";
import assert from "node:assert/strict";
async function main() {
  const root = resolve(process.argv[2]),
    groups = JSON.parse(
      await readFile(join(root, "groups.normalized.json"), "utf8"),
    ),
    manifest = JSON.parse(
      await readFile(join(root, "products.prepared.json"), "utf8"),
    );
  const products = [],
    rows = [],
    asOf = "2026-12-13T00:00:00Z";
  for (const [i, m] of manifest.slice(0, 12).entries()) {
    const id = "synthetic-product-" + i;
    let p = structuredClone(basic) as unknown as ClothingProfile;
    p.profile_id = "synthetic-profile-" + i;
    p.subject = {
      organisation_id: "synthetic-demo",
      item_id: id,
      scope: "variant",
      variant_id: "synthetic-variant-" + i,
      lot_id: null,
      piece_id: null,
    };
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
    p = appendClassification(p, {
      runId: "synthetic-demonstration-" + i,
      at: "2026-12-12T09:10:00Z",
      model: "jev-1.14.0",
      taxonomy: CAP_TAXONOMY_11,
      questionVersion: QUESTION_VERSION_11,
      images: [
        { assetId: "photo", sha256: m.photos[0].sha256, viewVerified: false },
      ],
      attributes: groups.find(
        (g: any) =>
          g.product === m.id && g.method === "A" && g.photoIndex === 0,
      ).attributes,
      receipts: await Promise.all(
        groups
          .find(
            (g: any) =>
              g.product === m.id && g.method === "A" && g.photoIndex === 0,
          )
          .receiptKeys.map(async (k: string) =>
            JSON.parse(
              await readFile(join(root, "receipts", k + ".json"), "utf8"),
            ),
          ),
      ),
    });
    // Hypothetical review events are explicitly synthetic fixtures, not evaluation labels or actual staff decisions.
    for (const o of p.observations
      .filter((o) => o.availability === "value")
      .slice(0, 4)) {
      p.review_events.push({
        decision_id: "synthetic-review-" + i + "-" + p.review_events.length,
        sequence: p.review_events.length + 1,
        action: "accept",
        target: o.target,
        attribute_key: o.attribute_key,
        observation_id: o.observation_id,
        actor_user_id: "synthetic-staff-fixture",
        at: "2026-12-12T10:00:00Z",
      } as any);
    }
    p = validateProfile(p);
    const sp = JSON.parse(
      await readFile(
        join(root, "specialists", m.photos[0].sha256 + ".json"),
        "utf8",
      ),
    );
    products.push({
      id,
      profile: p,
      cohort: i < 9 ? ("shop" as const) : ("competitor" as const),
      embedding: {
        vector: sp.dino.embeddings[0].vector,
        model: "dinov2-vits14-384",
        checkpointSha256: sp.dino.checkpointSha256,
        preprocessing: "imagenet-resize-224-bicubic@1.0.0",
        sourceSha256: m.photos[0].sha256,
      },
    });
    for (let month = 10; month <= 12; month++)
      rows.push({
        id: `synthetic-sales-${i}-${month}`,
        productId: id,
        at: `2026-${month}-12T12:00:00Z`,
        received: 20,
        sold: 5 + ((i + month) % 12),
        returned: i % 3,
        revenue: (5 + ((i + month) % 12) - (i % 3)) * 30,
        cogs: (5 + ((i + month) % 12) - (i % 3)) * 12,
      });
  }
  rows.push({
    id: "synthetic-future-excluded",
    productId: products[0].id,
    at: "2027-01-01T00:00:00Z",
    received: 100,
    sold: 100,
    returned: 0,
    revenue: 99999,
    cogs: 100,
  });
  const input = {
    businessId: "synthetic-demo",
    products,
    rows,
    asOf,
    allowProposals: true,
    synthetic: true,
  };
  const before = JSON.stringify(products);
  const result = analyzeVisualCommerce(input);
  assert.equal(result.sample.omittedFutureRows, 1);
  assert.equal(JSON.stringify(products), before);
  assert.equal(result.similarity.length, 12);
  assert(result.similarity.every((r) => r.candidates.length === 3));
  await writeFile(
    join(root, "intelligence-demo.inputs.json"),
    JSON.stringify(
      {
        ...input,
        notice:
          "All commerce and staff acceptance events are synthetic. Public photo observations and pinned DINO vectors are experimental evidence, never merchant labels.",
      },
      null,
      2,
    ) + "\n",
  );
  await writeFile(
    join(root, "intelligence-demo.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      status: "passed",
      synthetic: true,
      products: 12,
      ledgerRows: result.sample.ledgerRows,
      examples: 8,
      source: "shared canonical observation projection + existing DINO vectors",
      effects: "none",
    }),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
