import { NextResponse } from "next/server";
import { status } from "@/lib/integrations/meta-ads/meta";
import { jsonError, owner } from "@/lib/integrations/meta-ads/route-helpers";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const { businessId } = await owner();
    return NextResponse.json(await status(businessId));
  } catch (error) {
    return jsonError(error);
  }
}
