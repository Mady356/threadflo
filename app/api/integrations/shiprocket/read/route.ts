import { NextResponse } from "next/server";
import { readNow } from "@/lib/integrations/providers/shiprocket";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** One live read-only check against the provider. Nothing is imported into Threadflo's records. */
export async function POST() {
  try {
    const { businessId } = await owner();
    return NextResponse.json(await readNow(businessId));
  } catch (error) {
    return jsonError(error);
  }
}
