import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { UUID, salesActor } from "@/lib/server/sales-workspace";
import { onlineSale } from "@/lib/server/connection-agents/online-sale";

export const dynamic = "force-dynamic";
/** A sent online order, for the screen that opens its sale. Reading only. Not found while the owner has this switched off. */
export async function GET(request: Request) {
  try {
    const actor = await salesActor(), params = new URL(request.url).searchParams, entity = params.get("entity") || "", id = params.get("id") || "";
    if (!UUID.test(entity)) throw new AuthError("Not found.", 404);
    const found = await onlineSale(actor, entity, id);
    if (!found) throw new AuthError("This order has no sale to record.", 404);
    return NextResponse.json(found, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return authErrorResponse(error);
  }
}
