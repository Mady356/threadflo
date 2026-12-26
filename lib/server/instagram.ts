import { randomUUID } from "node:crypto";
import { InstagramError, clientBusiness, container, containerState, conversation, conversations, exchange, giveBack, inspect, linkOf, listen, profile, publish, sendText, sharedAccounts, stopListening, type Fetch } from "@/lib/instagram/graph";
import { STORY, cleanPhoto, fitPhoto, frameFor, PhotoProblem } from "@/lib/instagram/media";
import { aboutLine, captionProblem, KEEP, kindsFor, leftToAnswer, PHOTOS_MOST, REPLY_MOST, said, VIDEO_MOST, VIDEO_TYPES, WEEK, WINDOW, type About, type InstagramChange, type InstagramRow, type InstagramView, type Kind, type Post, type Made, type PostKind, type Step, type Thread } from "@/lib/instagram/model";
import { makeReel, type Look } from "@/lib/instagram/reel";
import { instagramConfig, instagramMakeOn, instagramOn, instagramReplyOn, wordsAi } from "@/lib/instagram/release";
import { GROUNDS, NO_STYLE, type StyleChange } from "@/lib/instagram/style";
import type { Told } from "@/lib/instagram/webhook";
import { decryptSecret, encryptSecret } from "@/lib/integrations/accounting/crypto";
import { AuthError } from "@/lib/server/auth";
import { changeStyle, readStyle, STYLE_CHANGES } from "@/lib/server/instagram-style";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
/**
 * A shop's Instagram account (docs/integrations/instagram.md): connecting it, keeping what buyers write, and putting up a
 * post a person pressed Post on. A post is published once: when Instagram gives no clear answer it stops and says so.
 * With nothing connected a post can still be made here, and the person shares it from the phone.
 */
export type Who = { businessId: string; userId: string };
type DB = Pick<ReturnType<typeof createSupabaseAdminClient>, "from" | "rpc" | "storage">;
/** What tests replace: the database, Meta, the clock, waiting, and the video program. */
export type World = { db: DB; http?: Fetch; now: () => number; wait: (ms: number) => Promise<void>; reel: typeof makeReel };
export const world = (): World => ({ db: createSupabaseAdminClient(), now: Date.now, wait: (ms) => new Promise((done) => setTimeout(done, ms)), reel: makeReel });
export const BUCKET = "threadflo-instagram-private";

type Account = { business_id: string; account_id: string | null; username: string | null; token_ciphertext: string; token_expires_at: string | null; scopes: string[]; choices: { id: string; username: string }[]; listening: boolean; paused_at: string | null; history_at: string | null; last_error: string | null; created_at: string };
type Buyer = { id: string; igsid: string; username: string | null; name: string | null; asked_at: string | null; answered_at: string | null; done_at: string | null; last_kind: Kind | null; last_text: string | null; about: About | null };
type Photo = { path: string; wide: number; tall: number };
type PostRow = { id: string; business_id: string; kind: PostKind | null; caption: string; photos: Photo[]; video: { path: string; type: string; size: number; ready?: boolean } | null; step: string; pressed_at: string | null; claimed_at: string | null; tries: number; containers: { main?: string }; files: string[]; media_id: string | null; link: string | null; error: string | null; created_at: string; posted_at: string | null };
const MINUTE = 60_000, STALE = 6 * MINUTE, PATIENCE = 30 * MINUTE, TRIES = 3;
const iso = (ms: number) => new Date(ms).toISOString(), at = (v: string | null) => (v ? Date.parse(v) : 0);
const got = <T,>(r: { data: unknown; error: unknown }): T => { if (r.error) throw new AuthError("Threadflo could not reach its records. Try again.", 503); return r.data as T; };

const NEEDED = ["instagram_basic", "instagram_manage_messages"], POST = "instagram_content_publish";
/** Anything granted beyond this is handed back. Adverts above all: Threadflo never touches them. */
export const ALLOWED = [...NEEDED, POST, "business_management", "pages_show_list", "public_profile"];

