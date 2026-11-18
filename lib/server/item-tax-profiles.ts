import { AuthError } from "./auth";
import { passportAccess } from "./shared-passport";
import { salesDatabase } from "./sales-database";
import { classificationIssue, productForms, validTaxDate, type TaxProfile } from "@/lib/tax/classification";
import type { OperationalActor } from "./operational/authz";

export async function loadTaxProfiles(group: string, ids: string[], through?: string) {
  const grouped = new Map<string, TaxProfile[]>();
  if (!ids.length) return grouped;
  let query = salesDatabase().from("item_tax_profiles").select("item_master_id,profile")
    .eq("business_group_id", group).in("item_master_id", [...new Set(ids)]);
  if (through) query = query.lte("effective_from", through);
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1000);
  if (error || data?.length === 1000) throw new AuthError("Could not load reviewed GST profiles. Check migration 087 or ask an administrator.", 503);
  for (const row of data ?? []) {
    const versions = grouped.get(row.item_master_id) || [];
    versions.push(row.profile as TaxProfile);
    grouped.set(row.item_master_id, versions);
  }
  return grouped;
}

export async function taxProfileAccess(actor: OperationalActor, productId: string) {
  const access = await passportAccess(actor, productId);
  const db = salesDatabase();
  const { data: product, error } = await db.from("products").select("item_master_id,category")
    .eq("business_group_id", actor.businessGroupId).eq("id", productId).maybeSingle();
  if (error) throw new AuthError("Could not verify the linked item.", 503);
  const itemId = product ? String(product.item_master_id || productId) : undefined;
  return { itemId, canReview: Boolean(itemId && access.canEdit && ["owner", "admin", "manager"].includes(actor.role)), category: String(product?.category || "") };
}

export function reviewTaxProfile(input: Record<string, unknown>, reviewer: string): TaxProfile {
  const str = (key: string) => typeof input[key] === "string" ? input[key].trim() : "";
  const choice = <T extends string>(key: string, options: readonly T[]): T => {
    const value = str(key) as T;
    if (!options.includes(value)) throw new AuthError("Select the documented product attributes and tax treatment.", 400);
    return value;
  };
  const profile: TaxProfile = {
    id: str("id"), effectiveFrom: str("effectiveFrom"), status: choice("status", ["approved", "needs review", "suggested", "unreviewed"]),
    hsn: str("hsn"), description: str("description"), category: str("category"),
    form: choice("form", productForms), construction: choice("construction", ["", "woven", "knitted", "crocheted", "other"]),
    fibre: str("fibre"), rule: choice("rule", ["apparel", "fixed"]), treatment: choice("treatment", ["standard", "nil", "exempt", "zero rated", "reverse charge"]),
    rate: typeof input.rate === "number" && Number.isFinite(input.rate) ? input.rate : undefined,
    source: choice("source", ["manual", "supplier invoice", "ERP import", "approved rule suggestion"]),
    reference: str("reference"), evidence: str("evidence"), reviewedBy: reviewer, reviewedAt: new Date().toISOString(),
  };
  if (!validTaxDate(profile.effectiveFrom) || profile.effectiveFrom < "2017-07-01" || Object.values(profile).some(value => typeof value === "string" && value.length > 700))
    throw new AuthError("Check the effective date and keep the evidence under 700 characters.", 400);
  const issue = classificationIssue(profile);
  if (profile.status === "approved" && issue) throw new AuthError(issue, 400);
  if (!profile.evidence) throw new AuthError("Record the reason and supporting evidence for this review.", 400);
  return profile;
}
