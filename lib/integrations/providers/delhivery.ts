/**
 * Delhivery (B2C) for merchants. Delhivery has no sign-in page and no read-only token: the merchant pastes
 * their account's API token, and that token could also book or cancel shipments. Threadflo's only guard is
 * this file, so it can build exactly one request: GET shipment tracking, for one waybill or for up to 50 at once.
 * It can build no other: no booking, no cancelling, no pickup, no answer to a failed delivery. `ask` is the only
 * function here that is handed to `http`, and its address is fixed.
 * Delhivery cannot list shipments, so the merchant gives one of their own waybills to prove the token works.
 *
 * Sources: the address, the answer's fields and "750 requests per 5 minutes" are on Delhivery's own older pages
 * (https://delhivery-express-api-doc.readme.io/reference/order-tracking-api and /testtrack-order, read 1 Jan 2027).
 * "Up to 50 waybills" is from its current pages, as noted in docs/integrations/research/shiprocket-delhivery.
 */
import { ProviderError, UNSCOPED_TOKEN, deleteRow, loadRow, open, patchRow, publicConnection, saveRow, seal, storageReady } from "./store";

const TRACK = "https://track.delhivery.com/api/v1/packages/json/";
/** Also how a stored connection shows that it needs a new token rather than another try. */
export const TOKEN_REFUSED = "Delhivery did not accept this token.";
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

/** The most waybills Delhivery takes in one call. */
export const MOST_WAYBILLS = 50;
/** The one request this integration can make. The body holds the receiver's details: nothing outside this file ever gets it. */
async function ask(token: string, waybills: string[], http: Fetch): Promise<Obj> {
  const url = new URL(TRACK);
  url.searchParams.set("waybill", waybills.join(","));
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
  if (!body) throw unreadable();
  return body;
}
const unreadable = () => new ProviderError("Delhivery sent an answer Threadflo could not read", "read_failed", 502);

/** One waybill. Returns status facts only; customer details are never kept. */
export async function track(token: string, waybill: string, http: Fetch = fetch) {
  const body = await ask(token, [waybill], http);
  const shipments = Array.isArray(body.ShipmentData) ? body.ShipmentData.map((entry) => obj(obj(entry)?.Shipment)) : [];
  if (!shipments.length) throw new ProviderError("No shipment found in this account.", "waybill_not_found", 404);
  const shipment = shipments[0];
  if (shipments.length !== 1 || !shipment || String(shipment.AWB ?? "") !== waybill)
    throw new ProviderError("Delhivery answered for a different shipment", "read_failed", 502);
  const status = obj(shipment.Status);
  return { client: text(shipment.Client), waybill, shipmentStatus: text(status?.Status), statusAt: text(status?.StatusDateTime, 40) };
}

