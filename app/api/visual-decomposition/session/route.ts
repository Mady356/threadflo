import { NextResponse } from "next/server";
import { requireBusiness, withBusinessCookie } from "@/lib/server/visual-request";
import { supabaseWritesEnabled } from "@/lib/server/visual-store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { businessId?: string } | null;
  const access = await requireBusiness(body?.businessId || null);
  if (!access.businessId) return NextResponse.json({ error: "You do not have permission to use this workflow." }, { status: access.error || 401 });
  const response = NextResponse.json({ businessId: access.businessId, hosted: supabaseWritesEnabled() }, { headers: { "Cache-Control": "no-store" } });
  return withBusinessCookie(response, access.businessId, true);
}
