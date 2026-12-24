/**
 * Shiprocket for merchants. Shiprocket has no sign-in page to send people to and no read-only token: the merchant
 * makes a separate API user and signs in once here. The password goes to Shiprocket in one request and is never
 * stored or logged, so the merchant signs in again when the token ends (about 10 days).
 * That token could also book shipments. Threadflo's only guard is this file, which can build exactly three
 * requests: sign in, sign out, and list shipments.
 */
import { ProviderError, UNSCOPED_TOKEN, deleteRow, loadRow, open, patchRow, publicConnection, saveRow, seal, storageReady, type Row } from "./store";

const BASE = "https://apiv2.shiprocket.in/v1/external";
const TOKEN_LIFE_MS = 240 * 60 * 60 * 1000;
type Fetch = typeof fetch;
type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : null);
const count = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);

export const shiprocketConfig = () => ({ configured: storageReady() });
function requireConfig() {
  if (!shiprocketConfig().configured) throw new ProviderError("Shiprocket is not set up in Threadflo yet", "not_configured", 503);
}
export function cleanLogin(input: { email: unknown; password: unknown }) {
  const email = typeof input.email === "string" ? input.email.trim() : "", password = typeof input.password === "string" ? input.password : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ProviderError("Enter the API user's email address.", "email_invalid", 400);
  if (!password || password.length > 512) throw new ProviderError("Enter the API user's password.", "login_refused", 400);
  return { email, password };
}
async function send(path: string, init: RequestInit, http: Fetch) {
  try {
    return await http(`${BASE}${path}`, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { accept: "application/json", ...init.headers } });
  } catch { throw new ProviderError("Shiprocket did not answer. Try again.", "read_failed", 502); }
}
function unavailable(res: Response) {
  if (res.status === 429) return new ProviderError("Shiprocket is limiting requests. Try again in a few minutes.", "rate_limited", 429);
  return new ProviderError(`Shiprocket could not be read (${res.status}). Try again.`, "read_failed", 502);
}
/** When the token says it ends, but never later than Shiprocket's documented 240 hours. */
export function tokenEnd(token: string, now = Date.now()) {
  const limit = now + TOKEN_LIFE_MS;
  try {
    const exp = Number(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).exp) * 1000;
    if (Number.isFinite(exp) && exp > now) return new Date(Math.min(exp, limit)).toISOString();
  } catch { /* not a readable JWT; use the documented life */ }
  return new Date(limit).toISOString();
}
export async function signIn(login: { email: string; password: string }, http: Fetch = fetch) {
  const res = await send("/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(login) }, http);
  if ([400, 401, 403, 422].includes(res.status)) throw new ProviderError("Shiprocket did not accept this sign-in.", "login_refused", 401);
  if (!res.ok) throw unavailable(res);
  const body = obj(await res.json().catch(() => null)), token = body?.token, company = String(body?.company_id ?? "");
  if (typeof token !== "string" || !/^[\x21-\x7e]{8,16384}$/.test(token) || !/^\d{1,20}$/.test(company))
    throw new ProviderError("Shiprocket sent an answer Threadflo could not read.", "read_failed", 502);
  return { token, company };
}
/** The newest shipment and how many there are. No order, buyer or address detail is kept. */
export async function readShipments(token: string, http: Fetch = fetch) {
  const res = await send("/shipments?page=1&per_page=1", { method: "GET", headers: { authorization: `Bearer ${token}` } }, http);
  if (res.status === 401) throw new ProviderError("The Shiprocket sign-in has ended.", "reauthorise", 401);
  if (res.status === 403) throw new ProviderError("This API user cannot see shipments.", "shipments_not_allowed", 403);
  if (!res.ok) throw unavailable(res);
  const body = obj(await res.json().catch(() => null));
  if (!body || !Array.isArray(body.data)) throw new ProviderError("Shiprocket sent an answer Threadflo could not read.", "read_failed", 502);
  const latest = obj(body.data[0]), total = count(obj(obj(body.meta)?.pagination)?.total);
  return { shipments: total ?? (body.data.length ? null : 0), latestStatus: typeof latest?.status === "string" ? latest.status.trim().slice(0, 80) || null : null };
}

export async function connect(input: { email: unknown; password: unknown; businessId: string; userId: string }, http: Fetch = fetch) {
  requireConfig();
  const login = cleanLogin(input);
  const previous = await loadRow(input.businessId, "shiprocket");
  const { token, company } = await signIn(login, http);
  if (previous && previous.account_id !== company)
    throw new ProviderError("This API user belongs to a different Shiprocket account. Disconnect first to change accounts.", "account_mismatch", 409);
  const read = await readShipments(token, http);
  const now = Date.now(), at = new Date(now).toISOString();
  await saveRow({
    business_id: input.businessId, provider: "shiprocket", connected_by: input.userId, account_id: company, account_name: login.email,
    access_ciphertext: seal(token), refresh_ciphertext: null, access_expires_at: tokenEnd(token, now), refresh_expires_at: null,
    granted_scope: [UNSCOPED_TOKEN], last_read_at: at, last_read_summary: read, last_error: null, created_at: previous?.created_at ?? at,
  });
  return { ok: true as const };
}
const ended = (row: Row) => !row.access_expires_at || Date.parse(row.access_expires_at) <= Date.now();
export async function status(businessId: string, userId?: string) {
  if (!shiprocketConfig().configured) return { configured: false as const };
  const row = await loadRow(businessId, "shiprocket");
  return { configured: true as const, connection: row ? { ...publicConnection(row, userId), needsSignIn: ended(row), signInBy: row.access_expires_at } : null };
}
export async function readNow(businessId: string, http: Fetch = fetch) {
  requireConfig();
  const row = await loadRow(businessId, "shiprocket");
  if (!row) throw new ProviderError("Connect Shiprocket first", "not_connected", 409);
  try {
    if (ended(row)) throw new ProviderError("The Shiprocket sign-in has ended.", "reauthorise", 401);
    const read = await readShipments(open(row.access_ciphertext), http);
    await patchRow(businessId, "shiprocket", { last_read_at: new Date().toISOString(), last_read_summary: read, last_error: null });
    return { ok: true as const };
  } catch (error) {
    const known = error instanceof ProviderError ? error : null;
    await patchRow(businessId, "shiprocket", { last_error: known?.message ?? "Shiprocket could not be read",
      // Shiprocket ended it early, for example because the API user was changed.
      ...(known?.code === "reauthorise" ? { access_expires_at: new Date().toISOString() } : {}) });
    throw error;
  }
}
/** Signs the token out at Shiprocket (best effort) and deletes the stored copy either way. */
export async function disconnect(businessId: string, http: Fetch = fetch) {
  const row = await loadRow(businessId, "shiprocket");
  if (!row) return { revokedAtProvider: false };
  let revokedAtProvider = false;
  try { revokedAtProvider = (await send("/auth/logout", { method: "POST", headers: { authorization: `Bearer ${open(row.access_ciphertext)}` } }, http)).ok; }
  catch { /* deleting our copy below still ends the connection */ }
  await deleteRow(businessId, "shiprocket");
  return { revokedAtProvider };
}
