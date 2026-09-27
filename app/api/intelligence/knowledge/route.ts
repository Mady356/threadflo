import { NextResponse } from "next/server";
import { openKnowledgeStore } from "@/lib/intelligence/knowledge-runtime";
import { requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const access = await requireBusiness(url.searchParams.get("businessId"));
  if (access.error || !access.businessId) return NextResponse.json({ error: "Sign in to read product knowledge." }, { status: access.error || 401 });
  const productId = url.searchParams.get("productId") || "";
  if (!productId) return NextResponse.json({ error: "A product is required." }, { status: 400 });
  const resolved = await (await openKnowledgeStore()).resolve(access.businessId, productId, url.searchParams.get("variantId"));
  return NextResponse.json(resolved);
}
