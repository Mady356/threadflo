import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { cosineSimilarity } from "@/lib/visual-decomposition/engine";
import type { Decomposition, Embedding } from "@/lib/visual-decomposition/contracts";
export const runtime = "nodejs";
const FIXTURES = ["kurta_front", "garment_patchwork"];
const SPACES = {
  explicit: { modelId: "threadflo.explicit-visual-64", modelVersion: "1.0.0" },
  dino: { modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0" },
} as const;

async function fixtures() {
  return Promise.all(FIXTURES.map(async id => JSON.parse(await readFile(path.join(process.cwd(), "public", "visual-decomposition", `${id}.json`), "utf8")) as Decomposition));
}
function whole(result: Decomposition, modelId: string, modelVersion: string) {
  return result.embeddings.find(item => item.level === "whole" && item.modelId === modelId && item.modelVersion === modelVersion);
}
function matches(results: Decomposition[], vector: Embedding) {
  return results.filter(item => !item.embeddings.some(embedding => embedding.id === vector.id)).map(item => {
    const candidate = whole(item, vector.modelId, vector.modelVersion);
    return { imageId: item.image.id, name: item.image.name, sourceUrl: item.image.sourceUrl, score: candidate && candidate.vector.length === vector.vector.length ? cosineSimilarity(vector.vector, candidate.vector) : null };
  }).sort((a, b) => (b.score || 0) - (a.score || 0));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const sourceId = url.searchParams.get("fixture") || "kurta_front";
  const space = url.searchParams.get("space") === "dino" ? "dino" : "explicit";
  if (!FIXTURES.includes(sourceId)) return NextResponse.json({ error: "Fixture not found" }, { status: 404 });
  const results = await fixtures();
  const source = results[FIXTURES.indexOf(sourceId)];
  const spec = SPACES[space];
  const vector = whole(source, spec.modelId, spec.modelVersion);
  if (!vector) return NextResponse.json({ modelId: spec.modelId, modelVersion: spec.modelVersion, dimension: space === "dino" ? 384 : 64, matches: [], note: "No whole-garment vector exists in this embedding space yet." }, { headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ modelId: vector.modelId, modelVersion: vector.modelVersion, dimension: vector.dimension, matches: matches(results, vector) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const body = await request.json() as { modelId?: string; modelVersion?: string; vector?: number[] };
  if (!body.modelId || !body.modelVersion || !Array.isArray(body.vector)) return NextResponse.json({ error: "modelId, modelVersion and vector are required" }, { status: 400 });
  const results = await fixtures();
  const vector = { id: "query", subjectType: "region" as const, subjectId: "query", level: "whole" as const, modelId: body.modelId, modelVersion: body.modelVersion, dimension: body.vector.length, preprocessing: {}, normalization: "l2" as const, vector: body.vector, sourceBox: { x: 0, y: 0, width: 0, height: 0 } };
  return NextResponse.json({ modelId: body.modelId, modelVersion: body.modelVersion, dimension: body.vector.length, matches: matches(results, vector) }, { headers: { "Cache-Control": "no-store" } });
}
