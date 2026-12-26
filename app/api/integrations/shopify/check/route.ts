import { NextResponse } from "next/server";
import { jsonError } from "@/lib/integrations/providers/route-helpers";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { checkOrders } from "@/lib/server/online-order-check";

export const dynamic = "force-dynamic";
/** A day of several hundred orders takes a minute or two to come. */
export const maxDuration = 180;
/** One day's orders, Threadflo's beside Shopify's, for an owner or admin. It asks Shopify and changes nothing on either side. */
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    return NextResponse.json(await checkOrders(actor, new URL(request.url).searchParams.get("day") || ""), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