const accountOf = async (w: World, business: string) => got<Account | null>(await w.db.from("instagram_accounts").select("*").eq("business_id", business).maybeSingle());
const setAccount = async (w: World, business: string, set: Partial<Account>) => { got(await w.db.from("instagram_accounts").update({ ...set, updated_at: iso(w.now()) }).eq("business_id", business).select("business_id")); };
const ended = (w: World, a: Account) => Boolean(a.token_expires_at && at(a.token_expires_at) <= w.now());
function app() { const c = instagramConfig(); if (!c.configured || !c.key) throw new AuthError("Instagram is not set up in Threadflo yet.", 503); return { ...c, key: c.key }; }
const tokenOf = (a: Account) => decryptSecret(a.token_ciphertext, app().key);
/** Runs something at Meta. When Meta says the sign-in has ended, that is remembered, so the owner is asked to connect again. */
async function atMeta<T>(w: World, business: string, run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) { if (e instanceof InstagramError && e.how === "signin") await setAccount(w, business, { token_expires_at: iso(w.now()), listening: false }); throw e; }
}
async function ready(w: World, business: string) {
  const a = await accountOf(w, business);
  if (!a?.account_id) throw new AuthError("Connect Instagram first.", 409);
  if (ended(w, a)) throw new AuthError("Instagram has ended Threadflo's access. Connect Instagram again.", 409);
  return { a, account: a.account_id, token: tokenOf(a) };
}
const remove = async (w: World, paths: string[]) => { const all = paths.filter(Boolean); if (!all.length) return true; const { error } = await w.db.storage.from(BUCKET).remove(all); if (error) console.error("[instagram] files left in storage", all.length); return !error; };
const filesOf = (p: PostRow) => [...p.photos.map((x) => x.path), ...(p.video ? [p.video.path] : []), ...p.files];

// ---- connecting ----
export async function connect(w: World, who: Who, code: string): Promise<void> {
  const c = app(), { token, expiresIn } = await exchange(c, code, w.http), told = await inspect(c, token, w.http);
  const refuse = async (message: string, why: string): Promise<never> => { await giveBack(c, token, w.http).catch(() => {}); throw new InstagramError(message, "permanent", why, 403); };
  if (!told.valid || told.appId !== c.appId) return refuse("Instagram sign-in was not completed. Try again.", "not_ours");
  if (told.scopes.some((s) => !ALLOWED.includes(s))) return refuse("Meta granted more than Threadflo asks for.", "extra_permissions");
  if (NEEDED.some((s) => !told.scopes.includes(s))) return refuse("Threadflo needs permission to read messages.", "missing_permissions");
  const accounts = await sharedAccounts(c, token, w.http);
  if (!accounts.length) return refuse("No Instagram account was shared.", "no_accounts");
  const old = await accountOf(w, who.businessId), same = accounts.find((a) => a.id === old?.account_id);
  // Another account: what was kept belongs to the old one, and goes with it.
  if (old?.account_id && !same) await forget(w, old);
  const chosen = same ?? (accounts.length === 1 ? accounts[0] : null);
  const row = {
    business_id: who.businessId, account_id: chosen?.id ?? null, username: chosen?.username ?? null, token_ciphertext: encryptSecret(token, c.key), scopes: told.scopes, choices: chosen ? [] : accounts,
    token_expires_at: told.expiresAt ?? (expiresIn ? iso(w.now() + expiresIn * 1000) : null), client_business_id: await clientBusiness(c, token, w.http).catch(() => null),
    listening: false, paused_at: null, last_error: null, connected_by: who.userId, updated_at: iso(w.now()),
  };
  const saved = await w.db.from("instagram_accounts").upsert(row, { onConflict: "business_id" });
  if (saved.error) { if ((saved.error as { code?: string }).code === "23505") return refuse("This account is connected to another business.", "taken"); throw new InstagramError("The connection could not be saved.", "transient", "storage_error", 503); }
  if (chosen) await startListening(w, who.businessId, chosen.id, token);
}
async function startListening(w: World, business: string, account: string, token: string) {
  try { await atMeta(w, business, () => listen(app(), token, account, w.http)); await setAccount(w, business, { listening: true, last_error: null }); }
  catch (e) { await setAccount(w, business, { listening: false, last_error: e instanceof InstagramError ? e.message.slice(0, 300) : "Instagram did not confirm that it will send messages." }); }
}
/** Deletes everything kept for this account. */
async function forget(w: World, a: Account) {
  const posts = got<PostRow[]>(await w.db.from("instagram_posts").select("*").eq("business_id", a.business_id));
  if (!(await remove(w, posts.flatMap(filesOf)))) throw new AuthError("Some photos could not be deleted. Nothing was disconnected. Try again.", 503);
  got(await w.db.from("instagram_posts").delete().eq("business_id", a.business_id).select("id"));
  got(await w.db.from("instagram_accounts").delete().eq("business_id", a.business_id).select("business_id"));
}

