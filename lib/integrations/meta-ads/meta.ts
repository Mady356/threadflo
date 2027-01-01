/**
 * Meta Ads (read-only) for merchants: Facebook Login for Business with ads_read only.
 * Threadflo never creates, edits or pauses anything in Meta. The only write call is
 * DELETE /me/permissions, which revokes Threadflo's own grant on disconnect.
 */
import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret, generateOAuthState, keyFromEnv } from "@/lib/integrations/accounting/crypto";
import { assertOAuthContext, assertOAuthStateMatch } from "@/lib/integrations/accounting/providers/zoho-books/oauth-state";

export const META_GRAPH_VERSION = "v27.0";
export const META_GRAPH = "https://graph.facebook.com";
/** Anything granted outside this list is refused and the grant revoked. */
export const META_ALLOWED_PERMISSIONS = ["ads_read", "public_profile"];
const STATE_COOKIE = "threadflo_meta_oauth";
const STATE_TTL_SECONDS = 15 * 60;

export class MetaAdsError extends Error {
  constructor(message: string, readonly code: string, readonly status = 400) { super(message); }
}

export function metaConfig() {
  const appId = process.env.META_APP_ID?.trim() ?? "";
  const appSecret = process.env.META_APP_SECRET?.trim() ?? "";
  const configId = process.env.META_LOGIN_CONFIG_ID?.trim() ?? "";
  const redirectUri = process.env.META_REDIRECT_URI?.trim() ?? "";
  const key = keyFromEnv(process.env.META_TOKEN_ENCRYPTION_KEY);
  return { appId, appSecret, configId, redirectUri, key, configured: Boolean(appId && appSecret && configId && redirectUri && key) };
}

function requireConfig() {
  const c = metaConfig();
  if (!c.configured) throw new MetaAdsError("Meta Ads is not set up on this server", "not_configured", 503);
  return c as ReturnType<typeof metaConfig> & { key: Buffer };
}

