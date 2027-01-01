/**
 * Razorpay (read-only) for merchants, through Razorpay partner OAuth. Threadflo asks for the read_only scope
 * and refuses any other grant. Ordinary rzp_* API keys are never accepted. No payment, refund or setting is changed.
 *
 * Everything this file can ask Razorpay, and nothing else (razorpayPath is the only place an api.razorpay.com address is made):
 *   GET /v1/payments?count=1, GET /v1/settlements?count=1    the date of the latest one
 *   GET /v1/payments?from&to&count&skip                      payments     https://razorpay.com/docs/api/payments/fetch-all-payments/
 *   GET /v1/payments/{payment id}                            one payment  https://razorpay.com/docs/api/payments/fetch-with-id/
 *   GET /v1/refunds?from&to&count&skip                       refunds      https://razorpay.com/docs/api/refunds/fetch-all/
 *   GET /v1/disputes?from&to&count&skip                      questioned payments  https://razorpay.com/docs/api/disputes/fetch-all/
 *   GET /v1/settlements?from&to&count&skip                   amounts sent to the bank  https://razorpay.com/docs/api/settlements/fetch-all/
 *   GET /v1/settlements/recon/combined?year&month&count&skip which payments were in them  https://razorpay.com/docs/api/settlements/fetch-recon/
 * and, at auth.razorpay.com, what signing in needs: the sign-in page, POST /token and POST /revoke.
 */
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { releasedOn } from "@/lib/connection-agents/released-on";
import { ProviderError, beginState, deleteRow, finishState, loadRow, open, patchRow, publicConnection, saveRow, seal, storageReady, type Row } from "./store";

