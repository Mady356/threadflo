import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError } from "@/lib/server/auth";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { productionAccess } from "@/lib/server/production-workspace";
import { allowedEntities } from "@/lib/server/sales-workspace";
import { assertOperationRole, type OperationalActor } from "@/lib/server/operational/authz";
import type { ProductionOrder } from "@/lib/production/orders";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
import { productionOrderFrom, purchaseFrom, salesOrderFrom } from "./hand-over";
import { isRecord, PART_OF, type ItemRow } from "./model";
import { partsFor } from "./server";

/** Where to go, and for an order, what the form starts with. */
export type Finish = { href: string; order?: SalesOrder; plan?: ProductionOrder };
const DB = () => createSupabaseAdminClient() as any;
const got = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw new AuthError("This could not be opened. Nothing was made. Try again.", 503); return r.data as T; };
/** The same branch checks the forms make. Replaced in tests. */
export const branchChecks = {
  purchase: (db: any, a: OperationalActor, entity: string) => assertCaptureAccess(db, a, entity, "invoice"),
  sales: async (_: any, a: OperationalActor, entity: string) => { assertOperationRole(a.role, "sale"); if (!(await allowedEntities(a)).includes(entity)) throw new AuthError("You do not have access to this branch.", 403); },
  production: async (_: any, a: OperationalActor, entity: string) => { await productionAccess(a, entity, "save"); },
};
const last10 = (phone: string | null) => (phone ?? "").replace(/\D/g, "").slice(-10);

/**
 * Starts a purchase, a sales order or a production order from a record this person approved. A purchase is saved as their
 * own draft. The two orders are only handed to the form: a person looks, fills the gaps and saves. Nothing is posted.
 */
export async function finishRecord(actor: OperationalActor, id: string, entity: string, db = DB(), check = branchChecks): Promise<Finish> {
  if (![id, entity].every((v) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v))) throw new AuthError("Choose a branch, then try again.", 400);
  const mine = { business_id: actor.businessId, user_id: actor.userId, id }, item = got<ItemRow | null>(await db.from("whatsapp_items").select("id,kind,status,person,phone,design_id,said_at,data").match(mine).maybeSingle());
  if (!item || !isRecord(item.kind) || item.status !== "approved") throw new AuthError("Approve this first.", 409);
  const part = PART_OF[item.kind]; if (!(await partsFor(actor.businessId, db))[part]) throw new AuthError("This part is off for your shop.", 409);
  await check[part](db, actor, entity);

  if (item.kind === "purchase") {
    const href = `/purchase/purchase-entry?draft=${id}`; if (item.data.placed) return { href };
    const [entities, locations, named] = await Promise.all([db.from("company_entities").select("id,gstin,default_godown_id,reporting_timezone").eq("id", entity), db.from("inventory_locations").select("id,company_entity_id").eq("company_entity_id", entity),
      db.from("external_parties").select("id,name").eq("business_group_id", actor.businessGroupId).in("party_type", ["supplier", "manufacturer"]).ilike("name", item.person.trim().replace(/[\\%_]/g, "\\$&")).limit(2)]);
    const suppliers = got<{ id: string; name: string }[]>(named), doc = purchaseFrom(item, { companyEntities: got(entities), locations: got(locations), activeEntityId: entity, activeUser: { id: actor.userId } }, suppliers.length === 1 ? suppliers[0] : null);
    // The browser looks for the draft under the group, the person and the branch. An existing one may hold their edits.
    const key = `threadflo:draft:v1:${actor.businessGroupId}:${actor.userId}:${entity}:pe:${id}`, there = got(await db.from("voucher_drafts").select("draft_key").match({ business_id: actor.businessId, user_id: actor.userId, draft_key: key }).maybeSingle());
    if (!there) got(await db.rpc("save_voucher_draft", { p_business_id: actor.businessId, p_user_id: actor.userId, p_key: key, p_saved_at: Date.now(), p_document: doc }));
    got(await db.from("whatsapp_items").update({ data: { ...item.data, placed: true } }).match(mine).select("id"));
    return { href };
  }
  const design = item.design_id ? got<{ name: string } | null>(await db.from("whatsapp_designs").select("name").match({ business_id: actor.businessId, id: item.design_id }).maybeSingle())?.name ?? null : null;
  const table = item.kind === "order" ? "sales_orders" : "production_orders", made = got<{ company_entity_id: string } | null>(await db.from(table).select("company_entity_id").match({ business_id: actor.businessId, id }).maybeSingle());
  if (item.kind === "job") return made ? { href: `/production?section=orders&entity=${made.company_entity_id}&order=${id}` } : { href: `/production?section=orders&entity=${entity}&fromWhatsapp=${id}`, plan: productionOrderFrom(item, entity, design) };
  if (made) return { href: `/sales/orders?id=${id}` };
  // Only a phone number that matches one customer fills the customer in. A name alone could be somebody else.
  const phone = last10(item.phone), same = phone.length === 10 ? got<{ id: string; name: string | null; phone: string | null }[]>(await db.from("customers").select("id,name,phone").eq("business_group_id", actor.businessGroupId).ilike("phone", `%${phone.split("").join("%")}`).limit(20)).filter((c) => last10(c.phone) === phone) : [];
  const customer = same.length === 1 && same[0].name ? { id: same[0].id, name: same[0].name, phone: same[0].phone ?? "" } : null;
  return { href: `/sales/orders?new=1&fromWhatsapp=${id}`, order: salesOrderFrom(item, entity, design, customer) };
}
