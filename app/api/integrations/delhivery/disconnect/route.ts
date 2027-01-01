import { NextResponse } from "next/server";
import { disconnectDelhivery } from "@/lib/server/connection-agents/readers/delhivery";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

export async function POST() {
  try {
    const { businessId } = await owner();
    return NextResponse.json(await disconnectDelhivery(businessId));
  } catch (error) {
    return jsonError(error);
  }
}
