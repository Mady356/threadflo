/**
 * Shiprocket for merchants. Shiprocket has no sign-in page to send people to and no read-only token: the merchant
 * makes a separate API user and signs in here. The password goes to Shiprocket in one request and is not stored or
 * logged, so the merchant signs in again when the token ends (about 10 days). The one exception is the owner's own
 * tick, "Keep Threadflo signed in": then the password is kept sealed as the token is, until unticked or disconnected.
 * The token could also book and cancel shipments. Threadflo's only guard is this file, which can build exactly these
 * eight requests (REQUESTS below). Six are reads; the other two sign in and sign out:
 *
 *   POST /auth/login                       sign in
 *   POST /auth/logout                      sign out
 *   GET  /shipments                        the newest shipment, and how many there are
 *   GET  /orders                           orders and their parcels, by the day they last changed
 *   GET  /orders/show/{id}                 one order: what the parcel cost, and its payout
 *   GET  /ndr/all                          failed deliveries
 *   GET  /billing/discrepancy              weight differences
 *   GET  /account/details/wallet-balance   the wallet balance
 *
 * The answers carry the buyer's name, phone number, e-mail and address. What is kept of them is chosen in
 * lib/server/connection-agents/readers/shiprocket-parcels.ts, and none of those is.
 * Source: https://apidocs.shiprocket.in/llms-full.txt (read 1 January 2027), not a real account.
 */
import { releasedOn } from "@/lib/connection-agents/released-on";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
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
const REQUESTS = {
  signIn: { method: "POST", path: "/auth/login", query: [] },
  signOut: { method: "POST", path: "/auth/logout", query: [] },
  shipments: { method: "GET", path: "/shipments", query: ["page", "per_page"] },
  orders: { method: "GET", path: "/orders", query: ["updated_from", "updated_to", "page", "per_page", "sort", "sort_by"] },
  order: { method: "GET", path: "/orders/show/", query: [] },
  failed: { method: "GET", path: "/ndr/all", query: ["status", "page", "per_page"] },
  weights: { method: "GET", path: "/billing/discrepancy", query: ["from", "to", "page", "per_page"] },
  wallet: { method: "GET", path: "/account/details/wallet-balance", query: [] },
} as const;
export type Ask = keyof typeof REQUESTS;
type Parts = { query?: Record<string, string | number>; id?: string };
/** The only place a Shiprocket address is made. Anything that is not in REQUESTS is refused. */
export function buildRequest(ask: Ask, { query = {}, id }: Parts = {}): { method: "GET" | "POST"; url: string } {
  const known = Object.hasOwn(REQUESTS, ask) ? REQUESTS[ask] : null;
  const refused = () => new ProviderError("Threadflo only reads from Shiprocket.", "read_only", 500);
  if (!known || (ask === "order" ? !/^\d{1,20}$/.test(id ?? "") : id !== undefined)) throw refused();
  for (const key of Object.keys(query)) if (!(known.query as readonly string[]).includes(key)) throw refused();
  const search = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)])).toString();
  return { method: known.method, url: BASE + known.path + (ask === "order" ? id : "") + (search ? "?" + search : "") };
}
async function send(ask: Ask, parts: Parts & { token?: string; login?: { email: string; password: string } }, http: Fetch) {
  const { method, url } = buildRequest(ask, parts);
  try {
    return await http(url, { method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { accept: "application/json", ...(parts.login ? { "content-type": "application/json" } : {}), ...(parts.token ? { authorization: `Bearer ${parts.token}` } : {}) },
      ...(parts.login ? { body: JSON.stringify(parts.login) } : {}) });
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
  const res = await send("signIn", { login }, http);
  if ([400, 401, 403, 422].includes(res.status)) throw new ProviderError("Shiprocket did not accept this sign-in.", "login_refused", 401);
  if (!res.ok) throw unavailable(res);
  const body = obj(await res.json().catch(() => null)), token = body?.token, company = String(body?.company_id ?? "");
  if (typeof token !== "string" || !/^[\x21-\x7e]{8,16384}$/.test(token) || !/^\d{1,20}$/.test(company))
    throw new ProviderError("Shiprocket sent an answer Threadflo could not read.", "read_failed", 502);
  return { token, company };
}
/** The newest shipment and how many there are. No order, buyer or address detail is kept. */
export async function readShipments(token: string, http: Fetch = fetch) {
  const res = await send("shipments", { token, query: { page: 1, per_page: 1 } }, http);
  if (res.status === 401) throw new ProviderError("The Shiprocket sign-in has ended.", "reauthorise", 401);
  if (res.status === 403) throw new ProviderError("This API user cannot see shipments.", "shipments_not_allowed", 403);
  if (!res.ok) throw unavailable(res);
  const body = obj(await res.json().catch(() => null));
  if (!body || !Array.isArray(body.data)) throw new ProviderError("Shiprocket sent an answer Threadflo could not read.", "read_failed", 502);
  const latest = obj(body.data[0]), total = count(obj(obj(body.meta)?.pagination)?.total);
  return { shipments: total ?? (body.data.length ? null : 0), latestStatus: typeof latest?.status === "string" ? latest.status.trim().slice(0, 80) || null : null };
}

const unreadable = () => new ProviderError("Shiprocket sent an answer Threadflo could not read.", "read_failed", 502);
/** One read. The body still holds the buyer's details: hand it to shiprocket-parcels.ts and keep nothing else of it. */
async function read(ask: Ask, token: string, parts: Parts, http: Fetch): Promise<Obj> {
  const res = await send(ask, { ...parts, token }, http);
  if (res.status === 401) throw new ProviderError("The Shiprocket sign-in has ended.", "reauthorise", 401);
  // An API user sees only the modules ticked for it. Failed deliveries, weights and the wallet need none.
  if (res.status === 403) throw ask === "orders" || ask === "order"
    ? new ProviderError("This API user cannot see orders. In Shiprocket, open Settings, then API, and allow Orders under Modules to Access.", "orders_not_allowed", 403)
    : new ProviderError("Shiprocket does not let this API user read everything Threadflo asked for.", "not_allowed", 403);
  if (ask === "order" && [400, 404].includes(res.status)) throw new ProviderError("Shiprocket does not know this order.", "order_unknown", 404);
  if (!res.ok) throw unavailable(res);
  const body = obj(await res.json().catch(() => null));
  // Shiprocket answers a date range it refuses with 200 and success: false.
  if (!body || body.success === false) throw unreadable();
  return body;
}
export type Page = { rows: Obj[]; more: boolean };
function page(body: Obj, number: number, size: number): Page {
  if (!Array.isArray(body.data)) throw unreadable();
  const pages = count(obj(obj(body.meta)?.pagination)?.total_pages);
  return { rows: body.data.map(obj).filter((row): row is Obj => row !== null), more: body.data.length > 0 && (pages === null ? body.data.length >= size : number < pages) };
}
/** Shiprocket refuses a page after this one. */
export const LAST_PAGE = 100;
const ORDERS_PAGE = 200, LIST_PAGE = 100;
/** Orders changed between two days (YYYY-MM-DD, India), lowest number first so that a page does not move while the next is read. */
export const listOrders = async (token: string, { from, to, number }: { from: string; to: string; number: number }, http: Fetch = fetch) =>
  page(await read("orders", token, { query: { updated_from: from, updated_to: to, page: number, per_page: ORDERS_PAGE, sort: "ASC", sort_by: "id" } }, http), number, ORDERS_PAGE);
export async function oneOrder(token: string, id: string, http: Fetch = fetch): Promise<Obj> {
  const data = obj((await read("order", token, { id }, http)).data);
  if (!data) throw unreadable();
  return data;
}
/** pending: waiting for an answer. requested: answered, and still not delivered. */
export const listFailed = async (token: string, { bucket, number }: { bucket: "pending" | "requested"; number: number }, http: Fetch = fetch) =>
  page(await read("failed", token, { query: { status: bucket, page: number, per_page: LIST_PAGE } }, http), number, LIST_PAGE);
export const listWeights = async (token: string, { from, to, number }: { from: string; to: string; number: number }, http: Fetch = fetch) =>
  page(await read("weights", token, { query: { from, to, page: number, per_page: LIST_PAGE } }, http), number, LIST_PAGE);
/** In rupees, and below nothing when the shop owes Shiprocket. */
export async function walletBalance(token: string, http: Fetch = fetch): Promise<number> {
  const value = obj((await read("wallet", token, {}, http)).data)?.balance_amount, text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^-?\d{1,12}(\.\d+)?$/.test(text.trim())) throw unreadable();
  return Math.round(Number(text) * 100) / 100;
}