// ---- what buyers write ----
/** Stores what Meta sent before Meta gets its answer. Returns the businesses that got something new. */
export async function receive(w: World, told: Told[]): Promise<string[]> {
  const recent = told.filter((t) => at(t.at) > w.now() - KEEP), found = new Set<string>(); if (!recent.length) return [];
  const accounts = new Map(got<Account[]>(await w.db.from("instagram_accounts").select("*").in("account_id", [...new Set(recent.map((t) => t.account))])).map((a) => [a.account_id!, a]));
  for (const t of recent) {
    const a = accounts.get(t.account); if (!a) continue;
    // Taking a message back counts even while reading is stopped: the copy has to go.
    if (t.is === "unsent") { got(await w.db.rpc("instagram_unsent", { p_business: a.business_id, p_igsid: t.buyer, p_mid: t.mid, p_at: t.at })); continue; }
    if (a.paused_at || !instagramOn(a.business_id)) continue;
    if (got<boolean>(await w.db.rpc("instagram_received", { p_business: a.business_id, p_igsid: t.buyer, p_mid: t.mid, p_own: t.own, p_kind: t.kind, p_body: t.text, p_about: t.about, p_at: t.at }))) found.add(a.business_id);
  }
  return [...found];
}
/** Afterwards, and never in the way of a message: who wrote, and deleting what is 30 days old. */
export async function tidyUp(w: World, businesses: string[]) {
  await deleteOld(w);
  for (const business of businesses) {
    const a = await accountOf(w, business); if (!a?.account_id || ended(w, a)) continue;
    const unnamed = got<Buyer[]>(await w.db.from("instagram_buyers").select("id,igsid").eq("business_id", business).is("named_at", null).limit(20));
    for (const b of unnamed) {
      const p = await profile(app(), tokenOf(a), b.igsid, w.http).catch(() => null);
      got(await w.db.from("instagram_buyers").update({ named_at: iso(w.now()), ...(p?.username ? { username: p.username.slice(0, 60) } : {}), ...(p?.name ? { name: p.name.slice(0, 120) } : {}) }).eq("id", b.id).select("id"));
    }
  }
}
async function deleteOld(w: World) {
  const old = iso(w.now() - KEEP);
  got(await w.db.from("instagram_messages").delete().lt("sent_at", old).select("mid"));
  // Who wrote goes with what they wrote.
  got(await w.db.from("instagram_buyers").delete().lt("asked_at", old).select("id"));
  got(await w.db.from("instagram_buyers").delete().is("asked_at", null).lt("answered_at", old).select("id"));
}
async function readHistory(w: World, business: string) {
  const { account, token } = await ready(w, business), c = app();
  await atMeta(w, business, async () => {
    for (const { id } of (await conversations(c, token, account, w.http)).data ?? []) {
      if (!id) continue;
      for (const m of (await conversation(c, token, id, w.http)).messages?.data ?? []) {
        const own = m.from?.id === account, other = own ? m.to?.data?.[0] : m.from, sent = Date.parse(m.created_time ?? "");
        if (!m.id || !other?.id || !/^[0-9]{5,25}$/.test(other.id) || !(sent > w.now() - KEEP)) continue;
        got(await w.db.rpc("instagram_received", { p_business: business, p_igsid: other.id, p_mid: m.id, p_own: own, p_kind: m.message ? "text" : "other", p_body: (m.message ?? "").slice(0, 2000), p_about: null, p_at: iso(sent) }));
        if (other.username) got(await w.db.from("instagram_buyers").update({ username: other.username.slice(0, 60) }).eq("business_id", business).eq("igsid", other.id).select("id"));
      }
    }
  });
  await setAccount(w, business, { history_at: iso(w.now()) });
}
const nameOf = (b: Buyer) => (b.username ? `@${b.username}` : b.name || "Someone on Instagram");
const wordsOf = (kind: Kind | null, text: string | null) => said(kind ?? "other", text);

