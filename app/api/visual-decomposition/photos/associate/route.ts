import { NextResponse } from "next/server";
import { associateImage } from "@/lib/server/visual-store";
import { requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Request not allowed" }, { status: 403 });
  const body = await request.json().catch(() => null) as { imageId?: string; productId?: string; businessId?: string } | null;
  const access = await requireBusiness(body?.businessId || null);
  if (!access.businessId) return NextResponse.json({ error: "You do not have permission to link this photograph." }, { status: access.error || 401 });
  if (!body?.imageId || !body.productId) return NextResponse.json({ error: "Choose the product before linking the photograph." }, { status: 400 });
  const image = await associateImage(access.businessId, body.imageId, body.productId);
  if (!image) return NextResponse.json({ error: "Photograph not found" }, { status: 404 });
  if (image.productId !== body.productId) return NextResponse.json({ error: "This photograph is already linked to another product." }, { status: 409 });
  return NextResponse.json({ imageId: image.id, productId: image.productId }, { headers: { "Cache-Control": "no-store" } });
}
