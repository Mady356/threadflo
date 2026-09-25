import { NextResponse } from "next/server";
import { readImageBytes } from "@/lib/server/visual-store";
import { requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ businessId: string; imageId: string }> }) {
  const { businessId, imageId } = await params;
  const access = await requireBusiness(businessId);
  if (!access.businessId || access.businessId !== businessId) return NextResponse.json({ error: "Photograph not found" }, { status: 404 });
  const image = await readImageBytes(businessId, imageId);
  if (!image) return NextResponse.json({ error: "Photograph not found" }, { status: 404 });
  return new NextResponse(new Uint8Array(image.body), { headers: { "Content-Type": image.image.mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
}