/** `keep`: the owner ticked "Keep Threadflo signed in". Only then, and only where Threadflo released something that reads, is the password kept. */
export async function connect(input: { email: unknown; password: unknown; keep?: unknown; businessId: string; userId: string }, http: Fetch = fetch) {
  requireConfig();
  const login = cleanLogin(input);
  const previous = await loadRow(input.businessId, "shiprocket");
  const { token, company } = await signIn(login, http);
  if (previous && previous.account_id !== company)
    throw new ProviderError("This API user belongs to a different Shiprocket account. Disconnect first to change accounts.", "account_mismatch", 409);
  const read = await readShipments(token, http), keep = input.keep === true && releasedOn(input.businessId, "shiprocket");
  const now = Date.now(), at = new Date(now).toISOString();
  await saveRow({
    business_id: input.businessId, provider: "shiprocket", connected_by: input.userId, account_id: company, account_name: login.email,
    access_ciphertext: seal(token), refresh_ciphertext: keep ? seal(login.password) : null, access_expires_at: tokenEnd(token, now), refresh_expires_at: null,
    granted_scope: [UNSCOPED_TOKEN], last_read_at: at, last_read_summary: read, last_error: null, created_at: previous?.created_at ?? at,
  });
  return { ok: true as const };
}
const ended = (row: Row) => !row.access_expires_at || Date.parse(row.access_expires_at) <= Date.now();
/** True when only a person can go on: the token has ended and there is no kept password to sign in with. */
export const mustSignIn = (row: Row) => ended(row) && !row.refresh_ciphertext;
export async function status(businessId: string, userId?: string) {
  if (!shiprocketConfig().configured) return { configured: false as const };
  const row = await loadRow(businessId, "shiprocket");
  return { configured: true as const, connection: row ? { ...publicConnection(row, userId), needsSignIn: mustSignIn(row), signInBy: row.access_expires_at, ...(row.refresh_ciphertext ? { keptSignedIn: true } : {}) } : null };
}
/** Signs in with the kept password. One that Shiprocket refuses is deleted at once: it is no use, and trying it again could lock the API user. */
async function signInAgain(row: Row, http: Fetch) {
  const same = { account_id: row.account_id, created_at: row.created_at }, now = Date.now();
  const session = await signIn({ email: row.account_name ?? "", password: open(row.refresh_ciphertext!) }, http).catch((error) => {
    if (error instanceof ProviderError && error.code === "login_refused") return null;
    throw error;
  });
  if (!session || session.company !== row.account_id) {
    row.refresh_ciphertext = null;
    await patchRow(row.business_id, "shiprocket", { refresh_ciphertext: null, access_expires_at: new Date(now).toISOString() }, same);
    throw new ProviderError("Shiprocket did not accept the password Threadflo kept, so it was deleted. Sign in again.", "reauthorise", 401);
  }
  const change = { access_ciphertext: seal(session.token), access_expires_at: tokenEnd(session.token, now) };
  Object.assign(row, change);
  await patchRow(row.business_id, "shiprocket", change, same);
  return session.token;
}
/**
 * Asks Shiprocket with the stored sign-in. When that has ended or is refused, and the owner ticked "Keep Threadflo signed
 * in", it signs in again once, however many questions are waiting. Without the tick nothing more is tried.
 */
