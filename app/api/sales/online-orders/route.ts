import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { UUID, allowedEntities, salesActor } from "@/lib/server/sales-workspace";
import { onlineOrderDetail, onlineOrders } from "@/lib/server/online-orders";

const headers = { "Cache-Control": "private, no-store" };
/** Reading only. Orders come from the last update; this never calls Shopify. */
export async function GET(request: Request) {
  try {
    const actor = await salesActor(), params = new URL(request.url).searchParams, entity = params.get("entity") || "", id = params.get("id");
    if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity)) throw new AuthError("Store not authorised.", 403);
    if (id !== null) return NextResponse.json(await onlineOrderDetail(actor, entity, id), { headers });
    const view = params.get("view") || "to_send", offset = Number(params.get("offset") || 0), few = params.get("few") === "1";
    if ((view !== "to_send" && view !== "done") || !Number.isInteger(offset) || offset < 0 || offset > 100000) throw new AuthError("Invalid order request.", 400);
    return NextResponse.json(await onlineOrders(actor, { entity, view, offset, query: (params.get("q") || "").trim().slice(0, 100), ...(few && { limit: 2 }) }), { headers });
  } catch (error) {
    return authErrorResponse(error);
  }
}
