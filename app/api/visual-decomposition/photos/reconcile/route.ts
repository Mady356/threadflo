import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { cloneFinishedAnalysis, imageRecord, listImages, readImageBytes, storePhotograph } from "@/lib/server/visual-store";
import { hostedVisualWrites, requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

const DEMO_BUSINESS = new Set(["grp-generic", "vision-lab"]);

function mimeOf(bytes: Buffer) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Request not allowed" }, { status: 403 });
  const body = await request.json().catch(() => null) as { kind?: string; path?: string; sourceBusiness?: string; imageId?: string; productId?: string; draftLineId?: string } | null;
  const access = await requireBusiness(null);
  if (!access.businessId) return NextResponse.json({ error: "You do not have permission to save this photograph." }, { status: access.error || 401 });
  let bytes: Buffer | null = null;
  let name = "garment.jpg";
  let sourceBusiness: string | null = null;
  let sourceImageId: string | null = null;
  let productId = body?.productId || null;
  if (body?.kind === "upload" && typeof body.path === "string" && /^\/uploads\/[A-Za-z0-9._-]{1,180}$/.test(body.path)) {
    name = body.path.slice("/uploads/".length);
    bytes = await readFile(path.join(process.cwd(), "public", "uploads", name)).catch(() => null);
  } else if (body?.kind === "adopt" && body.sourceBusiness === access.businessId && body.imageId) {
    const current = await imageRecord(access.businessId, body.imageId);
    if (current && (!hostedVisualWrites() || current.hosted)) {
      return NextResponse.json({ imageId: current.id, url: `/api/visual-decomposition/photos/${access.businessId}/${current.id}`, sha256: current.sha256, hosted: Boolean(current.hosted), stored: current.hosted ? "supabase" : "server", jobId: null, productId: current.productId }, { headers: { "Cache-Control": "no-store" } });
    }
    const local = await readImageBytes(access.businessId, body.imageId);
    if (!local) return NextResponse.json({ error: "Photograph not found" }, { status: 404 });
    bytes = local.body;
    name = local.image.name;
    productId = productId || local.image.productId;
  } else if (body?.kind === "adopt" && body.sourceBusiness && DEMO_BUSINESS.has(body.sourceBusiness) && body.imageId) {
    const local = await readImageBytes(body.sourceBusiness, body.imageId);
    if (!local) return NextResponse.json({ error: "Photograph not found" }, { status: 404 });
    bytes = local.body;
    name = local.image.name;
    sourceBusiness = body.sourceBusiness;
    sourceImageId = body.imageId;
    productId = productId || local.image.productId;
  }
  const mime = bytes ? mimeOf(bytes) : null;
  if (!bytes || !mime) return NextResponse.json({ error: "The photograph could not be saved." }, { status: 404 });
  const saved = await storePhotograph(access.businessId, bytes, { name, type: mime }, { productId, draftLineId: body?.draftLineId || null, userId: access.userId });
  if (hostedVisualWrites() && !saved.hosted) {
    return NextResponse.json({ error: "The photograph could not be saved to the hosted store.", durable: false, hosted: false }, { status: 503 });
  }
  let donor = sourceBusiness && sourceImageId ? { businessId: sourceBusiness, imageId: sourceImageId } : null;
  if (!donor) {
    for (const businessId of Array.from(DEMO_BUSINESS)) {
      const match = (await listImages(businessId)).find(image => image.sha256 === saved.sha256);
      if (match) { donor = { businessId, imageId: match.id }; break; }
    }
  }
  const copied = donor ? await cloneFinishedAnalysis(access.businessId, saved, donor.businessId, donor.imageId) : null;
  const source = donor ? await imageRecord(donor.businessId, donor.imageId) : null;
  return NextResponse.json({
    imageId: saved.id,
    url: `/api/visual-decomposition/photos/${access.businessId}/${saved.id}`,
    sha256: saved.sha256,
    hosted: Boolean(saved.hosted),
    stored: saved.hosted ? "supabase" : "server",
    jobId: copied?.id || null,
    productId: saved.productId || source?.productId || null,
  }, { headers: { "Cache-Control": "no-store" } });
}