/** Facebook Login for Business: the configuration (config_id) fixes ads_read and ad-account asset selection. */
export function buildAuthorizeUrl(input: { appId: string; configId: string; redirectUri: string; state: string }) {
  const url = new URL(`https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`);
  url.searchParams.set("client_id", input.appId);
  url.searchParams.set("config_id", input.configId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("override_default_response_type", "true");
  url.searchParams.set("state", input.state);
  return url.toString();
}

/** Throws unless ads_read is granted and nothing outside the allowlist is. */
export function assertReadOnlyGrant(granted: string[]) {
  const extra = granted.filter((p) => !META_ALLOWED_PERMISSIONS.includes(p));
  if (extra.length) throw new MetaAdsError(`Threadflo only accepts read access. Remove: ${extra.join(", ")}`, "extra_permissions", 403);
  if (!granted.includes("ads_read")) throw new MetaAdsError("Allow Threadflo to read your ads (ads_read) to connect", "ads_read_missing", 403);
}

type Fetch = typeof fetch;
/** Graph call with appsecret_proof. Errors carry Meta's code only, never its message text. */
export async function graph<T = Record<string, unknown>>(path: string, token: string, appSecret: string,
  opts: { method?: "GET" | "DELETE"; params?: Record<string, string> } = {}, http: Fetch = fetch): Promise<T> {
  const url = new URL(`${META_GRAPH}/${META_GRAPH_VERSION}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(opts.params ?? {})) url.searchParams.set(k, v);
  url.searchParams.set("appsecret_proof", createHmac("sha256", appSecret).update(token).digest("hex"));
  const res = await http(url, { method: opts.method ?? "GET", headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  const body = (await res.json().catch(() => ({}))) as { error?: { code?: number; error_subcode?: number } } & T;
  if (!res.ok || body.error) {
    const code = body.error?.code ?? null;
    if (code === 190 || res.status === 401) throw new MetaAdsError("Your Meta connection has expired. Reconnect to continue.", "meta_token_expired", 401);
    if (code === 200 || code === 10) throw new MetaAdsError("Meta did not allow Threadflo to read this ad account.", "meta_permission", 403);
    if (code === 4 || code === 17 || code === 613 || code === 80004) throw new MetaAdsError("Meta is limiting requests. Try again in a few minutes.", "meta_rate_limited", 429);
    throw new MetaAdsError(`Meta request failed (code ${code ?? res.status}${body.error?.error_subcode ? `/${body.error.error_subcode}` : ""})`, "meta_error", 502);
  }
  return body;
}

/** Last `days` complete days before today (UTC dates). shortcut: UTC, not the ad account's time zone; switch to the account zone if day edges matter. */
export function insightsRange(days: number, now = new Date()) {
  const day = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset)).toISOString().slice(0, 10);
  return { since: day(days), until: day(1) };
}

const exchangeUrl = (params: Record<string, string>) => {
  const url = new URL(`${META_GRAPH}/${META_GRAPH_VERSION}/oauth/access_token`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url;
};

async function exchange(params: Record<string, string>, http: Fetch = fetch) {
  const res = await http(exchangeUrl(params), { cache: "no-store" });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: { code?: number } };
  if (!res.ok || !body.access_token) throw new MetaAdsError(`Meta sign-in failed (code ${body.error?.code ?? res.status})`, "meta_exchange_failed", 502);
  return { token: body.access_token, expiresIn: body.expires_in ?? null };
}

// ---- storage (service role only; RLS denies everyone else) ----
type Row = {
  business_id: string; connected_by: string; meta_user_id: string; token_ciphertext: string; token_expires_at: string | null;
  granted_permissions: string[]; ad_account_id: string | null; ad_account_name: string | null; currency: string | null; timezone_name: string | null;
  created_at: string; updated_at: string;
};
const table = () => createSupabaseAdminClient().from("meta_ads_connections");

async function loadRow(businessId: string): Promise<Row | null> {
  const { data, error } = await table().select("*").eq("business_id", businessId).maybeSingle();
  if (error) throw new MetaAdsError("Could not load the Meta connection", "storage_error", 500);
  return (data as Row | null) ?? null;
}

// ---- service ----
export async function beginConnect(businessId: string, userId: string) {
  const c = requireConfig();
  const state = generateOAuthState();
  (await cookies()).set(STATE_COOKIE, `${state}.${businessId}.${userId}`, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: STATE_TTL_SECONDS,
  });
  return buildAuthorizeUrl({ appId: c.appId, configId: c.configId, redirectUri: c.redirectUri, state });
}

export async function completeConnect(input: { code: string | null; state: string | null; businessId: string; userId: string }) {
  const c = requireConfig();
  const jar = await cookies();
  const [expected = "", businessId = "", userId = ""] = (jar.get(STATE_COOKIE)?.value ?? "").split(".");
  jar.delete(STATE_COOKIE);
  assertOAuthStateMatch(expected, input.state);
  assertOAuthContext({ businessId, userId }, { businessId: input.businessId, userId: input.userId });
  if (!input.code) throw new MetaAdsError("Meta did not return an authorization code", "code_missing");

  const short = await exchange({ client_id: c.appId, client_secret: c.appSecret, redirect_uri: c.redirectUri, code: input.code });
  // Long-lived token (about 60 days) so the merchant need not reconnect weekly.
  const long = await exchange({ grant_type: "fb_exchange_token", client_id: c.appId, client_secret: c.appSecret, fb_exchange_token: short.token });
  const perms = await graph<{ data: { permission: string; status: string }[] }>("me/permissions", long.token, c.appSecret);
  const granted = perms.data.filter((p) => p.status === "granted").map((p) => p.permission);
  try { assertReadOnlyGrant(granted); } catch (e) {
    await graph("me/permissions", long.token, c.appSecret, { method: "DELETE" }).catch(() => undefined);
    throw e;
  }
  const me = await graph<{ id: string }>("me", long.token, c.appSecret, { params: { fields: "id" } });
  const now = new Date().toISOString();
  const { error } = await table().upsert({
    business_id: businessId, connected_by: userId, meta_user_id: me.id, token_ciphertext: encryptSecret(long.token, c.key),
    token_expires_at: long.expiresIn ? new Date(Date.now() + long.expiresIn * 1000).toISOString() : null,
    granted_permissions: granted, ad_account_id: null, ad_account_name: null, currency: null, timezone_name: null, updated_at: now,
  });
  if (error) throw new MetaAdsError("Could not save the Meta connection", "storage_error", 500);
}

type AdAccount = { id: string; name: string; currency: string; timezone_name: string; account_status: number };

export async function status(businessId: string) {
  const c = metaConfig();
  if (!c.configured || !c.key) return { configured: false as const };
  const row = await loadRow(businessId);
  if (!row) return { configured: true as const, connection: null };
  const token = decryptSecret(row.token_ciphertext, c.key);
  const connection = { adAccountId: row.ad_account_id, adAccountName: row.ad_account_name, currency: row.currency, timezone: row.timezone_name,
    permissions: row.granted_permissions, expiresAt: row.token_expires_at, connectedAt: row.created_at };
  if (!row.ad_account_id) {
    const accounts = await graph<{ data: AdAccount[] }>("me/adaccounts", token, c.appSecret, { params: { fields: "id,name,currency,timezone_name,account_status", limit: "50" } });
    return { configured: true as const, connection, adAccounts: accounts.data };
  }
  const act = row.ad_account_id;
  const range = insightsRange(7);
  const [account, campaigns, insights] = await Promise.all([
    graph<AdAccount & { amount_spent: string }>(act, token, c.appSecret, { params: { fields: "id,name,currency,timezone_name,account_status,amount_spent" } }),
    graph<{ data: { id: string; name: string; objective: string; status: string; daily_budget?: string; lifetime_budget?: string }[] }>(`${act}/campaigns`, token, c.appSecret,
      { params: { fields: "id,name,objective,status,daily_budget,lifetime_budget", limit: "50" } }),
    graph<{ data: { date_start: string; spend?: string; impressions?: string; clicks?: string }[] }>(`${act}/insights`, token, c.appSecret,
      { params: { level: "account", time_increment: "1", time_range: JSON.stringify(range), fields: "date_start,spend,impressions,clicks", limit: "31" } }),
  ]);
  return { configured: true as const, connection, account, campaigns: campaigns.data, insights: insights.data, range };
}

/** The account must be one Meta lists for this grant; Login for Business asset selection decides that list. */
/** Stored state only, with no call to Meta. Used by the Connections directory. */
export async function summary(businessId: string) {
  const c = metaConfig();
  if (!c.configured || !c.key) return { state: "unavailable" as const };
  const row = await loadRow(businessId);
  if (!row) return { state: "not_connected" as const };
  const base = { adAccountId: row.ad_account_id, adAccountName: row.ad_account_name, expiresAt: row.token_expires_at, updatedAt: row.updated_at };
  if (row.token_expires_at && new Date(row.token_expires_at).getTime() <= Date.now()) return { state: "expired" as const, ...base };
  return { state: row.ad_account_id ? ("connected" as const) : ("choose_account" as const), ...base };
}

export async function selectAdAccount(businessId: string, adAccountId: string) {
  const c = requireConfig();
  const row = await loadRow(businessId);
  if (!row) throw new MetaAdsError("Connect Meta first", "not_connected", 409);
  const token = decryptSecret(row.token_ciphertext, c.key);
  const accounts = await graph<{ data: AdAccount[] }>("me/adaccounts", token, c.appSecret, { params: { fields: "id,name,currency,timezone_name,account_status", limit: "50" } });
  const chosen = accounts.data.find((a) => a.id === adAccountId);
  if (!chosen) throw new MetaAdsError("That ad account was not shared with Threadflo", "account_not_shared", 403);
  const { error } = await table().update({ ad_account_id: chosen.id, ad_account_name: chosen.name, currency: chosen.currency,
    timezone_name: chosen.timezone_name, updated_at: new Date().toISOString() }).eq("business_id", businessId);
  if (error) throw new MetaAdsError("Could not save the ad account", "storage_error", 500);
}

/**
 * Questions about the chosen ad account's adverts, for adverts.ts. GET only, two lists only, and the token stays in this file.
 * Null: Meta is not set up here, no account is chosen, or the sign-in is over.
 */
export async function advertReader(businessId: string, http: Fetch = fetch) {
  const c = metaConfig();
  if (!c.configured || !c.key) return null;
  const row = await loadRow(businessId);
  if (!row?.ad_account_id || (row.token_expires_at && Date.parse(row.token_expires_at) <= Date.now())) return null;
  const token = decryptSecret(row.token_ciphertext, c.key), account = row.ad_account_id;
  return { account, currency: row.currency, get: <T>(edge: "ads" | "insights", params: Record<string, string>) => graph<T>(`${account}/${edge}`, token, c.appSecret, { params }, http) };
}

/** Revokes Threadflo's grant at Meta (best effort) and deletes the stored token either way. */
export async function disconnect(businessId: string) {
  const c = metaConfig();
  const row = await loadRow(businessId);
  if (!row) return { revokedAtMeta: false };
  let revokedAtMeta = false;
  if (c.key) {
    try {
      await graph("me/permissions", decryptSecret(row.token_ciphertext, c.key), c.appSecret, { method: "DELETE" });
      revokedAtMeta = true;
    } catch { /* token may already be invalid; deletion below still removes our copy */ }
  }
  const { error } = await table().delete().eq("business_id", businessId);
  if (error) throw new MetaAdsError("Could not delete the Meta connection", "storage_error", 500);
  return { revokedAtMeta };
}
