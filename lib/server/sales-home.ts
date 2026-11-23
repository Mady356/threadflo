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

export async function salesInvoiceIndex(
  actor: OperationalActor,
  input: Omit<SalesHomeQuery, "filter"> & {
    filter: "All" | "Outstanding" | "Paid";
  },
) {
  const args = {
    p_actor: actor.userId,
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
    const result = await local.query(
      "select sales_v2_invoice_index($1,$2,$3,$4,$5,$6,$7,$8) result",
      Object.values(args),
    );
    return result.rows[0].result;
  }
  const { data, error } = await salesDatabase().rpc(
    "sales_v2_invoice_index",
    args,
  );
  if (error || !data)
    throw new AuthError(
      "Invoice history is unavailable. The Sales V2 invoice-index migration is required.",
      503,
    );
  return data;
}

export async function salesHomePage(
  actor: OperationalActor,
  input: SalesHomeQuery,
) {
  const args = {
    p_actor: actor.userId,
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
        "select sales_home_page_for_actor($1,$2,$3,$4,$5,$6,$7,$8) result",
        Object.values(args),
      );
      return result.rows[0].result;
    } catch {
      throw new AuthError("Sales home migration 088 is required", 503);
    }
  }
  const { data, error } = await salesDatabase().rpc(
    "sales_home_page_for_actor",
    args,
  );
  if (error || !data)
    throw new AuthError("Sales home is unavailable. Apply migration 088.", 503);
  return data;
}
