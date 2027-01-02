import { NextResponse } from "next/server";
import { readNow } from "@/lib/integrations/providers/shiprocket";
import { readForAgents } from "@/lib/server/connection-agents/readers/shiprocket";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** Reading orders and parcels can take a minute. */
export const maxDuration = 120;
/**
 * One live read-only check against the provider. Nothing is imported into Threadflo's records. Where an agent that needs parcels is
 * switched on, they are read and kept beside those records as well; otherwise nothing more is asked than before.
 */
export async function POST() {
  try {
    const { businessId } = await owner();
    return NextResponse.json((await readForAgents(businessId)) ?? (await readNow(businessId)));
  } catch (error) {
    return jsonError(error);
  }
}
