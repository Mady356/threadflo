import { createHmac } from "node:crypto";
/**
 * Every call Threadflo makes to Meta for a shop's Instagram account, and nothing else. Shapes are from Meta's pages for the
 * Instagram API with Unified Login, read on 26 December 2026 (docs/integrations/instagram.md). No call here has been made
 * against a real account yet: the tests answer in Meta's place.
 */
export const GRAPH = "https://graph.facebook.com", VERSION = "v27.0";
export type Fetch = typeof fetch;
export type App = { appId: string; appSecret: string };
/** What Meta is asked to send for a connected account: messages from buyers, and the shop's own replies with them. */
export const LISTEN_TO = ["messages"];

/**
 * transient: nothing happened, and trying again is safe.  permanent: it will not work as asked.
 * unsure: a post or message may have gone out; never send it again without looking.  signin: the owner has to connect again.
 */
export class InstagramError extends Error {
  constructor(message: string, readonly how: "transient" | "permanent" | "unsure" | "signin", readonly code = "instagram_error", readonly status = 502) { super(message); }
}
const unsure = () => new InstagramError("Instagram did not say whether this went through.", "unsure", "no_clear_answer", 502);
const LIMITED = new Set([4, 17, 32, 613, 80002]);
/** Meta's reasons for refusing a post, in words a shop owner can act on. Its own text is never shown or logged. */
const SAYS: Record<number, string> = {
  2207042: "Instagram allows only so many posts a day from an app, and this account has reached that. Try again tomorrow.",
  2207052: "Instagram could not fetch the photo or video from Threadflo. Try again.",
  2207003: "Instagram took too long to fetch the photo or video. Try again.",
  2207026: "Instagram cannot use this video. It needs an MP4 or MOV file of 3 seconds or more.",
  2207009: "Instagram refused the shape of a photo.",
  2207004: "A photo is too large for Instagram.",
  2207005: "Instagram cannot use this kind of photo.",
  2207050: "Instagram has restricted this account for now. Open Instagram to see why.",
  2207051: "Instagram stopped this because it looked like spam to it. Open Instagram to see why.",
  2207006: "Instagram let this go because it waited too long. Post it again.",
  2207008: "Instagram let this go because it waited too long. Post it again.",
  2207020: "Instagram let this go because it waited too long. Post it again.",
};
/** Why a container failed, from the number Meta leaves in its `status`. */
export const refusal = (status: string | undefined) => SAYS[Number((status ?? "").match(/\d{7}/)?.[0])] ?? "Instagram could not use what was sent. Try again with another photo or video.";

