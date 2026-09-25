import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { refineMask } from "@/lib/visual-decomposition/pretrained";

export const runtime = "nodejs";

function imagePath(url: string) {
  if (!url.startsWith("/uploads/") && !url.startsWith("/visual-decomposition/")) return null;
  const relative = url.replace(/^\/+/, "");
  if (relative.includes("..")) return null;
  return path.join(process.cwd(), "public", relative);
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Request not allowed" }, { status: 403 });
  const body = await request.json().catch(() => null) as { imageUrl?: string; box?: { x: number; y: number; width: number; height: number } | null; points?: { x: number; y: number; label: number }[] } | null;
  const file = body?.imageUrl ? imagePath(body.imageUrl) : null;
  const points = (body?.points || []).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y)).slice(0, 24);
  if (!file || !points.length) return NextResponse.json({ error: "Choose a point on the photograph." }, { status: 400 });
  try {
    const image = await readFile(file);
    const extension = file.endsWith(".png") ? "png" : file.endsWith(".webp") ? "webp" : "jpg";
    const result = await refineMask(image, extension, body?.box || null, points);
    if (!result.ok) return NextResponse.json({ error: "The outline could not be updated. The photograph is still saved." }, { status: 502 });
    return NextResponse.json({ bbox: result.bbox, runs: result.runs }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The outline could not be updated. The photograph is still saved." }, { status: 502 });
  }
}
