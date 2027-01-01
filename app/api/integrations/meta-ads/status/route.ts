import { NextResponse, after } from "next/server";
import { status } from "@/lib/integrations/meta-ads/meta";
import { jsonError, owner } from "@/lib/integrations/meta-ads/route-helpers";
import { readAdverts } from "@/lib/server/connection-agents/readers/meta-adverts";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const { businessId } = await owner();
    const found = await status(businessId);
    // For adverts for sold-out pieces. While that is off it asks nobody anything, and the answer here never waits for it.
    after(() => readAdverts(businessId).catch(() => console.error("[meta-adverts] not read")));
    return NextResponse.json(found);
  } catch (error) {
    return jsonError(error);
  }
}
