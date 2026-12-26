/** Server side of the Shopify variant review. Owner or admin only; every read and write is scoped to the actor's business. */
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { buildReview, SECTIONS, type Review, type ReviewData, type Section } from "@/lib/integrations/shopify/variant-review";

const PROVIDER = "shopify";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCOUNT = /^[A-Za-z0-9_.:/\-]{1,200}$/;

export function requireOwner(actor: OperationalActor) {
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Only an owner or admin can confirm Shopify variants.", 403);
}

const rpcError = (message: string) => {
  if (/access_denied/.test(message)) return new AuthError("Only an owner or admin can confirm Shopify variants.", 403);
  if (/operation_reused/.test(message)) return new AuthError("This save was already used for a different change. Reload and try again.", 409);
  if (/invalid_request/.test(message)) return new AuthError("That change could not be read. Reload and try again.", 400);
  return new AuthError("Shopify variants are unavailable. Please retry.", 503);
};

export async function readReview(actor: OperationalActor, requestedAccount: string | null) {
  requireOwner(actor);
  if (requestedAccount && !ACCOUNT.test(requestedAccount)) throw new AuthError("Unknown shop.", 400);
  const db = createSupabaseAdminClient();
  const call = async (account: string) => {
    const { data, error } = await db.rpc("channel_variant_review_data", { p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_provider: PROVIDER, p_account: account });
    if (error) throw rpcError(error.message);
    return data as ReviewData;
  };
  // The shop that is connected now, not one connected before it whose items are still here.
  const connected = requestedAccount ? null : await db.from("provider_connections").select("account_id").eq("business_id", actor.businessId).eq("provider", PROVIDER).maybeSingle();
  if (connected?.error) throw rpcError(connected.error.message);
  const wanted = requestedAccount ?? (connected?.data as { account_id: string } | null)?.account_id ?? null;
  let data = await call(wanted ?? "");
  const account = wanted ?? data.accounts[0] ?? null;
  if (requestedAccount && !data.accounts.includes(requestedAccount)) throw new AuthError("Unknown shop.", 404);
  if (!account || !data.accounts.includes(account)) return { accounts: data.accounts, account: null, review: null, authority: data.authority };
  if (!wanted) data = await call(account);
  // Active colourways, for "choose another" when the suggestion is wrong or there is none.
  const catalogue = data.catalogue.filter(t => !t.archived).map(({ id, design, colour, size, sku }) => ({ id, design, colour, size, sku }));
  return { accounts: data.accounts, account, review: onSale(account, data, await offSale(db, actor, account)), authority: data.authority, catalogue };
}

/** Archived and draft products, once stock is read. Nobody can buy them, so they are not put in front of the owner to decide. */
async function offSale(db: ReturnType<typeof createSupabaseAdminClient>, actor: OperationalActor, account: string) {
  if (!shopifyCommerceEnabled()) return new Set<string>();
  const { data, error } = await db.rpc("channel_stock_matches", { p_business: actor.businessId, p_account: account });
  if (error) throw rpcError(error.message);
  return new Set((data as { offSale: string[] }).offSale);
}
function onSale(account: string, data: ReviewData, off: Set<string>): Review {
  if (!off.size) return buildReview(account, data);
  // Left out before anything is suggested, or an old listing with the same SKU would make the one on sale look doubtful.
  const mapped = new Set(data.mappings.map(m => m.variant)), review = buildReview(account, { ...data, observations: data.observations.filter(o => !off.has(o.id) || mapped.has(o.id)) });
  const items = review.items.filter(item => !off.has(item.variant) || item.section === "confirmed" || item.section === "rejected");
  return { ...review, items, counts: Object.fromEntries(SECTIONS.map(s => [s, items.filter(i => i.section === s).length])) as Record<Section, number> };
}

type Item = { variant: string; action: "confirm" | "reject" | "unlink"; product?: string; fingerprint: string; revision: number; reason?: string };

export function parseDecision(body: unknown): { operationId: string; account: string; items: Item[] } {
  const b = body as Record<string, unknown>;
  if (!b || typeof b !== "object" || !UUID.test(String(b.operationId)) || !ACCOUNT.test(String(b.account)) || !Array.isArray(b.items) || !b.items.length || b.items.length > 500)
    throw new AuthError("That change could not be read. Reload and try again.", 400);
  const items = b.items.map((raw): Item => {
    const i = raw as Record<string, unknown>;
    if (typeof i?.variant !== "string" || !i.variant || i.variant.length > 200 || !["confirm", "reject", "unlink"].includes(String(i.action))
      || typeof i.fingerprint !== "string" || !/^[0-9a-f]{32}$/.test(i.fingerprint) || !Number.isInteger(i.revision) || Number(i.revision) < 0
      || (i.action === "confirm" && !UUID.test(String(i.product))) || (i.reason != null && (typeof i.reason !== "string" || i.reason.length > 300)))
      throw new AuthError("That change could not be read. Reload and try again.", 400);
    return { variant: i.variant, action: i.action as Item["action"], ...(i.action === "confirm" ? { product: String(i.product) } : {}), fingerprint: i.fingerprint, revision: Number(i.revision), ...(i.reason ? { reason: String(i.reason) } : {}) };
  });
  if (new Set(items.map(i => i.variant)).size !== items.length) throw new AuthError("Each Shopify variant can appear once per save.", 400);
  return { operationId: String(b.operationId), account: String(b.account), items };
}

export async function decide(actor: OperationalActor, body: unknown) {
  requireOwner(actor);
  const { operationId, account, items } = parseDecision(body);
  const { data, error } = await createSupabaseAdminClient().rpc("decide_channel_variant_mappings", {
    p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_operation: operationId, p_provider: PROVIDER, p_account: account, p_items: items,
  });
  if (error) throw rpcError(error.message);
  return data as { operationId: string; applied: number; replayed?: boolean; results: Array<{ variant: string; outcome: string; revision: number | null }> };
}

export async function setAuthority(actor: OperationalActor, body: unknown) {
  requireOwner(actor);
  const b = body as Record<string, unknown>;
  if (!b || !["threadflo", "shopify"].includes(String(b.source)) || (b.location != null && !UUID.test(String(b.location)))
    || (b.source === "shopify" && !ACCOUNT.test(String(b.account))))
    throw new AuthError("That change could not be read. Reload and try again.", 400);
  const { data, error } = await createSupabaseAdminClient().rpc("set_channel_stock_authority", {
    p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_location: b.location ?? null,
    p_source: b.source === "shopify" ? "provider_account" : "threadflo", p_provider: b.source === "shopify" ? PROVIDER : null,
    p_account: b.source === "shopify" ? String(b.account) : null, p_fallback: b.fallback === true, p_max_age_ms: null,
  });
  if (error) throw rpcError(error.message);
  return data;
}
