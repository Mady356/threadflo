import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { refineMask } from "@/lib/visual-decomposition/pretrained";
import { readImageBytes } from "@/lib/server/visual-store";
import { requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

function imagePath(url: string) {
  if (!url.startsWith("/uploads/") && !url.startsWith("/visual-decomposition/")) return null;
  const relative = url.replace(/^\/+/, "");
  if (relative.includes("..")) return null;
  return path.join(process.cwd(), "public", relative);
}

async function imageBytes(url: string) {
  const stored = url.match(/^\/api\/visual-decomposition\/photos\/([A-Za-z0-9_-]+)\/([0-9a-f-]{36})$/);
  if (stored) {
    const access = await requireBusiness(stored[1]);
    if (!access.businessId || access.businessId !== stored[1]) return null;
    const image = await readImageBytes(stored[1], stored[2]);
    return image ? { body: image.body, extension: image.image.mime === "image/png" ? "png" : image.image.mime === "image/webp" ? "webp" : "jpg" } : null;
  }
  const file = imagePath(url);
  if (!file) return null;
  return { body: await readFile(file), extension: file.endsWith(".png") ? "png" : file.endsWith(".webp") ? "webp" : "jpg" };
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Request not allowed" }, { status: 403 });
  const body = await request.json().catch(() => null) as { imageUrl?: string; box?: { x: number; y: number; width: number; height: number } | null; points?: { x: number; y: number; label: number }[] } | null;
  const points = (body?.points || []).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y)).slice(0, 24);
  const imageFile = body?.imageUrl ? await imageBytes(body.imageUrl) : null;
  if (!imageFile || !points.length) return NextResponse.json({ error: "Choose a point on the photograph." }, { status: 400 });
  try {
    const image = imageFile.body;
    const extension = imageFile.extension;
    const result = await refineMask(image, extension, body?.box || null, points);
    if (!result.ok) return NextResponse.json({ error: "The outline could not be updated. The photograph is still saved." }, { status: 502 });
    return NextResponse.json({ bbox: result.bbox, runs: result.runs }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The outline could not be updated. The photograph is still saved." }, { status: 502 });
  }
}
