/**
 * Delhivery (B2C) for merchants. Delhivery has no sign-in page and no read-only token: the merchant pastes
 * their account's API token, and that token could also book or cancel shipments. Threadflo's only guard is
 * this file, so it can build exactly one request: GET shipment tracking for one waybill.
 * Delhivery cannot list shipments, so the merchant gives one of their own waybills to prove the token works.
 */
import { ProviderError, UNSCOPED_TOKEN, deleteRow, loadRow, open, patchRow, publicConnection, saveRow, seal, storageReady } from "./store";

const TRACK = "https://track.delhivery.com/api/v1/packages/json/";
/** Also how a stored connection shows that it needs a new token rather than another try. */
const TOKEN_REFUSED = "Delhivery did not accept this token.";
type Fetch = typeof fetch;
type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : null);
const text = (value: unknown, max = 128) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

export const delhiveryConfig = () => ({ configured: storageReady() });
function requireConfig() {
  if (!delhiveryConfig().configured) throw new ProviderError("Delhivery is not set up in Threadflo yet", "not_configured", 503);
}
export function cleanToken(value: unknown) {
  const token = typeof value === "string" ? value.trim().replace(/^token\s+/i, "") : "";
  if (!/^[A-Za-z0-9._~+/-]{8,4096}$/.test(token)) throw new ProviderError("Paste the whole API token from Delhivery One", "token_invalid", 400);
  return token;
}
export function cleanWaybill(value: unknown) {
  const waybill = typeof value === "string" ? value.replace(/\s+/g, "") : "";
  if (!/^\d{8,30}$/.test(waybill)) throw new ProviderError("Enter one waybill number, digits only", "waybill_invalid", 400);
  return waybill;
}

/** The one request this integration can make. Returns status facts only; customer details are never kept. */
export async function track(token: string, waybill: string, http: Fetch = fetch) {
  const url = new URL(TRACK);
  url.searchParams.set("waybill", waybill);
  let res: Response;
  try {
    res = await http(url, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { accept: "application/json", authorization: `Token ${token}` } });
  } catch { throw new ProviderError("Delhivery did not answer. Try again.", "read_failed", 502); }
  if (res.status === 401 || res.status === 403)
    throw new ProviderError(TOKEN_REFUSED, "reauthorise", 401);
  if (res.status === 429) throw new ProviderError("Delhivery is limiting requests. Try again in a few minutes.", "rate_limited", 429);
  if (!res.ok) throw new ProviderError(`Delhivery could not be read (${res.status})`, "read_failed", 502);
  const body = obj(await res.json().catch(() => null));
  if (!body) throw new ProviderError("Delhivery sent an answer Threadflo could not read", "read_failed", 502);
  const shipments = Array.isArray(body.ShipmentData) ? body.ShipmentData.map((entry) => obj(obj(entry)?.Shipment)) : [];
  if (!shipments.length) throw new ProviderError("No shipment found in this account.", "waybill_not_found", 404);
  const shipment = shipments[0];
  if (shipments.length !== 1 || !shipment || String(shipment.AWB ?? "") !== waybill)
    throw new ProviderError("Delhivery answered for a different shipment", "read_failed", 502);
  const status = obj(shipment.Status);
  return { client: text(shipment.Client), waybill, shipmentStatus: text(status?.Status), statusAt: text(status?.StatusDateTime, 40) };
}

export async function connect(input: { token: unknown; waybill: unknown; businessId: string; userId: string }, http: Fetch = fetch) {
  requireConfig();
  const token = cleanToken(input.token), waybill = cleanWaybill(input.waybill);
  const { client, ...read } = await track(token, waybill, http);
  const now = new Date().toISOString();
  await saveRow({
    business_id: input.businessId, provider: "delhivery", connected_by: input.userId, account_id: client ?? "Not shown by Delhivery", account_name: null,
    access_ciphertext: seal(token), refresh_ciphertext: null, access_expires_at: null, refresh_expires_at: null,
    granted_scope: [UNSCOPED_TOKEN], last_read_at: now, last_read_summary: read, last_error: null, created_at: now,
  });
  return { ok: true as const };
}
export async function status(businessId: string, userId?: string) {
  if (!delhiveryConfig().configured) return { configured: false as const };
  const row = await loadRow(businessId, "delhivery");
  return { configured: true as const, connection: row ? { ...publicConnection(row, userId), needsToken: row.last_error === TOKEN_REFUSED } : null };
}
/** Tracks the same waybill again. */
export async function readNow(businessId: string, http: Fetch = fetch) {
  requireConfig();
  const row = await loadRow(businessId, "delhivery");
  if (!row) throw new ProviderError("Connect Delhivery first", "not_connected", 409);
  try {
    const { client, ...read } = await track(open(row.access_ciphertext), cleanWaybill(row.last_read_summary?.waybill), http);
    if (client && row.account_id !== client && row.account_id !== "Not shown by Delhivery")
      throw new ProviderError("Delhivery answered for a different account. Connect again.", "account_mismatch", 403);
    await patchRow(businessId, "delhivery", { last_read_at: new Date().toISOString(), last_read_summary: read, last_error: null });
    return { ok: true as const };
  } catch (error) {
    await patchRow(businessId, "delhivery", { last_error: error instanceof ProviderError ? error.message : "Delhivery could not be read" });
    throw error;
  }
}
/** Deletes Threadflo's copy. Delhivery has no way to revoke a token from here. */
export async function disconnect(businessId: string) {
  await deleteRow(businessId, "delhivery");
  return { revokedAtProvider: false };
}
