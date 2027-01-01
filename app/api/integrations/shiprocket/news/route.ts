import { NextResponse } from "next/server";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";
import { makeNewsToken } from "@/lib/server/connection-agents/courier-news";

/** Makes the address for Shiprocket's parcel news and its token, or a new token. The token is in this one answer and nowhere else. */
export async function POST() {
  try {
    const { businessId } = await owner();
    return NextResponse.json(await makeNewsToken(businessId), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
