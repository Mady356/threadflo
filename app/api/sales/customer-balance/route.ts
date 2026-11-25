import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { instrumentRoute } from "@/lib/server/performance";
import { salesDatabase, salesLocalDB } from "@/lib/server/sales-database";
import { allowedEntities, salesActor, UUID } from "@/lib/server/sales-workspace";

async function handleGET(request: Request) {
  try {
    const actor = await salesActor(), url = new URL(request.url);
    const entity = url.searchParams.get("entity") || "", customer = url.searchParams.get("customer") || "";
    const exclude = url.searchParams.get("exclude") || null;
    if (!UUID.test(entity) || !UUID.test(customer) || (exclude && !UUID.test(exclude)))
      throw new AuthError("Invalid balance request", 400);
    if (!(await allowedEntities(actor)).includes(entity)) throw new AuthError("Location not authorised", 403);
    const contact=await salesDatabase().from('customers').select('id').eq('id',customer).eq('business_group_id',actor.businessGroupId).maybeSingle();
    if(contact.error)throw new AuthError('Could not verify the customer.',503);
    if(!contact.data)throw new AuthError('Customer not found in this business.',404);
    const args = [actor.businessId, entity, customer, exclude];
    const local = salesLocalDB();
    const balance = local
      ? Number((await local.query("select sales_customer_balance($1,$2,$3,$4) balance", args)).rows[0].balance)
      : await salesDatabase().rpc("sales_customer_balance", {
          p_business: actor.businessId, p_entity: entity, p_customer: customer, p_exclude: exclude,
        }).then(({ data, error }) => {
          if (error) throw new AuthError("Customer balance unavailable. Apply migration 036.", 503);
          return Number(data || 0);
        });
    return NextResponse.json({ balance }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return error instanceof AuthError ? authErrorResponse(error) : NextResponse.json({ error: "Customer balance unavailable" }, { status: 503 });
  }
}
export const GET = instrumentRoute("sales-customer-balance", handleGET);
