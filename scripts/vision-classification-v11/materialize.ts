import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import basic from "../../lib/smart-capture/contracts/examples/basic.no-photos.json";
import type { ClothingProfile } from "../../lib/smart-capture/generated/clothing-profile";
import { appendClassification } from "../../lib/vision/category/classification-profile";
import { appendLocalizedDecorations } from "../../lib/vision/category/classification-regions";
import { CAP_TAXONOMY_11 } from "../../lib/vision/category/taxonomy";
import { QUESTION_VERSION_11 } from "../../lib/vision/category/classification-v11";
import { validateProfile } from "../../lib/smart-capture/validation";
async function main() {
  const root = resolve(process.argv[2]),
    products = JSON.parse(
      await readFile(join(root, "products.prepared.json"), "utf8"),
    ),
    groups = JSON.parse(
      await readFile(join(root, "groups.normalized.json"), "utf8"),
    ),
    instances = JSON.parse(
      await readFile(join(root, "instances.normalized.json"), "utf8"),
    );
  await mkdir(join(root, "canonical-products"), { recursive: true });
  let regions = 0,
    partial = 0;
  for (const m of products) {
    let p = structuredClone(basic) as unknown as ClothingProfile;
    p.profile_id = "public-cap-research-" + m.id;
    p.subject = {
      organisation_id: "public-photo-research-only",
      item_id: "public-cap-" + m.id,
      scope: "design",
      variant_id: null,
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
    p.assets = m.photos.map((f: any) => ({
      asset_id: f.sha256,
      kind: "image",
      origin: "legacy_import",
      roles: ["other"],
      component_ids: ["cap"],
      asset_version: "original-" + f.sha256,
    }));
    p.photo_selection = {
      active_ids: m.photos.map((f: any) => f.sha256),
      main_id: m.photos[0].sha256,
    };
    p.observations = [];
    p.review_events = [];
    p.evidence = [];
    p.analysis_runs = [];
    const g = groups.find(
        (g: any) =>
          g.product === m.id && g.method === "A" && g.photoIndex === 0,
      ),
      f = m.photos[0];
    const receipts = await Promise.all(
      g.receiptKeys.map(async (k: string) =>
        JSON.parse(await readFile(join(root, "receipts", k + ".json"), "utf8")),
      ),
    );
    p = appendClassification(p, {
      runId: "public-v11-" + m.id,
      model: "jev-1.14.0",
      at: receipts.at(-1)!.finishedAt,
      taxonomy: CAP_TAXONOMY_11,
      questionVersion: QUESTION_VERSION_11,
      images: [{ assetId: f.sha256, sha256: f.sha256, viewVerified: false }],
      attributes: g.attributes,
      receipts,
    });
    const probe = instances.find((r: any) => r.product === m.id);
    if (probe) {
      const receipt = JSON.parse(
        await readFile(join(root, "receipts", probe.key + ".json"), "utf8"),
      );
      p = appendLocalizedDecorations(p, {
        runId: "public-regions-" + m.id,
        model: "jev-1.14.0",
        at: receipt.finishedAt,
        images: [{ assetId: f.sha256, sha256: f.sha256, viewVerified: false }],
        receipts: [receipt],
        regions: probe.usableRegions.map((r: any) => ({
          id: m.id + "-" + r.id,
          assetId: f.sha256,
          box: { x: r.box[0], y: r.box[1], width: r.box[2], height: r.box[3] },
        })),
      });
      regions += probe.usableRegions.length;
      if (receipt.status !== "completed") {
        p.analysis_runs.at(-1)!.status = "partial";
        partial++;
      }
    }
    p = validateProfile(p);
    if (p.review_events.length) throw Error("automatic_acceptance_forbidden");
    await writeFile(
      join(root, "canonical-products", m.id + ".json"),
      JSON.stringify(
        {
          profile: p,
          notice:
            "Public research identity and unaccepted observations only. No merchant or commercial records created.",
        },
        null,
        2,
      ) + "\n",
    );
  }
  await writeFile(
    join(root, "canonical-materialization.json"),
    JSON.stringify(
      {
        status: "passed",
        profiles: products.length,
        unacceptedRegions: regions,
        partialLocalizationRuns: partial,
        reviewEvents: 0,
        hostedWrites: 0,
        originalReceiptsPreserved: true,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    JSON.stringify({
      profiles: products.length,
      regions,
      partial,
      reviewEvents: 0,
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
