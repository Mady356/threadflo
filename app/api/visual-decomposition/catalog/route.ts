import { NextResponse } from "next/server";
import { catalog, catalogUsesHostedStore } from "@/lib/server/visual-store";
import { requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

export async function GET() {
  const access = await requireBusiness();
  if (!access.businessId) return NextResponse.json({ masters: [] }, { headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ masters: await catalog(access.businessId), hosted: await catalogUsesHostedStore(access.businessId) }, { headers: { "Cache-Control": "no-store" } });
}
