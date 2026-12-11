import { AuthError } from "./auth";
import { checked, db, scope } from "./intelligence-workspace";
import type { OperationalActor } from "./operational/authz";
import { reviewedInputs } from "@/lib/intelligence/product-stock/reviewed-inputs";
import type { Policy } from "@/lib/intelligence/product-stock/profile";

export type ReviewSettings = Partial<Policy> & {
  commitments?: { recordId: string; quantity: number; arrivesOn: string | null; latestOn?: string; originalPromiseOn?: string; committedOn?: string; certainty?: string }[];
  unit?: string; monitoring?: boolean; authority?: { stock: "threadflo" | "shopify"; sales: "threadflo" | "shopify"; onlineSalesScope?: "account" };
};
type PolicyRevision = { policy_id: string; audience: string; subject: string; revision: number; effective_at: string; settings: ReviewSettings };
const ranges = { horizon: [1, 30], minSlowAge: [1, 3650], minSlowAvailable: [1, 1000000], maxSlowSold: [0, 1000000],
  safetyStock: [0, 1000000], minimum: [0, 1000000], multiple: [1, 1000000], maxSpendMinor: [1, 100000000000],
  unitCostMinor: [1, 1000000000] } as const;
const unitSpecific = ["commitments", "minSlowAvailable", "maxSlowSold", "safetyStock", "minimum", "multiple", "unitCostMinor", "currency", "maxSpendMinor"];
const money = new Set(["unitCostMinor", "currency", "maxSpendMinor"]);

export async function effectiveReviews(actor: OperationalActor, entity: string, scopes: { category?: string | null; supplier?: string | null; subject: string; unit: string }, purchase: boolean) {
  const requested = [{ audience: "branch", subject: "*" }, { audience: "category", subject: scopes.category },
    { audience: "supplier", subject: scopes.supplier }, { audience: "product", subject: scopes.subject.split("|")[0] },
    ...(scopes.subject.includes("|") ? [{ audience: "product", subject: scopes.subject }] : [])].filter(row => row.subject);
  const rows = await Promise.all(requested.map(async row => checked(await db().from("product_stock_reviews")
    .select("policy_id,audience,subject,revision,effective_at,settings").eq("business_id", actor.businessId).eq("entity_id", entity)
    .eq("audience", row.audience).eq("subject", row.subject!).order("revision", { ascending: false }).limit(1).maybeSingle()) as PolicyRevision | null));
  const settings: ReviewSettings = {};
  const sources: Record<string, { id: string; revision: number; audience: string; effectiveAt: string }> = {};
  for (const row of rows) {
    if (!row) continue;
    for (const [key, value] of Object.entries(row.settings)) {
      if (key === "unit" || (!purchase && (money.has(key) || key === "leadDays" || key === "commitments")) || (unitSpecific.includes(key) && scopes.unit !== row.settings.unit)) continue;
      Object.assign(settings, { [key]: value });
      sources[key] = { id: row.policy_id, revision: row.revision, audience: row.audience, effectiveAt: row.effective_at };
    }
  }
  return { settings, sources };
}

