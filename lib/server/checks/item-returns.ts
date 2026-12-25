import { itemReturns, returnsWindowStart, type ReturnedLine } from "@/lib/app-checks/item-returns";
import { AuthError } from "@/lib/server/auth";
import { salesDatabase } from "@/lib/server/sales-database";
import { passportAccess } from "@/lib/server/shared-passport";
import type { CheckReader } from "./index";
import { everyRow, rowsForIds } from "./rows";
import { salesCheckActor } from "./sales-scope";

type Product = { id: string; parent_product_id: string | null; family: string | null; colour: string | null; size: string | null };
type Line = {
  id: string; product_id: string; quantity: number; returned: number; unit: string | null; colour: string | null; size: string | null;
  sales_visits: { sale_date: string | null; customer: string | null };
};
type Resolution = { id: string; line_id: string; event_id: string; return_id: string | null; quantity: number; created_at: string };

const family = (row: Pick<Product, "id" | "parent_product_id" | "family">) => row.family || row.parent_product_id || row.id;

export const itemReturnsCheck: CheckReader = async ({ entity, params }) => {
  // Sales counts need Sales access, and the item needs the item page's own access.
  const actor = await salesCheckActor(entity);
  const { product } = await passportAccess(actor, params.get("product") || "");
  if (product.current_entity_id !== entity) throw new AuthError("Item not found in this branch.", 404);
  const root = family({ id: product.id, parent_product_id: product.parent_product_id, family: product.metadata?.catalogue_family_id || null });
  if (!/^[0-9a-f-]{36}$/i.test(root)) return null;
  const db = salesDatabase(), start = returnsWindowStart();
  const products = await everyRow<Product>((from, to) => db.from("products")
    .select("id,parent_product_id,family:metadata->>catalogue_family_id,colour:metadata->>colour,size:metadata->>size")
    .eq("business_group_id", actor.businessGroupId).eq("current_entity_id", entity)
    .or(`id.eq.${root},parent_product_id.eq.${root},metadata->>catalogue_family_id.eq.${root}`)
    .order("id").range(from, to), 200);
  const variants = new Map((products || []).filter((row) => family(row) === root).map((row) => [row.id, row]));
  if (!variants.size) return null;
  const ids = [...variants.keys()];
  const [lines, older] = await Promise.all([
    rowsForIds<Line>(ids, (part, from, to) => db.from("sales_visit_lines")
      .select("id,product_id,quantity,returned,unit:snapshot->>unit,colour:snapshot->>pieceColour,size:snapshot->>pieceSize,"
        + "sales_visits!sales_visit_lines_visit_id_fkey!inner(sale_date:document->document->h->>date,customer:document->document->h->>customer_name)")
      .in("product_id", part)
      .eq("sales_visits.business_id", actor.businessId).eq("sales_visits.business_group_id", actor.businessGroupId)
      .eq("sales_visits.company_entity_id", entity).eq("sales_visits.status", "confirmed")
      // Confirming a sale touches the visit, so no sale dated in the window is missed. The exact date is checked after.
      .gte("sales_visits.updated_at", `${start}T00:00:00+05:30`)
      .order("id").range(from, to), 3000),
    // Sales from before this workspace have no line to match a return to.
    rowsForIds<{ id: string }>(ids, (part, from, to) => db.from("sale_line_items")
      .select("id,sale_entries!inner(id)").in("product_id", part)
      .eq("sale_entries.business_group_id", actor.businessGroupId).eq("sale_entries.company_entity_id", entity)
      .is("sale_entries.sales_visit_id", null).in("sale_entries.status", ["confirmed", "returned"])
      .gte("sale_entries.sale_date", start).order("id").range(from, to), 0),
  ]);
  if (!lines?.length || !older) return null;
  const back = lines.filter((line) => Number(line.returned) > 0).map((line) => line.id);
  if (!back.length) return null;
  const resolutions = await rowsForIds<Resolution>(back, (part, from, to) => db.from("sales_return_resolutions")
    .select("id,line_id,event_id,return_id,quantity,created_at").in("line_id", part).order("id").range(from, to), 1000);
  if (!resolutions) return null;
  const [returns, documents] = await Promise.all([
    rowsForIds<{ id: string; reason: string | null; status: string }>([...new Set(resolutions.flatMap((row) => row.return_id || []))], (part, from, to) =>
      db.from("sales_returns").select("id,reason,status").eq("business_group_id", actor.businessGroupId).in("id", part).order("id").range(from, to), 1000),
    rowsForIds<{ event_id: string; reference: string }>([...new Set(resolutions.map((row) => row.event_id))], (part, from, to) =>
      db.from("sales_return_documents").select("event_id,reference").eq("business_id", actor.businessId).eq("company_entity_id", entity)
        .in("event_id", part).order("event_id").range(from, to), 1000),
  ]);
  if (!returns || !documents) return null;
  const source = new Map(returns.map((row) => [row.id, row])), reference = new Map(documents.map((row) => [row.event_id, row.reference]));
  return itemReturns({
    business: actor.businessId, item: root,
    // A line without a unit is pieces, as it is where the sale takes stock.
    lines: lines.map((line) => ({
      id: line.id, saleDate: line.sales_visits.sale_date || "", unit: line.unit || "pcs", quantity: Number(line.quantity), returned: Number(line.returned),
      colour: line.colour || variants.get(line.product_id)?.colour || null, size: line.size || variants.get(line.product_id)?.size || null,
      customer: line.sales_visits.customer,
    })),
    returns: resolutions.map((row): ReturnedLine => ({
      id: row.id, lineId: row.line_id, quantity: Number(row.quantity), status: source.get(row.return_id || "")?.status || "",
      reason: source.get(row.return_id || "")?.reason ?? null, reference: reference.get(row.event_id) || null, at: row.created_at,
    })),
  });
};