// ---- looking ----
const SEEN: Record<string, Step> = { draft: "draft", queued: "posting", preparing: "posting", made: "posting", publishing: "posting", held: "held", posted: "posted", failed: "failed", unsure: "unsure" };
const LISTED = ["queued", "preparing", "made", "publishing", "held", "posted", "failed", "unsure"];
const NOTHING: InstagramView = { may: { make: false, write: false, connect: false }, style: NO_STYLE, state: "unavailable", account: null, choices: [], paused: false, listening: false, trouble: "", canPost: false, canReply: false, canMakeVideo: false, waiting: [], posts: [], historyAt: null };
export async function readInstagram(w: World, business: string): Promise<InstagramView> {
  const c = instagramConfig(), open = c.configured && instagramOn(business), may = { make: instagramMakeOn(business), write: Boolean(wordsAi()), connect: open };
  const here = { ...NOTHING, may, style: await readStyle(w.db, business, w.now()), canMakeVideo: Boolean(c.ffmpeg) }; await clearLeft(w);
  if (!open) return here;
  const a = await accountOf(w, business); if (!a) return { ...here, state: "not_connected" };
  const base = { ...here, choices: a.choices, trouble: a.last_error ?? "" };
  if (!a.account_id) return { ...base, state: ended(w, a) ? "not_connected" : "choose" };
  await deleteOld(w);
  const [buyers, posts] = await Promise.all([
    w.db.from("instagram_buyers").select("*").eq("business_id", business).gte("asked_at", iso(w.now() - WEEK)).order("asked_at", { ascending: true }).limit(500),
    w.db.from("instagram_posts").select("*").eq("business_id", business).in("step", LISTED).order("created_at", { ascending: false }).limit(20),
  ]);
  const waiting = got<Buyer[]>(buyers).filter((b) => at(b.asked_at) > Math.max(at(b.answered_at), at(b.done_at))).map((b) => ({ id: b.id, name: nameOf(b), last: wordsOf(b.last_kind, b.last_text), kind: b.last_kind ?? ("other" as Kind), about: aboutLine(b.about), at: b.asked_at!, left: leftToAnswer(b.asked_at!, w.now()) }));
  return {
    ...base, state: ended(w, a) ? "expired" : "connected", account: { username: a.username ?? "", since: a.created_at }, paused: Boolean(a.paused_at), listening: a.listening, historyAt: a.history_at,
    canPost: a.scopes.includes(POST), canReply: instagramReplyOn(business),
    // Those who can still be answered first, the shortest time left on top.
    waiting: [...waiting.filter((x) => x.left > 0), ...waiting.filter((x) => x.left <= 0).reverse()], posts: got<PostRow[]>(posts).map(seen),
  };
}
/** The row under Connections: nothing where it is off, and how many buyers wait once an account is connected. */
export async function instagramRow(business: string, w: World = world()): Promise<InstagramRow | null> {
  if (!instagramMakeOn(business)) return null;
  const open = instagramConfig().configured && instagramOn(business), a = open ? await accountOf(w, business) : null;
  if (!a?.account_id) return { username: "", value: open ? "Connect" : "Open" };
  if (ended(w, a)) return { username: a.username ?? "", value: "Connect again" };
  const n = got<Buyer[]>(await w.db.from("instagram_buyers").select("asked_at,answered_at,done_at").eq("business_id", business).gte("asked_at", iso(w.now() - WINDOW)).limit(500)).filter((b) => at(b.asked_at) > Math.max(at(b.answered_at), at(b.done_at))).length;
  return { username: a.username ?? "", value: n ? `${n} to answer` : "Connected" };
}
const seen = (p: PostRow): Post => ({ id: p.id, kind: p.kind, caption: p.caption, photos: p.photos.length, video: Boolean(p.video), step: SEEN[p.step] ?? "failed", note: p.error ?? "", link: p.link, at: p.posted_at ?? p.created_at });
export async function readThread(w: World, business: string, id: string): Promise<Thread> {
  const b = got<Buyer | null>(await w.db.from("instagram_buyers").select("*").eq("business_id", business).eq("id", id).maybeSingle()); if (!b) throw new AuthError("This chat is no longer kept.", 404);
  const lines = got<{ mid: string; own: boolean; kind: Kind; body: string | null; about: About | null; sent_at: string }[]>(await w.db.from("instagram_messages").select("mid,own,kind,body,about,sent_at").eq("buyer_id", b.id).order("sent_at", { ascending: false }).limit(50));
  return { id: b.id, name: nameOf(b), left: b.asked_at ? leftToAnswer(b.asked_at, w.now()) : 0, lines: lines.reverse().map((l) => ({ id: l.mid, own: l.own, kind: l.kind, text: wordsOf(l.kind, l.body), about: aboutLine(l.about), at: l.sent_at })) };
}

// ---- posts ----
const postOf = async (w: World, business: string, id: string) => { const p = got<PostRow | null>(await w.db.from("instagram_posts").select("*").eq("business_id", business).eq("id", id).maybeSingle()); if (!p) throw new AuthError("This post is no longer here.", 404); return p; };
/** Moves a post on only if it still stands where this request saw it. Two requests can never both do the same step. */
async function move(w: World, p: PostRow, from: string, set: Partial<PostRow>): Promise<PostRow | null> {
  let q = w.db.from("instagram_posts").update({ ...set, updated_at: iso(w.now()) }).eq("id", p.id).eq("step", from);
  if (p.claimed_at) q = q.eq("claimed_at", p.claimed_at);
  return got<PostRow[]>(await q.select("*"))[0] ?? null;
}
async function draft(w: World, who: Who, id?: string): Promise<PostRow> {
  if (id) { const p = await postOf(w, who.businessId, id); if (p.step !== "draft") throw new AuthError("This post cannot be changed any more.", 409); return p; }
  await clearLeft(w);
  return got<PostRow[]>(await w.db.from("instagram_posts").insert({ business_id: who.businessId, created_by: who.userId }).select("*"))[0];
}
/** What nobody finished, or shared from the phone, goes a day later: any shop's, whenever a shop looks here. */
export async function clearLeft(w: World) {
  const left = got<PostRow[]>(await w.db.from("instagram_posts").select("*").in("step", ["draft", "making", "ready"]).lt("created_at", iso(w.now() - 24 * 60 * MINUTE)).limit(50));
  for (const p of left) if (await remove(w, filesOf(p))) got(await w.db.from("instagram_posts").delete().eq("id", p.id).eq("step", p.step).select("id"));
}
/** One photo, cleaned and kept in private storage until the post is up. The first makes the draft. */
export async function addPhoto(w: World, who: Who, bytes: Buffer, id?: string): Promise<{ id: string }> {
  if (!instagramMakeOn(who.businessId)) throw new AuthError("This is not available yet.", 404);
  const photo = await cleanPhoto(bytes).catch((e) => { throw new AuthError(e instanceof PhotoProblem ? e.message : "This photo cannot be opened.", 400); });
  const p = await draft(w, who, id); if (p.video || p.photos.length >= PHOTOS_MOST) throw new AuthError(`Choose up to ${PHOTOS_MOST} photos, or one video.`, 400);
  const path = `${who.businessId}/${p.id}/${randomUUID()}.jpg`; await store(w, path, photo.bytes, "image/jpeg");
  got(await w.db.from("instagram_posts").update({ photos: [...p.photos, { path, wide: photo.wide, tall: photo.tall }] }).eq("id", p.id).eq("step", "draft").select("id"));
  return { id: p.id };
}
async function store(w: World, path: string, bytes: Buffer, contentType: string) { const { error } = await w.db.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: true }); if (error) throw new AuthError("The photo could not be kept. Try again.", 503); }
async function canPost(w: World, business: string) { const r = await ready(w, business); if (!r.a.scopes.includes(POST)) throw new AuthError("Threadflo was not allowed to post. Connect Instagram again and allow it.", 409); return r; }
/** Instagram fetches the file itself, from a link that works for an hour. */
async function lent(w: World, path: string) { const { data, error } = await w.db.storage.from(BUCKET).createSignedUrl(path, 3600); if (error || !data?.signedUrl) throw new InstagramError("The photo could not be prepared. Try again.", "transient", "storage_error", 503); return data.signedUrl; }
async function load(w: World, path: string) { const { data, error } = await w.db.storage.from(BUCKET).download(path); if (error || !data) throw new InstagramError("The photo could not be opened. Try again.", "transient", "storage_error", 503); return Buffer.from(await data.arrayBuffer()); }

