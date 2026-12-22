/**
 * Razorpay (read-only) for merchants, through Razorpay partner OAuth. Threadflo asks for the read_only scope
 * and refuses any other grant. Ordinary rzp_* API keys are never accepted. No payment, refund or setting is changed.
 */
import { ProviderError, beginState, deleteRow, finishState, loadRow, open, patchRow, publicConnection, saveRow, seal, storageReady, type Row } from "./store";

const AUTH = "https://auth.razorpay.com";
const API = "https://api.razorpay.com";
const ACCOUNT = /^acc_[a-zA-Z0-9_]+$/;
type Fetch = typeof fetch;

export function razorpayConfig() {
  const clientId = process.env.RAZORPAY_OAUTH_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.RAZORPAY_OAUTH_CLIENT_SECRET?.trim() ?? "";
  const redirectUri = process.env.RAZORPAY_OAUTH_REDIRECT_URI?.trim() ?? "";
  // "live" must be chosen on purpose; anything else exchanges a test-mode token.
  const mode = process.env.RAZORPAY_OAUTH_MODE?.trim() === "live" ? "live" : "test";
  return { clientId, clientSecret, redirectUri, mode, configured: Boolean(clientId && clientSecret && redirectUri) && storageReady() };
}
function requireConfig() {
  const c = razorpayConfig();
  if (!c.configured) throw new ProviderError("Razorpay is not set up in Threadflo yet", "not_configured", 503);
  return c;
}
/** Throws unless the grant is exactly read_only. */
export function assertReadOnly(value: unknown) {
  const scopes = typeof value === "string" ? value.trim().split(/\s+/) : value;
  if (!Array.isArray(scopes) || scopes.length !== 1 || scopes[0] !== "read_only")
    throw new ProviderError("Threadflo only accepts read access to Razorpay", "extra_permissions", 403);
}
function claims(bearer: string) {
  try {
    const [h, p] = bearer.split(".");
    const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8")), payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
    if (typeof header?.alg !== "string" || header.alg === "none" || typeof payload !== "object" || !payload) throw new Error();
    return payload as Record<string, unknown>;
  } catch { throw new ProviderError("Razorpay returned an unreadable token", "exchange_failed", 502); }
}

export async function beginConnect(businessId: string, userId: string) {
  const c = requireConfig();
  const state = await beginState("razorpay", businessId, userId);
  const params = new URLSearchParams({ client_id: c.clientId, response_type: "code", scope: "read_only", state, redirect_uri: c.redirectUri });
  return `${AUTH}/authorize?${params}`;
}

async function tokenRequest(params: Record<string, string>, http: Fetch, previous?: Row) {
  const c = requireConfig();
  const res = await http(`${AUTH}/token`, { method: "POST", cache: "no-store", headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ client_id: c.clientId, client_secret: c.clientSecret, ...params }) });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const bearer = body.access_token;
  if (!res.ok || body.token_type !== "Bearer" || typeof bearer !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(bearer) || typeof body.refresh_token !== "string")
    throw new ProviderError(`Razorpay sign-in failed (${res.status})`, "exchange_failed", 502);
  const payload = claims(bearer);
  // The scope is checked on the response and inside the token; the audience must be this partner application.
  if (body.scope !== undefined) assertReadOnly(body.scope);
  if (payload.scopes !== undefined || body.scope === undefined) assertReadOnly(payload.scopes);
  if (payload.aud !== c.clientId) throw new ProviderError("Razorpay answered for a different application", "exchange_failed", 403);
  const accountId = (body.razorpay_account_id as string | undefined) ?? previous?.account_id;
  if (typeof accountId !== "string" || !ACCOUNT.test(accountId) || (previous && accountId !== previous.account_id))
    throw new ProviderError("Razorpay answered for a different account. Connect again.", "account_mismatch", 403);
  const ttl = Number(body.expires_in);
  return { bearer, refresh: body.refresh_token, accountId, expiresAt: Number.isSafeInteger(ttl) && ttl > 0 ? new Date(Date.now() + ttl * 1000).toISOString() : null };
}
async function api<T>(bearer: string, path: string, http: Fetch): Promise<T> {
  const res = await http(`${API}${path}`, { cache: "no-store", headers: { accept: "application/json", authorization: `Bearer ${bearer}` } });
  if (res.status === 401 || res.status === 403) throw new ProviderError("Razorpay no longer accepts this connection. Connect again.", "reauthorise", 401);
  const body = (await res.json().catch(() => null)) as T | null;
  if (!res.ok || !body) throw new ProviderError(`Razorpay could not be read (${res.status})`, "read_failed", 502);
  return body;
}
type List = { count: number; items: { created_at?: number }[] };
/** A small read that proves the grant works: the most recent payment and settlement, by date only. */
async function check(bearer: string, http: Fetch) {
  const [payments, settlements] = await Promise.all([api<List>(bearer, "/v1/payments?count=1", http), api<List>(bearer, "/v1/settlements?count=1", http)]);
  const at = (list: List) => (list.items?.[0]?.created_at ? new Date(list.items[0].created_at * 1000).toISOString() : null);
  return { latestPaymentAt: at(payments), latestSettlementAt: at(settlements) };
}