type Options = {
  method?: "GET" | "POST" | "DELETE"; params?: Record<string, string>; body?: Record<string, unknown>; timeout?: number;
  /** A post or a message: if no clear answer comes back, nobody knows whether it happened, so it is never repeated by itself. */
  once?: boolean;
};
type Failed = { error?: { code?: number; error_subcode?: number; is_transient?: boolean } };
export async function graph<T>(app: App, token: string, path: string, o: Options = {}, http: Fetch = fetch): Promise<T> {
  const url = new URL(`${GRAPH}/${VERSION}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(o.params ?? {})) url.searchParams.set(k, v);
  url.searchParams.set("appsecret_proof", createHmac("sha256", app.appSecret).update(token).digest("hex"));
  let res: Response;
  try {
    res = await http(url, { method: o.method ?? "GET", headers: { authorization: `Bearer ${token}`, ...(o.body ? { "content-type": "application/json" } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined, cache: "no-store", signal: AbortSignal.timeout(o.timeout ?? 25_000) });
  } catch {
    throw o.once ? unsure() : new InstagramError("Instagram did not answer. Try again.", "transient", "no_answer", 503);
  }
  const body = (await res.json().catch(() => null)) as (Failed & T) | null, e = body?.error;
  if (res.ok && body && !e) return body;
  const code = e?.code ?? 0, sub = e?.error_subcode ?? 0;
  if (code === 190 || res.status === 401) throw new InstagramError("Instagram has ended Threadflo's access. Connect Instagram again.", "signin", "signin_ended", 401);
  if (sub === 2207027) throw new InstagramError("Instagram is still getting this ready.", "transient", "not_ready", 409);
  if (LIMITED.has(code)) throw new InstagramError("Instagram is limiting requests. Try again in a few minutes.", "transient", "limited", 429);
  if (!e || code === 1 || code === 2 || e.is_transient || res.status >= 500) throw o.once ? unsure() : new InstagramError("Instagram had a problem. Try again.", "transient", "meta_unwell", 503);
  if (code === 10 || code === 200) throw new InstagramError("Instagram did not allow this. The owner may need to connect again and allow it.", "permanent", `meta_${code}_${sub}`, 403);
  throw new InstagramError(SAYS[sub] ?? `Instagram did not accept this (code ${code}${sub ? `/${sub}` : ""}).`, "permanent", `meta_${code}_${sub}`, 400);
}

/** Meta's own sign-in page. The configuration (config_id) fixes what Threadflo may ask for; the owner picks the account there. */
export function loginUrl(c: { appId: string; configId: string; redirectUri: string }, state: string) {
  const url = new URL("https://www.facebook.com/dialog/oauth");
  for (const [k, v] of Object.entries({ client_id: c.appId, config_id: c.configId, redirect_uri: c.redirectUri, response_type: "code", override_default_response_type: "true", state })) url.searchParams.set(k, v);
  return url.toString();
}
export async function exchange(c: App & { redirectUri: string }, code: string, http: Fetch = fetch): Promise<{ token: string; expiresIn: number | null }> {
  const url = new URL(`${GRAPH}/${VERSION}/oauth/access_token`);
  for (const [k, v] of Object.entries({ client_id: c.appId, client_secret: c.appSecret, redirect_uri: c.redirectUri, code })) url.searchParams.set(k, v);
  const res = await http(url, { cache: "no-store", signal: AbortSignal.timeout(25_000) }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: { code?: number } } | null;
  if (!res?.ok || !body?.access_token) throw new InstagramError(`Instagram sign-in was not completed (code ${body?.error?.code ?? res?.status ?? "none"}). Try again.`, "permanent", "exchange_failed", 502);
  return { token: body.access_token, expiresIn: typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : null };
}
/** What Meta says a token is: whose app it belongs to, what it allows, and until when. Asked as the app, not with the token. */
export async function inspect(app: App, token: string, http: Fetch = fetch): Promise<{ valid: boolean; appId: string; scopes: string[]; expiresAt: string | null }> {
  const url = new URL(`${GRAPH}/${VERSION}/debug_token`);
  url.searchParams.set("input_token", token); url.searchParams.set("access_token", `${app.appId}|${app.appSecret}`);
  const res = await http(url, { cache: "no-store", signal: AbortSignal.timeout(25_000) }).catch(() => null);
  const d = ((await res?.json().catch(() => null)) as { data?: { is_valid?: boolean; app_id?: string; scopes?: string[]; granular_scopes?: { scope?: string }[]; expires_at?: number } } | null)?.data;
  if (!res?.ok || !d) throw new InstagramError("Instagram could not confirm the sign-in. Try again.", "transient", "inspect_failed", 503);
  const scopes = [...new Set([...(d.scopes ?? []), ...(d.granular_scopes ?? []).map((g) => g.scope)].filter((s): s is string => typeof s === "string" && Boolean(s)))];
  return { valid: d.is_valid === true, appId: String(d.app_id ?? ""), scopes, expiresAt: d.expires_at ? new Date(d.expires_at * 1000).toISOString() : null };
}

const ID = /^[0-9]{5,25}$/;
/** The Instagram accounts the owner shared in Meta's window. One sign-in can share several. */
export async function sharedAccounts(app: App, token: string, http?: Fetch) {
  const r = await graph<{ data?: { id?: string; username?: string }[] }>(app, token, "me/assigned_instagram_accounts", { params: { fields: "id,username", limit: "50" } }, http);
  return (r.data ?? []).filter((a): a is { id: string; username?: string } => typeof a.id === "string" && ID.test(a.id)).map((a) => ({ id: a.id, username: String(a.username ?? "").slice(0, 60) }));
}
export const clientBusiness = async (app: App, token: string, http?: Fetch) => String((await graph<{ client_business_id?: string }>(app, token, "me", { params: { fields: "client_business_id" } }, http)).client_business_id ?? "").slice(0, 40) || null;
/** Asks Meta to send this account's messages to Threadflo, and to stop. */
export const listen = (app: App, token: string, account: string, http?: Fetch) => graph<{ success?: boolean }>(app, token, `${account}/subscribed_apps`, { method: "POST", params: { subscribed_fields: LISTEN_TO.join(",") } }, http);
export const stopListening = (app: App, token: string, account: string, http?: Fetch) => graph(app, token, `${account}/subscribed_apps`, { method: "DELETE" }, http);
/** Hands Threadflo's access back to Meta. */
export const giveBack = (app: App, token: string, http?: Fetch) => graph(app, token, "me/permissions", { method: "DELETE" }, http);
export const profile = (app: App, token: string, igsid: string, http?: Fetch) => graph<{ name?: string; username?: string }>(app, token, igsid, { params: { fields: "name,username" }, timeout: 6_000 }, http);
export const conversations = (app: App, token: string, account: string, http?: Fetch) => graph<{ data?: { id?: string }[] }>(app, token, `${account}/conversations`, { params: { platform: "instagram", fields: "id,updated_time", limit: "20" } }, http);
export type Said = { id?: string; created_time?: string; message?: string; from?: { id?: string; username?: string }; to?: { data?: { id?: string; username?: string }[] } };
/** Meta gives the 20 newest messages of a conversation and no more. */
export const conversation = (app: App, token: string, id: string, http?: Fetch) => graph<{ messages?: { data?: Said[] } }>(app, token, id, { params: { fields: "messages.limit(20){id,created_time,from,to,message}" } }, http);
export const sendText = (app: App, token: string, account: string, igsid: string, text: string, http?: Fetch) => graph<{ message_id?: string }>(app, token, `${account}/messages`, { method: "POST", body: { recipient: { id: igsid }, message: { text } }, once: true }, http);

/** A container is Instagram's name for a post that is ready but not up yet. Making one twice costs nothing; publishing happens once. */
export async function container(app: App, token: string, account: string, fields: Record<string, unknown>, http?: Fetch): Promise<string> {
  const r = await graph<{ id?: string }>(app, token, `${account}/media`, { method: "POST", body: fields, timeout: 60_000 }, http);
  if (typeof r.id !== "string" || !ID.test(r.id)) throw new InstagramError("Instagram did not accept this. Try again.", "transient", "no_container", 502);
  return r.id;
}
export type ContainerState = "IN_PROGRESS" | "FINISHED" | "PUBLISHED" | "ERROR" | "EXPIRED";
export async function containerState(app: App, token: string, id: string, http?: Fetch): Promise<{ state: ContainerState; why: string }> {
  const r = await graph<{ status_code?: string; status?: string }>(app, token, id, { params: { fields: "status_code,status" } }, http);
  const state = (["IN_PROGRESS", "FINISHED", "PUBLISHED", "ERROR", "EXPIRED"] as const).find((s) => s === r.status_code);
  if (!state) throw new InstagramError("Instagram had a problem. Try again.", "transient", "no_state", 502);
  return { state, why: state === "ERROR" ? refusal(r.status) : "" };
}
export async function publish(app: App, token: string, account: string, creation: string, http?: Fetch): Promise<string> {
  const r = await graph<{ id?: string }>(app, token, `${account}/media_publish`, { method: "POST", body: { creation_id: creation }, once: true, timeout: 60_000 }, http);
  if (typeof r.id !== "string" || !ID.test(r.id)) throw unsure();
  return r.id;
}
export const linkOf = async (app: App, token: string, media: string, http?: Fetch) => { const link = (await graph<{ permalink?: string }>(app, token, media, { params: { fields: "permalink" }, timeout: 8_000 }, http)).permalink; return typeof link === "string" && /^https:\/\/www\.instagram\.com\//.test(link) ? link.slice(0, 300) : null; };
