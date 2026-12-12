/** Server side of the Shopify variant review. Owner or admin only; every read and write is scoped to the actor's business. */
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { buildReview, type ReviewData } from "@/lib/integrations/shopify/variant-review";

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
  let data = await call(requestedAccount ?? "");
  const account = requestedAccount ?? data.accounts[0] ?? null;
  if (!account) return { accounts: [], account: null, review: null, authority: data.authority };
  if (!data.accounts.includes(account)) throw new AuthError("Unknown shop.", 404);
  if (!requestedAccount) data = await call(account);
  // Active colourways, for "choose another" when the suggestion is wrong or there is none.
  const catalogue = data.catalogue.filter(t => !t.archived).map(({ id, design, colour, size, sku }) => ({ id, design, colour, size, sku }));
  return { accounts: data.accounts, account, review: buildReview(account, data), authority: data.authority, catalogue };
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