/** The finished pictures, or the one video, of a post made from photos: in Instagram's shape and the owner's style. */
async function finished(w: World, p: PostRow): Promise<Buffer[]> {
  const photos = await Promise.all(p.photos.map((x) => load(w, x.path))), { understood } = await readStyle(w.db, p.business_id, w.now()), ground = understood?.ground ?? null;
  if (p.kind === "slideshow") { const look: Look = { pace: understood?.pace ?? undefined, ground: ground && ground !== "photo" ? GROUNDS[ground].colour : undefined }; return [await w.reel(instagramConfig().ffmpeg, photos, look)]; }
  const frame = p.kind === "story" ? STORY : frameFor(p.photos[0]), out: Buffer[] = [];
  for (const x of p.kind === "story" ? photos.slice(0, 1) : photos) out.push((await fitPhoto(x, frame, ground ? GROUNDS[ground].colour : undefined)).bytes);
  return out;
}
/** Puts a post together for the person to share from the phone. Safe to call twice: only one request does the work. */
export async function makeFiles(w: World, business: string, id: string): Promise<void> {
  const seen = await postOf(w, business, id); if (seen.step !== "making" || seen.claimed_at) return;
  const mine = got<PostRow[]>(await w.db.from("instagram_posts").update({ claimed_at: iso(w.now()) }).eq("id", id).eq("step", "making").is("claimed_at", null).select("*"))[0]; if (!mine) return;
  const files: string[] = [], type = mine.kind === "slideshow" ? "mp4" : "jpg";
  try {
    for (const bytes of await finished(w, mine)) { const path = `${business}/${id}/out/${randomUUID()}.${type}`; await store(w, path, bytes, type === "mp4" ? "video/mp4" : "image/jpeg"); files.push(path); }
    if (!(await move(w, mine, "making", { step: "ready", files }))) await remove(w, files);
  } catch (e) {
    console.error("[instagram] making", e instanceof Error ? e.name : "unknown"); await remove(w, files);
    await move(w, mine, "making", { step: "draft", claimed_at: null, error: e instanceof AuthError || e instanceof InstagramError || e instanceof PhotoProblem ? reason(e) : "This could not be made. Try again." });
  }
}
export async function readMade(w: World, business: string, id: string): Promise<Made> {
  let p: PostRow | null = await postOf(w, business, id);
  if (p.step === "making" && p.claimed_at && w.now() - at(p.claimed_at) > STALE) p = (await move(w, p, "making", { step: "draft", claimed_at: null, error: "This took too long. Try again." })) ?? (await postOf(w, business, id));
  if (p.step === "ready") return { step: "ready", note: "", files: await Promise.all(p.files.map(async (f) => ({ url: await lent(w, f), type: f.endsWith(".mp4") ? "video/mp4" as const : "image/jpeg" as const }))) };
  return p.step === "making" ? { step: "making", note: "", files: [] } : { step: "stopped", note: p.error ?? "This could not be made. Try again.", files: [] };
}