export async function reviewPolicy(actor: OperationalActor, entity: string, input: { audience?: unknown; subject?: unknown; revision?: unknown; settings?: unknown }) {
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Policy approval requires an owner or administrator.", 403);
  await Promise.all([scope(actor, entity, "inventory"), scope(actor, entity, "sales"), scope(actor, entity, "purchase")]);
  const audience = input.audience;
  const subject = input.subject;
  if (!["branch", "category", "supplier", "product"].includes(String(audience)) || typeof subject !== "string" || !subject.length ||
      subject.length > 200 || (audience === "branch" && subject !== "*") || !Number.isSafeInteger(input.revision) || Number(input.revision) < 0 ||
      !input.settings || typeof input.settings !== "object" || Array.isArray(input.settings)) throw new AuthError("Invalid policy revision.", 400);
  const fields = input.settings as Record<string, unknown>;
  for (const [name, value] of Object.entries(fields)) {
    const range = ranges[name as keyof typeof ranges];
    if (range && Number.isSafeInteger(value) && Number(value) >= range[0] && Number(value) <= range[1]) continue;
    if (name === "unit" && typeof value === "string" && /^[\p{L}\p{N} ._/-]{1,40}$/u.test(value)) continue;
    if (name === "leadDays" && Array.isArray(value) && value.length <= 30 && value.every(day => Number.isSafeInteger(day) && day >= 1 && day <= 365)) continue;
    if (name === "currency" && typeof value === "string" && /^[A-Z]{3}$/.test(value)) continue;
    if (name === "commitments" && audience === "product" && Array.isArray(value) &&
        value.every(row => row && typeof row === "object" && ["confirmed", "expected", "planned", "cancelled"].includes(row.certainty) &&
          Object.keys(row).every(field => ["recordId", "quantity", "arrivesOn", "latestOn", "originalPromiseOn", "committedOn", "certainty"].includes(field))) &&
        reviewedInputs({ unit: fields.unit, incomingComplete: true, incoming: value }, String(fields.unit), new Date().toISOString(), true).incoming !== null) continue;
    if (name === "monitoring" && audience === "branch" && typeof value === "boolean") continue;
    if (name === "authority" && audience === "product" && value && typeof value === "object" && !Array.isArray(value)) {
      const authority = value as Record<string, unknown>;
      if (Object.keys(authority).every(key => ["stock", "sales", "onlineSalesScope"].includes(key)) &&
          ["threadflo", "shopify"].includes(String(authority.stock)) && ["threadflo", "shopify"].includes(String(authority.sales)) &&
          (authority.onlineSalesScope === undefined || authority.onlineSalesScope === "account")) continue;
    }
    throw new AuthError("A policy setting is invalid for this scope.", 400);
  }
  if (Object.keys(fields).some(key => unitSpecific.includes(key)) && !fields.unit) throw new AuthError("Choose the unit for quantitative policy settings.", 400);
  if (fields.unitCostMinor !== undefined && !fields.currency) throw new AuthError("An approved cost needs its recorded currency.", 400);
  if (fields.unitCostMinor !== undefined && audience !== "product") throw new AuthError("Review cost for an exact product.", 400);
  if (audience === "supplier" && !checked(await db().from("external_parties").select("id").eq("id", subject).eq("business_group_id", actor.businessGroupId).maybeSingle()))
    throw new AuthError("Supplier is outside the business scope.", 403);
  if (audience === "product") {
    const local = /^[0-9a-f-]{36}(\|[a-zA-Z0-9_. -]{1,100})?$/.test(subject)
      ? checked(await db().from("products").select("id").eq("id", subject.split("|")[0]).eq("business_group_id", actor.businessGroupId).eq("current_entity_id", entity).maybeSingle()) : null;
    const channel = checked(await db().from("product_stock_policies").select("id").eq("business_id", actor.businessId).eq("entity_id", entity)
      .eq("subject", subject).is("revoked_at", null).limit(1).maybeSingle());
    if (!local && !channel) throw new AuthError("Product is outside the branch scope.", 403);
    const authority = fields.authority as ReviewSettings["authority"];
    if ((authority?.stock === "shopify" || authority?.sales === "shopify") && !channel)
      throw new AuthError("Review the exact channel mapping before choosing Shopify authority.", 422);
  }
  const result = await db().rpc("product_stock_policy_review", { p_business: actor.businessId, p_entity: entity, p_actor: actor.userId,
    p_audience: audience, p_subject: subject, p_expected: input.revision, p_settings: fields });
  if (result.error?.message?.includes("product_stock_policy_stale")) throw new AuthError("This policy changed. Reload the current revision.", 409);
  return { id: checked(result), revision: Number(input.revision) + 1 };
}

export async function currentReview(actor: OperationalActor, entity: string, audience: string, subject: string) {
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Policy review requires an owner or administrator.", 403);
  await Promise.all([scope(actor, entity, "inventory"), scope(actor, entity, "sales"), scope(actor, entity, "purchase")]);
  return checked(await db().from("product_stock_reviews").select("policy_id,audience,subject,revision,effective_at,settings")
    .eq("business_id", actor.businessId).eq("entity_id", entity).eq("audience", audience).eq("subject", subject)
    .order("revision", { ascending: false }).limit(1).maybeSingle()) as PolicyRevision | null;
}
