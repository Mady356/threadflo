import { NextResponse } from "next/server";
import { status } from "@/lib/integrations/providers/shiprocket";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const { businessId, userId } = await owner();
    return NextResponse.json(await status(businessId, userId));
  } catch (error) {
    return jsonError(error);
  }
}
