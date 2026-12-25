/**
 * Offline Listing Studio background step. Reads local photos, writes candidate images and a JSON report to
 * --out. Needs THREADFLO_LISTING_SEGMENT_MODEL_DIR (pinned ONNX weights on disk). Never fetches or publishes.
 *
 *   THREADFLO_LISTING_SEGMENT_MODEL_DIR=/models/bg node --import tsx scripts/agents/listing-studio-background-cli.ts \
 *     --out /tmp/out [--style white|scene:<presetId>] [--shadow] photo1.jpg photo2.png
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  ProceduralSceneProvider,
  renderListingPhoto,
  segmenterFromEnv,
} from "@/lib/intelligence/listing-studio/background";

async function main(argv: string[]) {
  const outAt = argv.indexOf("--out");
  const styleAt = argv.indexOf("--style");
  const out = outAt >= 0 ? argv[outAt + 1] : null;
  const style = styleAt >= 0 ? argv[styleAt + 1] : "white";
  const files = argv.filter(
    (a, i) => !a.startsWith("--") && i !== outAt + 1 && i !== styleAt + 1,
  );
  if (!out || !files.length) {
    console.error(
      "usage: --out <dir> [--style white|scene:<preset>] [--shadow] <photos…>",
    );
    return 2;
  }
  const segmenters = segmenterFromEnv();
  if (!segmenters.length) {
    console.error(
      "THREADFLO_LISTING_SEGMENT_MODEL_DIR is not set; no cut-out model is configured.",
    );
    return 2;
  }
  await mkdir(out, { recursive: true });
  const scene = style.startsWith("scene:")
    ? {
        provider: new ProceduralSceneProvider(),
        presetId: style.slice(6),
        seed: 1,
      }
    : null;
  const report = [];
  for (const file of files) {
    const r = await renderListingPhoto({
      photoId: basename(file),
      photo: await readFile(file),
      plan: {
        background: scene ? "lifestyle_scene" : "studio_white",
        outputSize: [1600, 2000],
      },
      segmenters,
      scene,
      shadow: argv.includes("--shadow"),
    });
    if (r.image)
      await writeFile(join(out, `${basename(file)}.candidate.jpg`), r.image);
    report.push({
      ...r,
      image: r.image ? `${basename(file)}.candidate.jpg` : null,
    });
  }
  await writeFile(
    join(out, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  for (const r of report)
    console.log(
      `${r.photoId}\t${r.status}\t${r.maskQa?.issues.map((i) => i.code).join(",") || "-"}\t${JSON.stringify(r.maskQa?.metrics ?? {})}`,
    );
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: Error) => {
    console.error(`listing-studio-background: ${e.message}`);
    process.exit(1);
  },
);
