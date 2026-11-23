import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      customer = params.get("customer") || "";
    if (!UUID.test(entity) || !UUID.test(customer))
      throw new AuthError("Choose a customer and store.", 400);
    if (!(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Store not authorised.", 403);
    const contact=await salesDatabase().from('customers').select('id').eq('id',customer).eq('business_group_id',actor.businessGroupId).maybeSingle();
    if(contact.error)throw new AuthError('Could not verify the selected customer.',503);
    if(!contact.data)throw new AuthError('Customer not available in this business.',404);
    const result = await salesDatabase().rpc("sales_v2_customer_credits", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_actor: actor.userId,
      p_customer: customer,
    });
    if (result.error || result.data?.version !== 1)
      throw new AuthError(
        "Customer credit is unavailable. No credit has been applied.",
        503,
      );
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    return authErrorResponse(e);
  }
}