/** Hands the photos or video to Instagram, which gets them ready. Nothing is up yet. */
async function prepare(w: World, p: PostRow): Promise<{ main: string; files: string[] }> {
  const { account, token } = await canPost(w, p.business_id), c = app(), files: string[] = [], make = (fields: Record<string, unknown>) => container(c, token, account, fields, w.http);
  const out = async (bytes: Buffer, type: "jpg" | "mp4") => { const path = `${p.business_id}/${p.id}/out/${randomUUID()}.${type}`; await store(w, path, bytes, type === "jpg" ? "image/jpeg" : "video/mp4"); files.push(path); return lent(w, path); };
  const caption = p.kind === "story" || !p.caption ? {} : { caption: p.caption };
  try {
    if (p.video) return { main: await make({ media_type: p.kind === "story" ? "STORIES" : "REELS", video_url: await lent(w, p.video.path), ...caption }), files };
    const made = await finished(w, p);
    if (p.kind === "slideshow") return { main: await make({ media_type: "REELS", video_url: await out(made[0], "mp4"), ...caption }), files };
    if (p.kind === "story") return { main: await make({ media_type: "STORIES", image_url: await out(made[0], "jpg") }), files };
    const urls: string[] = []; for (const x of made) urls.push(await out(x, "jpg"));
    if (urls.length === 1) return { main: await make({ image_url: urls[0], ...caption }), files };
    const children: string[] = []; for (const image_url of urls) children.push(await make({ image_url, is_carousel_item: true }));
    return { main: await make({ media_type: "CAROUSEL", children: children.join(","), ...caption }), files };
  } catch (e) { await remove(w, files); throw e; }
}
const reason = (e: unknown) => (e instanceof InstagramError || e instanceof AuthError || e instanceof PhotoProblem ? e.message : "This could not be posted. Try again.").slice(0, 300);
const again = (e: unknown) => (e instanceof InstagramError && e.how === "transient") || (e instanceof AuthError && e.status === 503);

/**
 * Takes a post as far as it can go, for about two minutes. Safe to call twice at once and safe to stop halfway: whoever calls
 * next carries on. The one step that cannot be repeated is publishing, so a publish nobody heard back from becomes "unsure".
 */
export async function advance(w: World, business: string, id: string, patience = 24): Promise<void> {
  let p: PostRow | null = await postOf(w, business, id);
  for (let turn = 0; p && turn < patience; turn++) {
    const { step } = p, age = w.now() - at(p.claimed_at);
    if (step === "queued") {
      if (await tooLate(w, p)) return;
      const mine: PostRow | null = await move(w, p, "queued", { step: "preparing", claimed_at: iso(w.now()), tries: p.tries + 1 }); if (!mine) return;
      try { const made = await prepare(w, mine), next = await move(w, mine, "preparing", { step: "made", containers: { main: made.main }, files: made.files }); if (!next) await remove(w, made.files); p = next; }
      catch (e) {
        await noteEnded(w, business, e);
        const retry = again(e) && mine.tries < TRIES; p = await move(w, mine, "preparing", retry ? { step: "queued" } : { step: "failed", error: reason(e) });
        if (retry) await w.wait(4000);
      }
    } else if (step === "preparing") {
      if (age < STALE) return;
      p = await move(w, p, "preparing", p.tries < TRIES ? { step: "queued" } : { step: "failed", error: "This took too long. Try again." });
    } else if (step === "made") {
      if (await tooLate(w, p)) return;
      try {
        const main = p.containers.main!, { account, token } = await ready(w, business), { state, why } = await atMeta(w, business, () => containerState(app(), token, main, w.http));
        if (state === "IN_PROGRESS") { await w.wait(5000); p = await postOf(w, business, id); continue; }
        if (state === "ERROR" || state === "EXPIRED") { p = await finish(w, p, "made", { step: "failed", error: why || "Instagram let this go because it waited too long. Post it again." }); return; }
        if (state === "PUBLISHED") { await finish(w, p, "made", { step: "posted", posted_at: iso(w.now()), error: null }); return; }
        p = await move(w, p, "made", { step: "publishing", claimed_at: iso(w.now()) }); if (!p) return;
        let media: string;
        try { media = await publish(app(), token, account, main, w.http); }
        catch (e) {
          await noteEnded(w, business, e);
          const how = e instanceof InstagramError ? e.how : "unsure";
          if (e instanceof InstagramError && e.code === "not_ready") { p = await move(w, p, "publishing", { step: "made" }); await w.wait(5000); continue; }
          await (how === "unsure" ? move(w, p, "publishing", { step: "unsure", error: UNSURE }) : finish(w, p, "publishing", { step: "failed", error: reason(e) })); return;
        }
        const link = await linkOf(app(), token, media, w.http).catch(() => null);
        await finish(w, p, "publishing", { step: "posted", media_id: media, link, posted_at: iso(w.now()), error: null }); return;
      } catch (e) {
        // Asking how it is going failed. Nothing is up, so it can wait or stop.
        if (p?.step !== "made") throw e;
        if (again(e)) { await w.wait(5000); p = await postOf(w, business, id); continue; }
        await finish(w, p, "made", { step: "failed", error: reason(e) }); return;
      }
    } else if (step === "publishing") { if (age >= STALE) await move(w, p, "publishing", { step: "unsure", error: UNSURE }); return; }
    else return;
  }
}
const UNSURE = "Instagram did not say whether this went up. Look at your Instagram before posting it again.";
const noteEnded = async (w: World, business: string, e: unknown) => { if (e instanceof InstagramError && e.how === "signin") await setAccount(w, business, { token_expires_at: iso(w.now()), listening: false }); };
/** The end of a post. What Instagram fetched is removed; the person's own photos stay only while it may be tried again. */
async function finish(w: World, p: PostRow, from: string, set: Partial<PostRow>) {
  const posted = set.step === "posted", next = await move(w, p, from, { ...set, containers: {} }); if (!next) return null;
  if (await remove(w, posted ? filesOf(p) : p.files)) got(await w.db.from("instagram_posts").update(posted ? { files: [], photos: [], video: null } : { files: [] }).eq("id", p.id).select("id"));
  return next;
}
/** A post nobody is waiting for any more is not put up by surprise. */
async function tooLate(w: World, p: PostRow) {
  if (w.now() - at(p.pressed_at) < PATIENCE && instagramOn(p.business_id)) return false;
  await finish(w, p, p.step, { step: "held", error: "This took longer than half an hour, so Threadflo did not post it without you." }); return true;
}
export const unfinished = async (w: World, business: string) => got<{ id: string }[]>(await w.db.from("instagram_posts").select("id").eq("business_id", business).in("step", ["queued", "preparing", "made", "publishing"]).limit(5)).map((p) => p.id);

