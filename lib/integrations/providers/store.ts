/**
 * Stored Shopify, Razorpay, Delhivery and Shiprocket connections (read-only use). Service role only; tokens are AES-GCM ciphertext.
 * Nothing here calls a provider.
 */
import { cookies } from "next/headers";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret, generateOAuthState, keyFromEnv } from "@/lib/integrations/accounting/crypto";
import { assertOAuthContext, assertOAuthStateMatch } from "@/lib/integrations/accounting/providers/zoho-books/oauth-state";

export type Provider = "shopify" | "razorpay" | "delhivery" | "shiprocket";
/** Stored instead of a read scope for couriers whose tokens could also book, so none is mistaken for read-only. */
export const UNSCOPED_TOKEN = "unscoped_token";
export class ProviderError extends Error {
  constructor(message: string, readonly code: string, readonly status = 400) { super(message); }
}
export type Row = {
  business_id: string; provider: Provider; connected_by: string | null; account_id: string; account_name: string | null;
  access_ciphertext: string; refresh_ciphertext: string | null; access_expires_at: string | null; refresh_expires_at: string | null;
  granted_scope: string[]; last_read_at: string | null; last_read_summary: Record<string, unknown> | null; last_error: string | null;
  created_at: string; updated_at: string;
};
export const tokenKey = () => keyFromEnv(process.env.PROVIDER_TOKEN_ENCRYPTION_KEY);
export const storageReady = () => Boolean(tokenKey()) && hasSupabaseAdminClient();
const table = () => createSupabaseAdminClient().from("provider_connections");

export async function loadRow(businessId: string, provider: Provider): Promise<Row | null> {
  const { data, error } = await table().select("*").eq("business_id", businessId).eq("provider", provider).maybeSingle();
  if (error) throw new ProviderError("Could not load the connection", "storage_error", 500);
  return (data as Row | null) ?? null;
}
export async function saveRow(row: Partial<Row> & Pick<Row, "business_id" | "provider">) {
  const { error } = await table().upsert({ ...row, updated_at: new Date().toISOString() });
  if (error) throw new ProviderError("Could not save the connection", "storage_error", 500);
}
/** `only`: change nothing unless this is still the same sign-in. A slow read must not write over a connection made after it began. */
export async function patchRow(businessId: string, provider: Provider, patch: Partial<Row>, only?: Pick<Row, "account_id" | "created_at">) {
  let change = table().update({ ...patch, updated_at: new Date().toISOString() }).eq("business_id", businessId).eq("provider", provider);
  if (only) change = change.eq("account_id", only.account_id).eq("created_at", only.created_at);
  const { error } = await change;
  if (error) throw new ProviderError("Could not update the connection", "storage_error", 500);
}
/** Connections nothing has touched since `before`, the one left alone the longest first. `only`: of these businesses. Named columns: the row also holds the tokens. */
export async function quietRows(provider: Provider, before: string, only?: string[]) {
  let query = table().select("business_id,granted_scope,last_read_summary,last_error").eq("provider", provider).lt("updated_at", before);
  if (only) query = query.in("business_id", only);
  const { data, error } = await query.order("updated_at").limit(500);
  if (error) throw new ProviderError("Could not list the connections", "storage_error", 500);
  return data as Pick<Row, "business_id" | "granted_scope" | "last_read_summary" | "last_error">[];
}
export async function deleteRow(businessId: string, provider: Provider) {
  const { error } = await table().delete().eq("business_id", businessId).eq("provider", provider);
  if (error) throw new ProviderError("Could not delete the connection", "storage_error", 500);
}
export const seal = (value: string) => encryptSecret(value, tokenKey());
export const open = (value: string) => decryptSecret(value, tokenKey());

// ---- OAuth state: a random value in an httpOnly cookie, bound to the business, user and (for Shopify) the shop ----
const STATE_TTL_SECONDS = 15 * 60;
const cookieName = (provider: Provider) => `threadflo_${provider}_oauth`;
export async function beginState(provider: Provider, businessId: string, userId: string, extra = "") {
  const state = generateOAuthState();
  (await cookies()).set(cookieName(provider), [state, businessId, userId, extra].join("|"), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: STATE_TTL_SECONDS,
  });
  return state;
}
/** Verifies and consumes the state. Returns the value bound at the start (the shop, for Shopify). */
export async function finishState(provider: Provider, state: string | null, current: { businessId: string; userId: string }) {
  const jar = await cookies();
  const [expected = "", businessId = "", userId = "", extra = ""] = (jar.get(cookieName(provider))?.value ?? "").split("|");
  jar.delete(cookieName(provider));
  assertOAuthStateMatch(expected, state);
  assertOAuthContext({ businessId, userId }, current);
  return extra;
}

/** What the Connections screens may show. Never includes a token. */
export function publicConnection(row: Row, userId?: string) {
  return {
    accountId: row.account_id, accountName: row.account_name, scopes: row.granted_scope, connectedAt: row.created_at,
    connectedByYou: Boolean(userId && row.connected_by === userId), lastReadAt: row.last_read_at, lastRead: row.last_read_summary, lastError: row.last_error,
  };
}
export type ProviderSummary = { state: "unavailable" | "not_connected" | "connected" | "attention"; accountName?: string | null };
export async function summaryFor(businessId: string, provider: Provider, configured: boolean): Promise<ProviderSummary> {
  if (!configured || !storageReady()) return { state: "unavailable" };
  const row = await loadRow(businessId, provider);
  if (!row) return { state: "not_connected" };
  const signInEnded = Boolean(row.access_expires_at && !row.refresh_ciphertext && Date.parse(row.access_expires_at) <= Date.now());
  return { state: row.last_error || signInEnded ? "attention" : "connected", accountName: row.account_name || row.account_id };
}