export async function completeConnect(input: { code: string | null; state: string | null; businessId: string; userId: string }, http: Fetch = fetch) {
  const c = requireConfig();
  await finishState("razorpay", input.state, { businessId: input.businessId, userId: input.userId });
  if (!input.code) throw new ProviderError("Razorpay did not return an authorization code", "code_missing", 400);
  const token = await tokenRequest({ grant_type: "authorization_code", code: input.code, redirect_uri: c.redirectUri, mode: c.mode }, http);
  const read = await check(token.bearer, http);
  const now = new Date().toISOString();
  await saveRow({
    business_id: input.businessId, provider: "razorpay", connected_by: input.userId, account_id: token.accountId, account_name: null,
    access_ciphertext: seal(token.bearer), refresh_ciphertext: seal(token.refresh), access_expires_at: token.expiresAt, refresh_expires_at: null,
    granted_scope: ["read_only"], last_read_at: now, last_read_summary: { ...read, mode: c.mode }, last_error: null, created_at: now,
  });
}
async function freshToken(row: Row, http: Fetch) {
  if (!row.access_expires_at || Date.parse(row.access_expires_at) - Date.now() > 60_000) return open(row.access_ciphertext);
  if (!row.refresh_ciphertext) throw new ProviderError("Razorpay access has expired. Connect again.", "reauthorise", 401);
  const token = await tokenRequest({ grant_type: "refresh_token", refresh_token: open(row.refresh_ciphertext) }, http, row);
  await patchRow(row.business_id, "razorpay", { access_ciphertext: seal(token.bearer), refresh_ciphertext: seal(token.refresh), access_expires_at: token.expiresAt });
  return token.bearer;
}

export async function status(businessId: string, userId?: string) {
  const c = razorpayConfig();
  if (!c.configured) return { configured: false as const };
  const row = await loadRow(businessId, "razorpay");
  return { configured: true as const, mode: c.mode, connection: row ? publicConnection(row, userId) : null };
}
export async function readNow(businessId: string, http: Fetch = fetch) {
  const c = requireConfig();
  const row = await loadRow(businessId, "razorpay");
  if (!row) throw new ProviderError("Connect Razorpay first", "not_connected", 409);
  try {
    const read = await check(await freshToken(row, http), http);
    await patchRow(businessId, "razorpay", { last_read_at: new Date().toISOString(), last_read_summary: { ...read, mode: c.mode }, last_error: null });
    return { ok: true as const };
  } catch (error) {
    await patchRow(businessId, "razorpay", { last_error: error instanceof ProviderError ? error.message : "Razorpay could not be read" });
    throw error;
  }
}
/** Revokes both tokens at Razorpay (best effort) and deletes the stored copies either way. */
export async function disconnect(businessId: string, http: Fetch = fetch) {
  const c = razorpayConfig();
  const row = await loadRow(businessId, "razorpay");
  if (!row) return { revokedAtProvider: false };
  let revokedAtProvider = false;
  try {
    const revoke = (hint: string, token: string) => http(`${AUTH}/revoke`, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: c.clientId, client_secret: c.clientSecret, token_type_hint: hint, token }) });
    const results = await Promise.all([
      row.refresh_ciphertext ? revoke("refresh_token", open(row.refresh_ciphertext)) : null,
      revoke("access_token", open(row.access_ciphertext)),
    ]);
    revokedAtProvider = results.every((r) => !r || r.ok);
  } catch { /* deleting our copy below still ends the connection */ }
  await deleteRow(businessId, "razorpay");
  return { revokedAtProvider };
}
