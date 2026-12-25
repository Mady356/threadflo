/**
 * Offline Listing Studio capture CLI: colour truth, detail-crop proposals and bulk grouping on local photos.
 * Reads local files only. Never fetches, publishes or changes a photo. `crops --out <dir>` writes the verified,
 * byte-identical crops as new PNG files in that folder for staff to review.
 *
 *   node --import tsx scripts/agents/listing-studio-capture-cli.ts colour --photo p.jpg --swatch s.jpg \
 *        --card x,y,w,h --fabric x,y,w,h [--grey]
 *   node --import tsx scripts/agents/listing-studio-capture-cli.ts crops --kind saree [--missing "border close-up"] \
 *        [--out dir] hero.jpg
 *   node --import tsx scripts/agents/listing-studio-capture-cli.ts group <photos…>
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  categoryKind,
  checkColourTruth,
  describePhoto,
  groupCatalogue,
  proposeDetailCrops,
  rawImage,
  renderDetailCrops,
  type Box,
} from "@/lib/intelligence/listing-studio";

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const box = (v: string | undefined): Box | null => {
  if (!v) return null;
  const [left, top, width, height] = v.split(",").map(Number);
  return { left, top, width, height };
};
const positional = (argv: string[]) =>
  argv.filter(
    (a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--") && i > 0,
  );

async function main(argv: string[]) {
  const cmd = argv[0];
  const print = (v: unknown) =>
    process.stdout.write(JSON.stringify(v, null, 2) + "\n");
  if (cmd === "colour") {
    const photo = flag(argv, "photo");
    const swatch = flag(argv, "swatch");
    const fabric = box(flag(argv, "fabric"));
    if (!photo) throw new Error("--photo is required");
    print(
      checkColourTruth({
        photo: {
          id: basename(photo),
          image: await rawImage(await readFile(photo)),
        },
        swatch:
          swatch && fabric
            ? {
                id: basename(swatch),
                image: await rawImage(await readFile(swatch)),
                referenceBox: box(flag(argv, "card")),
                swatchBox: fabric,
                reference: argv.includes("--grey") ? "grey" : "white",
              }
            : null,
      }),
    );
    return 0;
  }
  if (cmd === "crops") {
    const [file] = positional(argv);
    if (!file) throw new Error("a hero photo is required");
    const bytes = await readFile(file);
    const missing = flag(argv, "missing");
    const result = proposeDetailCrops({
      photoId: basename(file),
      image: await rawImage(bytes),
      kind: categoryKind(flag(argv, "kind") ?? null),
      missingAngles: missing ? missing.split(";") : [],
    });
    const out = flag(argv, "out");
    if (out && result.crops.length) {
      await mkdir(out, { recursive: true });
      const rendered = await renderDetailCrops(bytes, result.crops);
      for (const [i, r] of rendered.entries())
        await writeFile(
          join(
            out,
            `${basename(file).replace(/\.[^.]+$/, "")}-detail-${i + 1}.png`,
          ),
          r.png,
        );
    }
    print(result);
    return 0;
  }
  if (cmd === "group") {
    const files = positional(argv);
    const photos = [];
    for (const f of files)
      photos.push({
        id: f,
        fileName: basename(f),
        descriptor: await describePhoto(await readFile(f)),
      });
    print(groupCatalogue({ photos }));
    return 0;
  }
  console.error("usage: listing-studio-capture-cli <colour|crops|group> …");
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
