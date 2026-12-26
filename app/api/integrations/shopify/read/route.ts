import { NextResponse } from "next/server";
import { readNow } from "@/lib/integrations/providers/shopify";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** A full read of a large shop takes minutes. */
export const maxDuration = 300;
/** One live read-only pass over the shop. Its orders, products and stock are kept apart from Threadflo's own records. */
export async function POST() {
  try {
    const { businessId } = await owner();
    return NextResponse.json(await readNow(businessId));
  } catch (error) {
    return jsonError(error);
  }
}