// ---- changes ----
export type Done = { post?: string; make?: string; upload?: { id: string; bucket: string; path: string; token: string } };
export async function changeInstagram(w: World, who: Who, c: InstagramChange): Promise<Done> {
  const business = who.businessId;
  if (STYLE_CHANGES.has(c.do)) { await changeStyle(w, who, c as StyleChange); return {}; }
  if (c.do === "make") {
    if (!instagramMakeOn(business)) throw new AuthError("This is not available yet.", 404);
    const p = await postOf(w, business, c.id); if (["making", "ready"].includes(p.step) && p.kind === c.kind) return { make: p.id };
    if (p.step !== "draft") throw new AuthError("This post cannot be changed any more.", 409);
    if (p.video || !kindsFor(p.photos.length, false, Boolean(instagramConfig().ffmpeg)).includes(c.kind)) throw new AuthError("This cannot be made from what you chose.", 400);
    await move(w, p, "draft", { step: "making", kind: c.kind, claimed_at: null, error: null }); return { make: p.id };
  }
  // Everything else is about a connected account, except letting go of a post that was never put up.
  if (!instagramOn(business) && c.do !== "cancel") throw new AuthError("This is not available yet.", 404);
  if (c.do === "choose") {
    const a = await accountOf(w, business), pick = a?.choices.find((x) => x.id === c.account); if (!a || !pick) throw new AuthError("Choose one of the accounts you shared.", 400);
    const r = await w.db.from("instagram_accounts").update({ account_id: pick.id, username: pick.username, choices: [], updated_at: iso(w.now()) }).eq("business_id", business).select("business_id");
    if ((r.error as { code?: string } | null)?.code === "23505") throw new AuthError("This Instagram account is already connected to another business in Threadflo.", 409); got(r);
    await startListening(w, business, pick.id, tokenOf(a)); return {};
  }
  if (c.do === "pause") { const { account, token } = await ready(w, business); await setAccount(w, business, { paused_at: iso(w.now()), listening: false }); await stopListening(app(), token, account, w.http).catch(() => {}); return {}; }
  if (c.do === "resume") { const { account, token } = await ready(w, business); await setAccount(w, business, { paused_at: null }); await startListening(w, business, account, token); return {}; }
  if (c.do === "disconnect") {
    const a = await accountOf(w, business); if (!a) return {};
    let token = ""; try { token = tokenOf(a); } catch { /* the key changed: our copy still goes */ }
    await forget(w, a);
    if (token) { if (a.account_id) await stopListening(app(), token, a.account_id, w.http).catch(() => {}); await giveBack(app(), token, w.http).catch(() => {}); }
    return {};
  }
  if (c.do === "history") { await readHistory(w, business); return {}; }
  if (c.do === "done") { got(await w.db.from("instagram_buyers").update({ done_at: iso(w.now()) }).eq("business_id", business).eq("id", c.buyer).select("id")); return {}; }
  if (c.do === "video") {
    await canPost(w, business);
    if (!VIDEO_TYPES.includes(c.type)) throw new AuthError("Choose an MP4 or MOV video.", 400);
    if (!Number.isInteger(c.size) || c.size < 1 || c.size > VIDEO_MOST) throw new AuthError("Choose a video under 100 MB.", 400);
    const p = await draft(w, who, c.id); if (p.photos.length) throw new AuthError("Choose photos or one video, not both.", 400);
    const path = `${business}/${p.id}/${randomUUID()}.${c.type === "video/mp4" ? "mp4" : "mov"}`, signed = await w.db.storage.from(BUCKET).createSignedUploadUrl(path);
    if (signed.error || !signed.data) throw new AuthError("The video could not be sent. Try again.", 503);
    if (p.video) await remove(w, [p.video.path]);
    got(await w.db.from("instagram_posts").update({ video: { path, type: c.type, size: c.size } }).eq("id", p.id).eq("step", "draft").select("id"));
    return { post: p.id, upload: { id: p.id, bucket: BUCKET, path, token: signed.data.token } };
  }
  if (c.do === "ready") {
    const p = await draft(w, who, c.id), v = p.video; if (!v) throw new AuthError("Choose the video again.", 409);
    const { data, error } = await w.db.storage.from(BUCKET).info(v.path); if (error || !data || data.size !== v.size) throw new AuthError("The video did not arrive whole. Send it again.", 409);
    got(await w.db.from("instagram_posts").update({ video: { ...v, ready: true } }).eq("id", p.id).eq("step", "draft").select("id")); return { post: p.id };
  }
  if (c.do === "post") {
    await canPost(w, business); const p = await postOf(w, business, c.id), caption = String(c.caption ?? "").normalize("NFC").trim(), problem = captionProblem(caption);
    // Pressed twice, or the first answer was lost: it is already on its way.
    if (!["draft", "failed", "held"].includes(p.step)) return { post: p.id };
    if (problem) throw new AuthError(problem, 400);
    if (p.video && !p.video.ready) throw new AuthError("The video has not arrived yet.", 409);
    if (!kindsFor(p.photos.length, Boolean(p.video), Boolean(instagramConfig().ffmpeg)).includes(c.kind)) throw new AuthError("This cannot be made from what you chose.", 400);
    if (!(await move(w, p, p.step, { step: "queued", kind: c.kind, caption, pressed_at: iso(w.now()), claimed_at: null, tries: 0, error: null }))) return { post: p.id };
    return { post: p.id };
  }
  if (c.do === "cancel") {
    const p = await postOf(w, business, c.id); if (!["draft", "making", "ready", "failed", "held", "unsure", "posted"].includes(p.step)) throw new AuthError("This is being posted now.", 409);
    if (!(await remove(w, filesOf(p)))) throw new AuthError("The photos could not be deleted. Try again.", 503);
    got(await w.db.from("instagram_posts").delete().eq("id", p.id).eq("step", p.step).select("id")); return {};
  }
  if (c.do === "check") {
    const p = await postOf(w, business, c.id); if (p.step !== "unsure" || !p.containers.main) return {};
    if (w.now() - at(p.claimed_at) < 2 * MINUTE) throw new AuthError("Give Instagram two minutes, then check again.", 409);
    const { token } = await ready(w, business), { state } = await atMeta(w, business, () => containerState(app(), token, p.containers.main!, w.http));
    if (state === "PUBLISHED") await finish(w, p, "unsure", { step: "posted", posted_at: iso(w.now()), error: null });
    else if (state === "IN_PROGRESS") throw new AuthError("Instagram is still working on it. Check again in a few minutes.", 409);
    else await finish(w, p, "unsure", { step: "failed", error: "Instagram says this did not go up. You can post it again." });
    return {};
  }
  if (c.do === "reply") {
    if (!instagramReplyOn(business)) throw new AuthError("Answer in the Instagram app.", 404);
    const text = String(c.text ?? "").normalize("NFC").trim(), { account, token } = await ready(w, business);
    if (!text || Buffer.byteLength(text) > REPLY_MOST) throw new AuthError("Write a shorter answer.", 400);
    const b = got<Buyer | null>(await w.db.from("instagram_buyers").select("*").eq("business_id", business).eq("id", c.buyer).maybeSingle()); if (!b?.asked_at) throw new AuthError("This chat is no longer kept.", 404);
    if (leftToAnswer(b.asked_at, w.now()) <= 0) throw new AuthError("24 hours have passed since they wrote. Answer in the Instagram app.", 409);
    const sent = await atMeta(w, business, () => sendText(app(), token, account, b.igsid, text, w.http));
    // Instagram also sends this back as the shop's own message; it is kept once.
    if (sent.message_id) got(await w.db.rpc("instagram_received", { p_business: business, p_igsid: b.igsid, p_mid: sent.message_id, p_own: true, p_kind: "text", p_body: text, p_about: null, p_at: iso(w.now()) }));
    return {};
  }
  throw new AuthError("That is not possible here.", 400);
}