const AUTH = "https://auth.razorpay.com";
const API = "https://api.razorpay.com";
const ACCOUNT = /^acc_[a-zA-Z0-9_]+$/;
type Fetch = typeof fetch;
/** So that an answer that never comes cannot hold up a reading, or the timer. */
const soon = () => AbortSignal.timeout(20_000);
/** Also how a stored connection shows that the owner must connect again. */
export const CONNECT_AGAIN = "Razorpay no longer accepts this connection. Connect again.";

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
  const res = await http(`${AUTH}/token`, { method: "POST", cache: "no-store", signal: soon(), headers: { "content-type": "application/json", accept: "application/json" },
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
type Page = { from: number; to: number; count: number; skip: number };
export type RazorpayRead =
  | { read: "latest"; of: "payments" | "settlements" }
  | ({ read: "payments" | "refunds" | "disputes" | "settlements" } & Page)
  | { read: "payment"; id: string }
  | { read: "settled"; year: number; month: number; count: number; skip: number };
const MOST_A_PAGE = { payments: 100, refunds: 100, disputes: 100, settlements: 100, settled: 1000 } as const;
const whole = (value: number, least: number, most: number) => {
  if (!Number.isInteger(value) || value < least || value > most) throw new ProviderError("Threadflo cannot ask Razorpay that", "read_only", 500);
  return String(value);
};
/** The address of one read. Anything not listed in this file's first comment is refused. */
export function razorpayPath(ask: RazorpayRead): string {
  if (ask.read === "latest" && (ask.of === "payments" || ask.of === "settlements")) return `/v1/${ask.of}?count=1`;
  if (ask.read === "payment" && typeof ask.id === "string" && /^pay_[A-Za-z0-9]{1,40}$/.test(ask.id)) return `/v1/payments/${ask.id}`;
  if (ask.read === "settled") return "/v1/settlements/recon/combined?" + new URLSearchParams({ year: whole(ask.year, 2000, 2100), month: whole(ask.month, 1, 12).padStart(2, "0"),
    count: whole(ask.count, 1, MOST_A_PAGE.settled), skip: whole(ask.skip, 0, 1_000_000) });
  // 946684800 and 4765046400 are the earliest and latest times Razorpay's pages say it takes.
  if (ask.read === "payments" || ask.read === "refunds" || ask.read === "disputes" || ask.read === "settlements") return `/v1/${ask.read}?` + new URLSearchParams({
    from: whole(ask.from, 946684800, 4765046400), to: whole(ask.to, 946684800, 4765046400), count: whole(ask.count, 1, MOST_A_PAGE[ask.read]), skip: whole(ask.skip, 0, 1_000_000) });
  throw new ProviderError("Threadflo cannot ask Razorpay that", "read_only", 500);
}
/** An answer that could not be read is described by its number only: Razorpay's own words can repeat what a payer typed. */
async function api<T>(bearer: string, ask: RazorpayRead, http: Fetch): Promise<T> {
  const res = await http(`${API}${razorpayPath(ask)}`, { method: "GET", cache: "no-store", signal: soon(), headers: { accept: "application/json", authorization: `Bearer ${bearer}` } });
  if (res.status === 401 || res.status === 403) throw new ProviderError(CONNECT_AGAIN, "reauthorise", 401);
  if (res.status === 429) throw new ProviderError("Razorpay asked Threadflo to slow down. Read again in a few minutes.", "slow_down", 503);
  // A payment Razorpay does not have: 400 on its pages, 404 by custom.
  if (ask.read === "payment" && (res.status === 400 || res.status === 404)) throw new ProviderError("Razorpay does not have this payment", "not_there", 404);
  const body = (await res.json().catch(() => null)) as T | null;
  if (!res.ok || !body || typeof body !== "object") throw new ProviderError(`Razorpay could not be read (${res.status})`, "read_failed", 502);
  return body;
}
type List = { count: number; items: { created_at?: number }[] };
/** A small read that proves the grant works: the most recent payment and settlement, by date only. */
async function check(bearer: string, http: Fetch) {
  const [payments, settlements] = await Promise.all([api<List>(bearer, { read: "latest", of: "payments" }, http), api<List>(bearer, { read: "latest", of: "settlements" }, http)]);
  const at = (list: List) => (list.items?.[0]?.created_at ? new Date(list.items[0].created_at * 1000).toISOString() : null);
  return { latestPaymentAt: at(payments), latestSettlementAt: at(settlements) };
}

export async function completeConnect(input: { code: string | null; state: string | null; businessId: string; userId: string }, http: Fetch = fetch) {
  const c = requireConfig();
  await finishState("razorpay", input.state, { businessId: input.businessId, userId: input.userId });
  if (!input.code) throw new ProviderError("Razorpay did not return an authorization code", "code_missing", 400);
  const token = await tokenRequest({ grant_type: "authorization_code", code: input.code, redirect_uri: c.redirectUri, mode: c.mode }, http);
  const read = await check(token.bearer, http);
  const now = new Date().toISOString(), before = await loadRow(input.businessId, "razorpay");
  // Another Razorpay account: what was read from the one before it goes first, so the two are never shown as one.
  if (before && before.account_id !== token.accountId) await forget(input.businessId);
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

/** Ends the connection and removes what was read from it, in one step. Where the database update that keeps payments is not there yet, there is only the connection to remove. */
async function forget(businessId: string) {
  const { error } = await createSupabaseAdminClient().rpc("forget_gateway", { p_business: businessId });
  if (error && ["PGRST202", "42883"].includes(error.code)) return deleteRow(businessId, "razorpay");
  if (error) throw new ProviderError("Could not remove what was read. Try again.", "storage_error", 500);
}
/** True when Threadflo released any of the lines that need payments read. Then the connection's own screen says so, before anyone signs in. */
const keepsPayments = (businessId: string) => releasedOn(businessId, "razorpay");

/** What the reader (lib/server/connection-agents/readers/razorpay.ts) keeps of its place, beside the two dates `check` brings. */
export type ReadPlace = { linesReadAt?: string | null; linesLeft?: unknown };
export type PaymentsReader = { account: string; created: string; place: ReadPlace; ask: <T>(read: RazorpayRead) => Promise<T>;
  /** Changes nothing if the connection was replaced or ended meanwhile. `done`: everything was read up to this time. */
  keep: (place: ReadPlace, result: { done?: string; error?: string | null }) => Promise<void> };
/** Reads for the rest of the app, by razorpayPath only. The token stays in this file. */
export async function paymentsReader(businessId: string, http: Fetch = fetch): Promise<PaymentsReader> {
  requireConfig();
  const row = await loadRow(businessId, "razorpay");
  if (!row) throw new ProviderError("Connect Razorpay first", "not_connected", 409);
  const summary = (row.last_read_summary ?? {}) as Record<string, unknown>;
  let token: Promise<string> | null = null;
  return { account: row.account_id, created: row.created_at, place: summary as ReadPlace, ask: async <T>(read: RazorpayRead) => api<T>(await (token ||= freshToken(row, http)), read, http),
    keep: (place, result) => patchRow(businessId, "razorpay", { last_read_summary: { ...summary, ...place }, ...(result.done && { last_read_at: result.done }), ...(result.error !== undefined && { last_error: result.error }) }, row) };
}

export async function status(businessId: string, userId?: string) {
  const c = razorpayConfig();
  if (!c.configured) return { configured: false as const };
  const row = await loadRow(businessId, "razorpay");
  return { configured: true as const, mode: c.mode, keeps: keepsPayments(businessId), connection: row ? publicConnection(row, userId) : null };
}
export async function readNow(businessId: string, http: Fetch = fetch) {
  const c = requireConfig();
  const row = await loadRow(businessId, "razorpay");
  if (!row) throw new ProviderError("Connect Razorpay first", "not_connected", 409);
  try {
    const read = await check(await freshToken(row, http), http);
    await patchRow(businessId, "razorpay", { last_read_at: new Date().toISOString(), last_read_summary: { ...row.last_read_summary, ...read, mode: c.mode }, last_error: null });
    return { ok: true as const };
  } catch (error) {
    await patchRow(businessId, "razorpay", { last_error: error instanceof ProviderError ? error.message : "Razorpay could not be read" });
    throw error;
  }
}
/** Revokes both tokens at Razorpay (best effort) and deletes the stored copies, and the payments read, either way. */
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
  await forget(businessId);
  return { revokedAtProvider };
}
