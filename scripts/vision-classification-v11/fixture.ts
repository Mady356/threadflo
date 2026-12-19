import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { appendClassification } from "../../lib/vision/category/classification-profile";
import { CAP_TAXONOMY_11 } from "../../lib/vision/category/taxonomy";
import { QUESTION_VERSION_11 } from "../../lib/vision/category/classification-v11";
async function main() {
  const r = resolve(process.argv[2]),
    old = resolve("docs/vision/classification/benchmark"),
    m = JSON.parse(await readFile(join(old, "manifest.frozen.json"), "utf8"));
  await mkdir(join(r, "enriched-products"), { recursive: true });
  await copyFile(
    join(old, "manifest.frozen.json"),
    join(r, "manifest.frozen.json"),
  );
  for (const p of m.products)
    for (const f of p.photos)
      await copyFile(join(old, f.file), join(r, f.file));
  const source = JSON.parse(
    await readFile(join(old, "enriched-products/P002.json"), "utf8"),
  );
  const p = source.profile;
  p.profile_id = "synthetic-v11-profile";
  p.subject.item_id = "synthetic-item-P002";
  p.observations = [];
  p.review_events = [];
  p.evidence = [];
  p.analysis_runs = [];
  const g = JSON.parse(
    await readFile(join(r, "groups.normalized.json"), "utf8"),
  ).find(
    (g: any) => g.product === "P002" && g.method === "A" && g.photoIndex === 0,
  );
  const photo = m.products.find((p: any) => p.id === "P002").photos[0];
  const enriched = appendClassification(p, {
    runId: "synthetic-v11-model",
    model: "jev-1.14.0",
    at: new Date().toISOString(),
    taxonomy: CAP_TAXONOMY_11,
    questionVersion: QUESTION_VERSION_11,
    images: [
      { assetId: photo.sha256, sha256: photo.sha256, viewVerified: false },
    ],
    attributes: g.attributes,
    receipts: [],
  });
  await writeFile(
    join(r, "enriched-products/P002.json"),
    JSON.stringify(
      {
        profile: enriched,
        notice:
          "Local fixture: real public-photo observations, synthetic identity, no merchant writes",
      },
      null,
      2,
    ) + "\n",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
