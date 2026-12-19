import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { annotationExport } from "@/lib/visual-decomposition/export";
import type { Decomposition } from "@/lib/visual-decomposition/contracts";
export const runtime = "nodejs";
const PUBLIC_ROUTE_EXCEPTION = "local visual fixture files only; no tenant data";
void PUBLIC_ROUTE_EXCEPTION;
const FIXTURES = new Set(["kurta_front", "garment_patchwork"]);

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!FIXTURES.has(id)) return NextResponse.json({ error: "Fixture not found" }, { status: 404 });
  const result = JSON.parse(await readFile(path.join(process.cwd(), "public", "visual-decomposition", `${id}.json`), "utf8")) as Decomposition;
  return NextResponse.json(annotationExport(result), { headers: { "Content-Disposition": `attachment; filename="${id}-annotations.json"`, "Cache-Control": "no-store" } });
}
