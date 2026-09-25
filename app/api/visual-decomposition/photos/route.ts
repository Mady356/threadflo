import { NextResponse } from "next/server";
import { storePhotograph } from "@/lib/server/visual-store";
import { hostedVisualWrites, requireBusiness, withBusinessCookie } from "@/lib/server/visual-request";

export const runtime = "nodejs";

const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Request not allowed" }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const requested = typeof form?.get("businessId") === "string" ? String(form?.get("businessId")) : null;
  const access = await requireBusiness(requested);
  if (!access.businessId) return NextResponse.json({ error: "You do not have permission to save this photograph." }, { status: access.error || 401 });
  if (!(file instanceof File) || !allowed.has(file.type)) return NextResponse.json({ error: "Choose a JPEG, PNG or WebP image." }, { status: 400 });
  if (!file.size || file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "Use an image up to 10 MB." }, { status: 413 });
  const productId = typeof form?.get("productId") === "string" ? String(form.get("productId")) : "";
  const draftLineId = typeof form?.get("draftLineId") === "string" ? String(form.get("draftLineId")) : "";
  try {
    const saved = await storePhotograph(access.businessId, Buffer.from(await file.arrayBuffer()), { name: file.name.slice(0, 160), type: file.type }, { productId: productId || null, draftLineId: draftLineId || null, userId: access.userId });
    if (hostedVisualWrites() && !saved.hosted) {
      return NextResponse.json({ error: "The photograph could not be saved to the hosted store.", durable: false, hosted: false }, { status: 503 });
    }
    const response = NextResponse.json({
      imageId: saved.id,
      url: `/api/visual-decomposition/photos/${access.businessId}/${saved.id}`,
      sha256: saved.sha256,
      durable: true,
      hosted: Boolean(saved.hosted),
      stored: saved.hosted ? "supabase" : "server",
    });
    return withBusinessCookie(response, access.businessId, access.stamp);
  } catch {
    return NextResponse.json({ error: "The photograph could not be saved." }, { status: 503 });
  }
}
