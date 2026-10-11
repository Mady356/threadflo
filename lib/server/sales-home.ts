import { AuthError } from "./auth";
import { salesDatabase, salesLocalDB } from "./sales-database";
import type { OperationalActor } from "./operational/authz";

export type SalesHomeQuery = {
  entity: string;
  filter: "All" | "In progress" | "Completed" | "To fulfil" | "Payment due";
  query: string;
  offset: number;
  limit: number;
};

export async function salesHomePage(actor: OperationalActor, input: SalesHomeQuery) {
  const args = {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: input.entity,
    p_filter: input.filter,
    p_query: input.query,
    p_offset: input.offset,
    p_limit: input.limit,
  };
  const local = salesLocalDB();
  if (local) {
    try {
      const result = await local.query(
        "select sales_home_page($1,$2,$3,$4,$5,$6,$7) result",
        Object.values(args),
      );
      return result.rows[0].result;
    } catch {
      throw new AuthError("Sales home migration 059 is required", 503);
    }
  }
  const { data, error } = await salesDatabase().rpc("sales_home_page", args);
  if (error || !data)
    throw new AuthError("Sales home is unavailable. Apply migration 059.", 503);
  return data;
}
