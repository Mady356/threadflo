import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { cosineSimilarity, decomposeImage } from "@/lib/visual-decomposition/engine";
import { attachPretrainedModels } from "@/lib/visual-decomposition/pretrained";
import type { Decomposition } from "@/lib/visual-decomposition/contracts";

const root = process.cwd();
const fixtures = [
  { input: "fixtures/visual-decomposition/kurta_front.png", output: "public/visual-decomposition/kurta_front.json", url: "/visual-decomposition/kurta_front.png", mime: "image/png", extension: "png" },
  { input: "fixtures/visual-decomposition/garment_patchwork.jpg", output: "public/visual-decomposition/garment_patchwork.json", url: "/visual-decomposition/garment_patchwork.jpg", mime: "image/jpeg", extension: "jpg" },
];

function whole(result: Decomposition, modelId: string) {
  return result.embeddings.find(item => item.level === "whole" && item.modelId === modelId);
}

async function processFixture(fixture: typeof fixtures[number]) {
  const buffer = await readFile(path.join(root, fixture.input));
  const started = performance.now();
  const classical = await decomposeImage(buffer, { name: path.basename(fixture.input), mime: fixture.mime, sourceUrl: fixture.url });
  const hybrid = await attachPretrainedModels(classical, buffer, fixture.extension);
  const elapsed = performance.now() - started;
  await mkdir(path.dirname(path.join(root, fixture.output)), { recursive: true });
  await writeFile(path.join(root, fixture.output), JSON.stringify(hybrid));
  return { name: fixture.input, elapsed, hybrid };
}

async function synthetic() {
  const green = await sharp({ create: { width: 180, height: 280, channels: 3, background: { r: 28, g: 92, b: 64 } } }).png().toBuffer();
  const buffer = await sharp({ create: { width: 320, height: 400, channels: 3, background: { r: 244, g: 242, b: 236 } } }).composite([{ input: green, left: 70, top: 50 }]).png().toBuffer();
  const classical = await decomposeImage(buffer, { name: "synthetic-rectangle.png", mime: "image/png" });
  const hybrid = await attachPretrainedModels(classical, buffer, "png");
  const dino = whole(hybrid, "threadflo.dinov2-vits14-384");
  const sam = hybrid.regions.find(region => region.model.id.includes("sam2"));
  if (!classical.regions.some(region => region.kind === "garment")) throw new Error("Synthetic image produced no classical garment candidate");
  if (!dino || dino.vector.length !== 384) throw new Error("Synthetic image did not receive a real 384D embedding");
  return { regions: hybrid.regions.length, dinoDevice: hybrid.runtime?.dinov2?.device, samDevice: hybrid.runtime?.sam2?.device, sam: Boolean(sam), samError: hybrid.runtime?.sam2?.error };
}

async function main() {
  const runs = [];
  for (const fixture of fixtures) runs.push(await processFixture(fixture));
  const [first, second] = runs;
  const explicit = cosineSimilarity(whole(first.hybrid, "threadflo.explicit-visual-64")!.vector, whole(second.hybrid, "threadflo.explicit-visual-64")!.vector);
  const dinoA = whole(first.hybrid, "threadflo.dinov2-vits14-384"), dinoB = whole(second.hybrid, "threadflo.dinov2-vits14-384");
  const learned = dinoA && dinoB ? cosineSimilarity(dinoA.vector, dinoB.vector) : null;
  const fresh = await synthetic();
  const report = {
    kurta: summarize(first.hybrid, first.elapsed),
    patchwork: summarize(second.hybrid, second.elapsed),
    explicit64Cosine: explicit,
    dinov2Cosine: learned,
    synthetic: fresh,
  };
  console.log(JSON.stringify(report, null, 2));
}

function summarize(result: Decomposition, elapsed: number) {
  const samGarment = result.regions.find(region => region.model.id.includes("sam2") && region.label?.includes("visible garment"));
  return {
    elapsedMs: Math.round(elapsed),
    classicalRegions: result.regions.filter(region => !region.model.id.includes("sam2")).length,
    samRegions: result.regions.filter(region => region.model.id.includes("sam2")).length,
    dinoEmbeddings: result.embeddings.filter(item => item.modelId === "threadflo.dinov2-vits14-384").length,
    sam: result.runtime?.sam2,
    dino: result.runtime?.dinov2,
    garmentOverlap: samGarment?.model.parameters.overlapWithClassicalGarment ?? null,
  };
}

main().catch(error => { console.error(error); process.exit(1); });
