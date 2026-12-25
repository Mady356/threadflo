import { alterationGroups } from "@/lib/app-checks/alterations";
import { AuthError } from "@/lib/server/auth";
import { salesDatabase } from "@/lib/server/sales-database";
import { UUID } from "@/lib/server/sales-workspace";
import type { CheckReader } from "./index";
import { rowsForIds } from "./rows";
import { salesCheckActor } from "./sales-scope";

type Custody = { id: string; order_id: string; stage: string; revision: number };
const MOST = 200;

/** Dates for the alterations the person already has on the screen, and only those. */
export const alterationsCheck: CheckReader = async ({ entity, params }) => {
  const actor = await salesCheckActor(entity);
  const ids = [...new Set((params.get("ids") || "").split(",").filter(Boolean))];
  if (!ids.length || ids.length > MOST) return null;
  if (!ids.every((id) => UUID.test(id))) throw new AuthError("Choose saved alterations.", 400);
  const db = salesDatabase();
  const custody = await rowsForIds<Custody>(ids, (part, from, to) => db.from("sales_customer_custody").select("id,order_id,stage,revision")
    .eq("business_id", actor.businessId).eq("business_group_id", actor.businessGroupId).eq("company_entity_id", entity)
    .in("id", part).order("id").range(from, to), MOST);
  // A row that cannot be read would leave the groups incomplete.
  if (custody?.length !== ids.length) return null;
  const orders = await rowsForIds<{ id: string; promised: string | null }>([...new Set(custody.map((row) => row.order_id))], (part, from, to) =>
    db.from("sales_orders").select("id,promised:document->>neededBy")
      .eq("business_id", actor.businessId).eq("business_group_id", actor.businessGroupId).eq("company_entity_id", entity)
      .in("id", part).order("id").range(from, to), MOST);
  if (!orders) return null;
  const promised = new Map(orders.map((row) => [row.id, row.promised]));
  if (custody.some((row) => !promised.has(row.order_id))) return null;
  return alterationGroups(custody.map((row) => ({
    id: row.id, revision: row.revision, orderId: row.order_id, stage: row.stage, promisedOn: promised.get(row.order_id) || null,
  })));
};
