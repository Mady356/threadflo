import { AuthError } from "@/lib/server/auth";
import { allowedEntities, salesActor, UUID } from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";

/** Who may read Sales in this branch: the Sales screens' own rule, and a branch that was closed to the person stays closed. */
export async function salesCheckActor(entity: string) {
  const actor = await salesActor();
  if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity)) throw new AuthError("Store not authorised.", 403);
  // customer_master_scope refuses these to managers too, so the Sales lists do.
  const { data, error } = await salesDatabase().from("entity_access").select("permissions")
    .eq("user_id", actor.userId).eq("company_entity_id", entity);
  if (error || !data) throw new AuthError("Could not verify store access.", 503);
  if (data.some((grant) => grant.permissions?.view === false || grant.permissions?.sales_entry === false))
    throw new AuthError("Store not authorised.", 403);
  return actor;
}