export function session(row: Row, http: Fetch = fetch) {
  let token = ended(row) ? null : open(row.access_ciphertext), renewing: Promise<string> | null = null, renewed: string | null = null;
  const renew = async () => { token = renewed = await (renewing ||= signInAgain(row, http)); return renewed; };
  const over = () => new ProviderError("The Shiprocket sign-in has ended.", "reauthorise", 401);
  return async <T>(question: (token: string) => Promise<T>): Promise<T> => {
    if (!token && !row.refresh_ciphertext) throw over();
    const first = token ?? await renew();
    try { return await question(first); }
    catch (error) {
      if (!(error instanceof ProviderError) || error.code !== "reauthorise" || first === renewed || !row.refresh_ciphertext) throw error;
      return question(await renew());
    }
  };
}
/** What the connection's row says after a read failed. */
export const readFailed = (error: unknown): Partial<Row> => {
  const known = error instanceof ProviderError ? error : null;
  return { last_error: known?.message ?? "Shiprocket could not be read",
    // Shiprocket ended it early, for example because the API user was changed.
    ...(known?.code === "reauthorise" ? { access_expires_at: new Date().toISOString() } : {}) };
};
/** The owner unticked "Keep Threadflo signed in": the password is deleted. The sign-in it made lasts until it ends. */
export async function forgetPassword(businessId: string) {
  await patchRow(businessId, "shiprocket", { refresh_ciphertext: null });
  return { ok: true as const };
}
export async function readNow(businessId: string, http: Fetch = fetch) {
  requireConfig();
  const row = await loadRow(businessId, "shiprocket");
  if (!row) throw new ProviderError("Connect Shiprocket first", "not_connected", 409);
  try {
    const read = await session(row, http)((token) => readShipments(token, http));
    await patchRow(businessId, "shiprocket", { last_read_at: new Date().toISOString(), last_read_summary: read, last_error: null });
    return { ok: true as const };
  } catch (error) {
    await patchRow(businessId, "shiprocket", readFailed(error));
    throw error;
  }
}
/** Signs the token out at Shiprocket (best effort) and deletes the stored copy either way, with the kept password and everything that was read. */
export async function disconnect(businessId: string, http: Fetch = fetch) {
  const row = await loadRow(businessId, "shiprocket");
  if (!row) return { revokedAtProvider: false };
  let revokedAtProvider = false;
  try { revokedAtProvider = (await send("signOut", { token: open(row.access_ciphertext) }, http)).ok; }
  catch { /* deleting our copy below still ends the connection */ }
  // Parcels, weight differences, the wallet and the address for parcel news go with the connection, in one step.
  const forgot = releasedOn(businessId, "shiprocket") ? await createSupabaseAdminClient().rpc("forget_courier", { p_business: businessId, p_provider: "shiprocket" }) : null;
  // PGRST202: the database has no such function yet, so it holds nothing that was read either.
  if (forgot?.error && forgot.error.code !== "PGRST202") throw new ProviderError("Could not delete what was read from Shiprocket. Try again.", "storage_error", 500);
  // The rest hangs on this row in the database, so it goes even if Threadflo switched the reading off since.
  if (!forgot || forgot.error) await deleteRow(businessId, "shiprocket");
  return { revokedAtProvider };
}
