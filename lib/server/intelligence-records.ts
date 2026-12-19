import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { checked, db, scope, uuid, purchase } from "./intelligence-workspace";
import { purchaseTotals } from "@/lib/intelligence/workspace";
export type RecordKind = "purchase" | "product" | "sale" | "job" | "file";
export type RecordContext = {
  id: string;
  kind: RecordKind;
  label: string;
  href: string;
  detail: string;
  amount?: number;
  /** Files: processing state from the existing extraction pipeline. */
  state?: string;
  documentKind?: string;
  /** Jobs: lifecycle status, so only sent jobs offer a due-date change. */
  status?: string;
  due?: string | null;
};
const domains = {
  purchase: "purchase",
  product: "business",
  sale: "sales",
  job: "production",
  file: "purchase",
};
export async function intelligenceRecord(
  actor: OperationalActor,
  entity: string,
  kind: RecordKind,
  id: string,
): Promise<RecordContext> {
  if (!domains[kind]) throw new AuthError("Unsupported attachment type", 400);
  await scope(actor, entity, domains[kind]);
  uuid(id);
  if (kind === "file") {
    const { documentRecord } = await import("./intelligence-documents");
    return documentRecord(actor, entity, id);
  }
  if (kind === "purchase") {
    const r = await purchase(actor, id, entity);
    return {
      id,
      kind,
      label: String(r.document.h.vchr || r.document.h.bill_no || id),
      href: `/r/${id}`,
      detail: `${r.stage} · ${r.document.h.supplier_name || "Supplier on record"}`,
      amount: purchaseTotals(r.document).total,
    };
  }
  if (kind === "product") {
    const { passportAccess } = await import("./shared-passport");
    const { product } = await passportAccess(actor, id);
    if (product.current_entity_id !== entity)
      throw new AuthError("Product is not in this branch", 404);
    return {
      id,
      kind,
      label: product.title,
      href: `/more/products/${id}`,
      detail: product.metadata?.business_product_code || product.internal_code || product.barcode || "Code pending",
    };
  }
  const r = checked(
    await db()
      .from(kind === "sale" ? "sale_entries" : "production_jobs")
      .select("*")
      .eq("id", id)
      .eq("business_group_id", actor.businessGroupId)
      .eq("company_entity_id", entity)
      .neq("status", "draft").neq("status", "discarded")
      .maybeSingle(),
  );
  if (!r) throw new AuthError("Record not found in this branch", 404);
  return kind === "sale"
    ? {
        id,
        kind,
        label: r.invoice_number || id,
        href: r.sales_visit_id
          ? `/sales/record-sale?visit=${r.sales_visit_id}`
          : `/r/${id}`,
        detail: `${r.sale_date} · ${r.status} · Recorded invoice total including tax`,
        amount: r.total === null ? undefined : Number(r.total),
      }
    : {
        id,
        kind,
        label: r.workspace?.reference || id,
        href: `/production?job=${id}`,
        detail: `${r.status === "active" ? "Sent" : r.status} · Due ${r.workspace?.due || r.due_date || "not recorded"}`,
        status: r.status,
        due: r.workspace?.due || null,
      };
}
export async function intelligenceRecords(
  actor: OperationalActor,
  entity: string,
  kind: RecordKind,
  search: string,
  offset: number,
) {
  if (!domains[kind]) throw new AuthError("Unsupported attachment type", 400);
  await scope(actor, entity, domains[kind]);
  if (kind === "file")
    throw new AuthError("Choose a file from your device", 400);
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000)
    throw new AuthError("Invalid offset", 400);
  if (kind === "product") {
    const { catalogueDirectory } = await import("./item-master-catalogue");
    const url = new URL("https://threadflo.invalid/");
    url.search = new URLSearchParams({
      entity,
      q: search,
      offset: String(offset),
    }).toString();
    const v = await catalogueDirectory(actor, url);
    return {
      records: v.rows.map((r) => ({
        id: r.id,
        label: r.title,
        party: r.code,
        stage: r.status,
        kind,
      })),
      hasMore: v.next !== null,
    };
  }
  if (kind === "purchase") throw new AuthError("Use the purchase picker", 400);
  let query = db()
    .from(kind === "sale" ? "sale_entries" : "production_jobs")
    .select("*")
    .eq("business_group_id", actor.businessGroupId)
    .eq("company_entity_id", entity)
    .neq("status", "draft").neq("status", "discarded");
  if (search)
    query = query.ilike(
      kind === "sale" ? "invoice_number" : "workspace->>reference",
      `%${search.replace(/[%_\\]/g, "").slice(0, 100)}%`,
    );
  const rows = checked(await query.order("id").range(offset, offset + 39));
  return {
    records: rows.map((r) => ({
      id: r.id,
      kind,
      label:
        kind === "sale"
          ? r.invoice_number || r.id
          : r.workspace?.reference || r.id,
      party: "",
      stage: r.status,
    })),
    hasMore: rows.length === 40,
  };
}
