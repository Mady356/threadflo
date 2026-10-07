import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { decomposeImage } from "@/lib/visual-decomposition/engine";
import type { Decomposition } from "@/lib/visual-decomposition/contracts";

const root = process.cwd();
const fixtures = [
  { input: "fixtures/visual-decomposition/kurta_front.png", output: "public/visual-decomposition/kurta_front.json", url: "/visual-decomposition/kurta_front.png", mime: "image/png" },
  { input: "fixtures/visual-decomposition/garment_patchwork.jpg", output: "public/visual-decomposition/garment_patchwork.json", url: "/visual-decomposition/garment_patchwork.jpg", mime: "image/jpeg" },
];

function overlay(result: Decomposition) {
  const colors: Record<string, string> = { surface: "#0891b2", surface_patch: "#d97706", garment: "#5C6F95", component: "#F59E0B", decorative_region: "#EC4899", border_band: "#22C55E", motif: "#A855F7" };
  const regions = result.regions.map(region => {
    const color = colors[region.kind];
    if (region.mask?.runs.length) {
      const paths = region.mask.runs.map(([y, x1, x2]) => `M${x1} ${y}H${x2 + 1}`).join("");
      return `<path data-region-id="${region.id}" d="${paths}" fill="none" stroke="${color}" stroke-width="1" opacity=".42"/>`;
    }
    const b = region.bboxOriginal;
    return `<rect data-region-id="${region.id}" x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="${color}" fill-opacity=".08" stroke="${color}" stroke-width="${region.kind === "motif" ? 1 : 2}"/>`;
  }).join("");
  const landmarks = result.landmarks.map(l => `<circle cx="${l.pointOriginal.x}" cy="${l.pointOriginal.y}" r="4" fill="#EF4444"><title>${l.label}</title></circle>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${result.image.width} ${result.image.height}" width="${result.image.width}" height="${result.image.height}">${regions}${landmarks}</svg>`;
}

async function main() {
  await mkdir(path.join(root, "public/visual-decomposition"), { recursive: true });
  for (const fixture of fixtures) {
    const buffer = await readFile(path.join(root, fixture.input));
    const result = await decomposeImage(buffer, { name: path.basename(fixture.input), mime: fixture.mime, sourceUrl: fixture.url });
    await writeFile(path.join(root, fixture.output), JSON.stringify(result, null, 2));
    await writeFile(path.join(root, fixture.output.replace(/\.json$/, ".overlay.svg")), overlay(result));
    console.log(`${fixture.input}: ${result.regions.length} regions, ${result.summary.motifCount} motif candidates, ${result.summary.borderBandCount} bands, ${result.embeddings.length} descriptors`);
  }
}

main().catch(error => { console.error(error); process.exit(1); });
