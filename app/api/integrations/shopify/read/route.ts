import { NextResponse } from "next/server";
import { readNow } from "@/lib/integrations/providers/shopify";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** A full read of a large shop takes minutes. */
export const maxDuration = 300;
/** One live read-only pass over the shop. Its orders, products and stock are kept apart from Threadflo's own records. ?only=orders is quicker, for a person who waits for orders. */
export async function POST(request: Request) {
  try {
    const { businessId } = await owner(), only = new URL(request.url).searchParams.get("only");
    return NextResponse.json(await readNow(businessId, fetch, undefined, only === "orders" ? "orders" : "all"));
  } catch (error) {
    return jsonError(error);
  }
}
