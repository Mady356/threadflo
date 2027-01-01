import { NextResponse } from "next/server";
import { refreshDelhivery } from "@/lib/server/connection-agents/readers/delhivery";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** Where the shop follows its parcels, up to 10 tracking reads are made. */
export const maxDuration = 120;
/** One live read-only check against the provider. Nothing is imported into Threadflo's records unless the shop switched on something that follows its parcels. */
export async function POST() {
  try {
    const { businessId } = await owner();
    return NextResponse.json(await refreshDelhivery(businessId));
  } catch (error) {
    return jsonError(error);
  }
}
