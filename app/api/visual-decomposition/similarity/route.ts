import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { matchingEmbedding, rankSimilar, usableVector } from "@/lib/visual-decomposition/similarity";
import type { Decomposition } from "@/lib/visual-decomposition/contracts";
export const runtime = "nodejs";
const PUBLIC_ROUTE_EXCEPTION = "local visual fixture files only; no tenant data";
void PUBLIC_ROUTE_EXCEPTION;
const FIXTURES = ["kurta_front", "garment_patchwork"];
const SPACES = {
  explicit: { modelId: "threadflo.explicit-visual-64", modelVersion: "1.0.0", dimension: 64, level: "whole" },
  dino: { modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0", dimension: 384, level: "whole" },
} as const;

async function fixtures() {
  return Promise.all(FIXTURES.map(async id => JSON.parse(await readFile(path.join(process.cwd(), "public", "visual-decomposition", `${id}.json`), "utf8")) as Decomposition));
}
export async function GET(request: Request) {
  const url = new URL(request.url);
  const sourceId = url.searchParams.get("fixture") || "kurta_front";
  const space = url.searchParams.get("space") === "dino" ? "dino" : "explicit";
  if (!FIXTURES.includes(sourceId)) return NextResponse.json({ error: "Fixture not found" }, { status: 404 });
  const results = await fixtures();
  const source = results[FIXTURES.indexOf(sourceId)];
  const spec = SPACES[space];
  const vector = matchingEmbedding(source, spec);
  if (!vector) return NextResponse.json({ modelId: spec.modelId, modelVersion: spec.modelVersion, dimension: spec.dimension, matches: [], note: "No whole-garment vector exists in this embedding space yet." }, { headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ modelId: vector.modelId, modelVersion: vector.modelVersion, dimension: vector.dimension, matches: rankSimilar(results, spec, vector.vector, source) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { modelId?: string; modelVersion?: string; vector?: unknown } | null;
  const spec = Object.values(SPACES).find(s => s.modelId === body?.modelId && s.modelVersion === body?.modelVersion);
  if (!body || !spec || !usableVector(body.vector, spec.dimension)) {
    return NextResponse.json({ error: "Provide a nonzero finite vector in a supported model space." }, { status: 400 });
  }
  return NextResponse.json({ modelId: spec.modelId, modelVersion: spec.modelVersion, dimension: spec.dimension,
    matches: rankSimilar(await fixtures(), spec, body.vector) }, { headers: { "Cache-Control": "no-store" } });
}
