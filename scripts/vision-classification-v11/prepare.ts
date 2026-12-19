import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { decomposeImage } from "../../lib/visual-decomposition/surface-engine";
import { classificationDigest } from "../../lib/vision/category/classification";
async function main() {
  const root = resolve(process.argv[2]),
    old = resolve("docs/vision/classification/benchmark");
  await mkdir(join(root, "specialists"), { recursive: true });
  const baseline = JSON.parse(
      await readFile(join(old, "manifest.frozen.json"), "utf8"),
    ),
    expansion = JSON.parse(
      await readFile(join(root, "expansion.frozen.json"), "utf8"),
    );
  const products = [
    ...baseline.products.map((r: any) => ({
      ...r,
      split: "development",
      photos: r.photos.map((f: any) => ({ ...f, absolute: join(old, f.file) })),
    })),
    ...expansion.products.map((r: any) => ({
      ...r,
      photos: r.photos.map((f: any) => ({
        ...f,
        absolute: join(root, f.file),
      })),
    })),
  ];
  const photos: any[] = [];
  for (const r of products)
    for (const f of r.photos) {
      const path = join(root, "specialists", f.sha256 + ".seed.json");
      let seed: any;
      try {
        seed = JSON.parse(await readFile(path, "utf8"));
      } catch {
        const start = performance.now();
        const d = await decomposeImage(await readFile(f.absolute), {
          name: "Public cap photograph",
          mime: "image/jpeg",
        });
        const surfaces = d.regions.filter(
          (r: any) => r.kind === "surface" || r.neutralType === "surface",
        );
        const fallback = d.regions.filter((r: any) => r.mask?.runs?.length);
        const candidates = (surfaces.length ? surfaces : fallback)
          .filter((r: any) => r.mask?.runs?.length)
          .map((r: any) => ({
            region: r,
            score:
              (r.bboxNormalized.width * r.bboxNormalized.height) /
              (1 +
                2 *
                  Math.hypot(
                    r.bboxNormalized.x + r.bboxNormalized.width / 2 - 0.5,
                    r.bboxNormalized.y + r.bboxNormalized.height / 2 - 0.5,
                  )),
          }))
          .sort((a: any, b: any) => b.score - a.score);
        const region = candidates[0]?.region;
        const motifs = d.regions
          .filter((r: any) => r.kind === "motif")
          .sort(
            (a: any, b: any) =>
              b.bboxOriginal.width * b.bboxOriginal.height -
              a.bboxOriginal.width * a.bboxOriginal.height,
          )
          .slice(0, 3);
        seed = {
          sha256: f.sha256,
          width: d.image.width,
          height: d.image.height,
          box: region?.bboxOriginal ?? null,
          classicalRuns: region?.mask?.runs ?? [],
          motifs: motifs.map((r: any) => ({ id: r.id, box: r.bboxOriginal })),
          preprocessingMs: performance.now() - start,
          recipe:
            "existing-surface-v1 largest central masked surface; SAM candidate only, not cap identity",
        };
        await writeFile(path, JSON.stringify(seed) + "\n");
      }
      photos.push({ product: r.id, split: r.split, ...f, seedFile: path });
    }
  await writeFile(
    join(root, "products.prepared.json"),
    JSON.stringify(products, null, 2) + "\n",
  );
  await writeFile(
    join(root, "photos.prepared.json"),
    JSON.stringify(photos, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({ products: products.length, photos: photos.length }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