/** What is kept of one parcel in an answer. Times are ISO. Nothing here says who it is for or where they live. */
export type Tracked = {
  waybill: string; client: string | null; type: string | null; status: string | null; at: string | null;
  /** The hub Delhivery names, without the state: "Pune hub". */
  place: string | null;
  cashOnDelivery: boolean | null; collect: number | null; tries: number | null;
  /** Delhivery's remark, only while a parcel waits at a hub: the one time it can say why a delivery failed. */
  remark: string | null;
  pickedUpAt: string | null; returnedAt: string | null;
  scans: { at: string; type: string | null; scan: string | null }[];
};
/** Delhivery writes a time with no zone. It is read as India's, which is where it works; not confirmed by its pages. */
function time(value: unknown): string | null {
  const given = text(value, 40);
  if (!given || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(given)) return null;
  const at = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(given) ? given : given + "+05:30");
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}
const strings = (value: unknown): string[] => typeof value === "string" ? [value.trim()] : Array.isArray(value) ? value.flatMap(strings) : obj(value) ? Object.values(value as Obj).flatMap(strings) : [];
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Six or more digits, also when spaces or dashes split them: a phone number, a PIN code, a code to give at the door. */
const DIGITS = /\+?\d(?:[\s().-]{0,2}\d){5,}/g;
/** Delhivery's remarks are typed by people. Anything in one that names the receiver, as the same answer gives them, is taken out. */
function impersonal(shipment: Obj) {
  const person = obj(shipment.Consignee) ?? {}, names = [...strings(person.Name), ...strings(obj(shipment.Status)?.RecievedBy), ...strings(obj(shipment.Status)?.ReceivedBy)];
  const words = names.flatMap((name) => name.split(/[^\p{L}\p{N}]+/u)).filter((word) => word.length > 1);
  const lines = Object.entries(person).filter(([key]) => /address/i.test(key)).flatMap(([, value]) => strings(value)).filter((line) => line.length > 3);
  const personal = [...lines, ...words].sort((a, b) => b.length - a.length).map((value) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(value)}(?![\\p{L}\\p{N}])`, "giu"));
  const clean = (value: string) => personal.reduce((left, part) => left.replace(part, " "), value).replace(/\S+@\S+/g, " ").replace(DIGITS, " ").replace(/\s+/g, " ").replace(/^[\s,.:;|-]+|[\s,:;|-]+$/g, "");
  return {
    remark: (value: unknown) => { const given = text(value, 2000); return given ? clean(given).slice(0, 120).trim() || null : null; },
    /** A hub's name as Delhivery writes one: "Bengaluru_East (Karnataka)". Anything else, or anything personal in it, is left out. */
    place(value: unknown) {
      const given = text(value, 120);
      if (!given || !/^[\p{L}\p{N} _.-]+(?:\([\p{L} &]+\))?$/u.test(given) || clean(given) !== given.replace(/\s+/g, " ")) return null;
      return given.replace(/\(.*$/, "").replace(/_+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || null;
    },
  };
}
const whole = (value: unknown) => { const n = typeof value === "string" && value.trim() ? Number(value) : value; return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null; };
function kept(shipment: Obj, waybill: string): Tracked {
  const status = obj(shipment.Status), words = impersonal(shipment), now = text(status?.Status, 60)?.match(/^[a-z][a-z /-]*$/i)?.[0] ?? null, order = text(shipment.OrderType, 20) ?? "";
  const cashOnDelivery = /^cod$/i.test(order) ? true : /^pre-?paid$/i.test(order) ? false : null, tries = whole(shipment.DispatchCount);
  const scans = (Array.isArray(shipment.Scans) ? shipment.Scans : []).flatMap((entry) => {
    const scan = obj(obj(entry)?.ScanDetail), at = time(scan?.ScanDateTime) ?? time(scan?.StatusDateTime);
    return at ? [{ at, type: text(scan?.ScanType, 10), scan: text(scan?.Scan, 60) }] : [];
  });
  return {
    waybill, client: text(shipment.Client), type: text(status?.StatusType, 10), status: now, at: time(status?.StatusDateTime), place: words.place(status?.StatusLocation),
    cashOnDelivery, collect: cashOnDelivery ? whole(shipment.CODAmount) : null, tries: tries !== null && Number.isInteger(tries) && tries <= 20 ? tries : null,
    remark: /^(?:pending|undelivered|not delivered)$/i.test(now ?? "") ? words.remark(status?.Instructions) : null,
    pickedUpAt: time(shipment.PickUpDate), returnedAt: time(shipment.ReturnedDate), scans,
  };
}
/**
 * Up to 50 waybills in one call. A waybill Delhivery does not know is simply not in the answer. An answer that speaks of
 * a waybill nobody asked about, or of one twice, is refused whole.
 */
export async function trackMany(token: string, waybills: string[], http: Fetch = fetch): Promise<Tracked[]> {
  const asked = new Set(waybills.map(cleanWaybill));
  if (!asked.size || asked.size > MOST_WAYBILLS) throw new ProviderError(`Ask for 1 to ${MOST_WAYBILLS} waybills at once`, "waybill_invalid", 400);
  const body = await ask(token, [...asked], http);
  if (!Array.isArray(body.ShipmentData)) {
    // With none of them known, Delhivery answers with a sentence and no list. Its wording is not on any page that could be read.
    if (/waybill|awb|shipment|package|no data|does not exist|not found/i.test(text(body.Error, 300) ?? "") && !/required/i.test(text(body.Error, 300) ?? "")) return [];
    throw unreadable();
  }
  return body.ShipmentData.map((entry) => {
    const shipment = obj(obj(entry)?.Shipment), waybill = String(shipment?.AWB ?? "");
    if (!shipment || !asked.delete(waybill)) throw new ProviderError("Delhivery answered for a different shipment", "read_failed", 502);
    return kept(shipment, waybill);
  });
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
